import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { agentLine, drawTree, readEvents, readTree, TreeFormatError, type AgentNode } from '../lib/agent-tree.ts';
import { buildRecord, recordParts, recordText, summaryLines, type Summary } from '../lib/session-record.ts';
import { breakLineMidFile, FIXTURE_FACTS, installFixture } from './helpers/agent-tree-fixtures.ts';
import { tempDir } from './helpers/temp-dir.ts';

const SESSION = FIXTURE_FACTS.nested.session;
const NOW = Date.parse('2026-12-16T13:00:00.000Z');
const UTC = { timeZone: 'UTC' };

function install() {
  return installFixture('nested', { configDir: tempDir('temper-record-') });
}

function walk(node: AgentNode): AgentNode[] {
  return [node, ...node.children.flatMap(walk)];
}

// Lines added to the root's log, each at `time` (HH:MM:SS on the fixture's day, UTC).
const line = (type: 'assistant' | 'user', time: string, content: object[]) =>
  `${JSON.stringify({ type, timestamp: `2026-12-16T${time}.000Z`, message: { role: type, content } })}\n`;
const say = (time: string, text: string) => line('assistant', time, [{ type: 'text', text }]);
const bash = (time: string, id: string, command: string) =>
  line('assistant', time, [{ type: 'tool_use', id, name: 'Bash', input: { command } }]);
const result = (time: string, id: string, content: string, isError = false) =>
  line('user', time, [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }]);

function withLines(...lines: string[]): string {
  const { sessionFile } = install();
  appendFileSync(sessionFile, lines.join(''));
  return sessionFile;
}

test('sections: the main session first, then the tree depth first, each under its tree line', () => {
  const { sessionFile } = install();
  const record = buildRecord(sessionFile, { now: NOW });
  const tree = readTree(sessionFile);
  assert.equal(record.sessionId, SESSION);
  assert.equal(record.sections[0].agent.id, 'session');
  assert.equal(record.sections[0].heading, `main session ${SESSION}`);
  const order = tree.root.children.flatMap(walk);
  assert.deepEqual(
    record.sections.slice(1).map((s) => s.agent.id),
    order.map((n) => n.id),
  );
  const drawn = drawTree(tree, { now: NOW });
  for (const section of record.sections.slice(1)) {
    assert.equal(section.heading, agentLine(section.agent, { now: NOW }));
    assert.ok(drawn.includes(section.heading), `${section.heading} is not a drawTree line`);
  }
  const text = recordText(record, UTC);
  for (const section of record.sections) assert.ok(text.includes(`## ${section.heading}`));
});

test('lines: calls and results cut at 200, an error result marked, text whole with continuations', () => {
  const long = `echo ${'x'.repeat(295)}`;
  const words = 'word '.repeat(100).trim();
  const sessionFile = withLines(
    bash('12:20:00', 'toolu_long', long),
    result('12:20:01', 'toolu_long', `\n${'y'.repeat(300)}\nsecond line`),
    bash('12:20:02', 'toolu_bad', 'false'),
    result('12:20:03', 'toolu_bad', 'it failed', true),
    say('12:20:04', `${words}\nnext line\nlast line`),
  );
  const text = recordText(buildRecord(sessionFile, { now: NOW }), UTC);
  const call = text.find((l) => l.startsWith('12:20:00 ▶ '))!;
  const callText = call.slice('12:20:00 ▶ '.length);
  assert.equal(callText.length, 200);
  assert.ok(callText.endsWith('…'));
  assert.ok(long.startsWith(callText.slice(0, -1)));
  const res = text.find((l) => l.startsWith('12:20:01 '))!;
  assert.equal(res, `12:20:01 ↳ ${'y'.repeat(199)}…`);
  assert.ok(!text.includes('second line'));
  assert.ok(text.includes('12:20:03 ↳ ✗ it failed'));
  const at = text.indexOf(`12:20:04 💬 ${words}`);
  assert.ok(at > 0, 'the text is not cut');
  assert.deepEqual(text.slice(at + 1, at + 3), ['  next line', '  last line']);
});

test('summary: the five slowest commands, longest first, each timed to its own result', () => {
  const { sessionFile } = install();
  const record = buildRecord(sessionFile, { now: NOW });
  const { slowest } = record.summary;
  assert.ok(slowest.length > 0 && slowest.length <= 5);
  assert.deepEqual(
    slowest.map((s) => s.ms),
    [...slowest.map((s) => s.ms)].sort((a, b) => b - a),
  );
  const pairs: { call: string; ms: number; name: string }[] = [];
  for (const node of walk(readTree(sessionFile).root)) {
    const events = readEvents(sessionFile, node.id);
    for (const c of events) {
      if (c.kind !== 'call' || c.at === null) continue;
      const r = events.find((e) => e.kind === 'result' && e.id === c.id);
      if (r?.at != null) pairs.push({ call: c.text, ms: r.at - c.at, name: c.name });
    }
  }
  const commands = pairs.filter((p) => p.name !== 'Agent').sort((a, b) => b.ms - a.ms);
  assert.deepEqual(
    slowest.map((s) => s.ms),
    commands.slice(0, slowest.length).map((p) => p.ms),
  );
  for (const s of slowest) assert.ok(pairs.some((p) => p.call === s.call && p.ms === s.ms));
});

test('summary: an Agent call is not a command, however long it takes', () => {
  const sessionFile = withLines(
    line('assistant', '12:20:00', [
      { type: 'tool_use', id: 'toolu_agent', name: 'Agent', input: { description: 'x' } },
    ]),
    result('12:30:00', 'toolu_agent', 'done'),
  );
  const { slowest } = buildRecord(sessionFile, { now: NOW }).summary;
  assert.ok(slowest.length > 0);
  assert.ok(!slowest.some((s) => s.call.startsWith('Agent')));
});

test('summary: a silence over 3 minutes is found, one of 2 minutes is not', () => {
  const four = buildRecord(withLines(say('12:30:00', 'a'), say('12:34:00', 'b')), { now: NOW });
  const from = Date.parse('2026-12-16T12:30:00.000Z');
  assert.ok(four.summary.silences.some((s) => s.from === from && s.ms === 240000 && s.agent === 'main'));
  const two = buildRecord(withLines(say('12:30:00', 'a'), say('12:32:00', 'b')), { now: NOW });
  assert.ok(!two.summary.silences.some((s) => s.from === from));
  for (const s of two.summary.silences) assert.ok(s.ms > 180000);
});

test('summary: a gap while a command runs is not a silence', () => {
  const record = buildRecord(
    withLines(bash('12:30:00', 'toolu_slow', 'sleep 240'), result('12:34:00', 'toolu_slow', 'done')),
    { now: NOW },
  );
  const from = Date.parse('2026-12-16T12:30:00.000Z');
  assert.ok(!record.summary.silences.some((s) => s.from === from));
  assert.ok(record.summary.slowest.some((s) => s.call === 'sleep 240' && s.ms === 240000));
});

test("summary: a command with no result is listed as (no result), timed to the log's last event", () => {
  const sessionFile = withLines(bash('12:50:00', 'toolu_hung', 'sleep 9999'), say('12:59:00', 'still here'));
  const { summary } = buildRecord(sessionFile, { now: NOW });
  const hung = summary.slowest.find((s) => s.call === 'sleep 9999');
  assert.ok(hung, 'the unanswered command is in the slowest');
  assert.equal(hung.ms, 9 * 60_000);
  const lines = summaryLines(summary, UTC);
  assert.ok(
    lines.some((l) => l.includes('sleep 9999') && l.includes('(no result)')),
    lines.join('\n'),
  );
  assert.ok(!lines.some((l) => !l.includes('sleep 9999') && l.includes('(no result)')));
});

test('summary: a gap after a command with no result is still a silence', () => {
  const sessionFile = withLines(bash('12:50:00', 'toolu_hung', 'sleep 9999'), say('12:54:00', 'back'));
  const { silences } = buildRecord(sessionFile, { now: NOW }).summary;
  const from = Date.parse('2026-12-16T12:50:00.000Z');
  assert.ok(
    silences.some((s) => s.from === from && s.ms === 240000),
    JSON.stringify(silences),
  );
});

test('summary: a gap while an Agent call is open is not a silence', () => {
  const record = buildRecord(
    withLines(
      line('assistant', '12:30:00', [
        { type: 'tool_use', id: 'toolu_agent', name: 'Agent', input: { description: 'x' } },
      ]),
      say('12:34:00', 'still waiting'),
      result('12:40:00', 'toolu_agent', 'done'),
    ),
    { now: NOW },
  );
  const after = Date.parse('2026-12-16T12:30:00.000Z');
  assert.ok(!record.summary.silences.some((s) => s.from >= after));
});

test('summary: progress lines and commits make the timeline', () => {
  const sessionFile = withLines(
    say('12:40:00', 'Starting.\nbuild: task 1/3 — write the reader'),
    bash('12:41:00', 'toolu_gates', 'temper-gates --cwd . --fresh'),
    result('12:41:01', 'toolu_gates', 'check: gates — pnpm test: pass (12s)'),
    bash('12:42:00', 'toolu_commit', 'git commit -m "add thing"'),
    result('12:42:02', 'toolu_commit', '[feat/x a1b2c3d] add thing\n 1 file changed'),
  );
  const { timeline } = buildRecord(sessionFile, { now: NOW }).summary;
  const lines = summaryLines({ slowest: [], silences: [], timeline }, UTC);
  assert.ok(lines.includes('- 12:40:00 build: task 1/3 — write the reader'));
  assert.ok(lines.includes('- 12:41:01 check: gates — pnpm test: pass (12s)'));
  assert.ok(lines.includes('- 12:42:02 commit a1b2c3d add thing'));
});

test("summary: a command's output is not progress unless temper-gates printed it", () => {
  const sessionFile = withLines(
    bash('12:41:00', 'toolu_cat', 'cat test/watch.test.mjs'),
    result(
      '12:41:01',
      'toolu_cat',
      "    script: { emit: 'build: one — hello' },\nmodel: [MODEL — REQUIRED]\nbuild: x — y",
    ),
    bash('12:41:02', 'toolu_echo', 'echo "check: gates — running"'),
    result('12:41:03', 'toolu_echo', 'check: gates — running'),
  );
  assert.deepEqual(buildRecord(sessionFile, { now: NOW }).summary.timeline, []);
});

test('summaryLines: none under an empty heading, durations in minutes and seconds', () => {
  const summary: Summary = {
    slowest: [
      { call: 'docker pull x', ms: 589_000, agent: 'Quality' },
      { call: 'pnpm test', ms: 42_400, agent: 'main' },
    ],
    silences: [{ from: Date.parse('2026-12-16T12:03:10.000Z'), ms: 245_000, agent: 'main' }],
    timeline: [],
  };
  assert.deepEqual(summaryLines(summary, UTC), [
    '## Summary',
    'Slowest commands:',
    '- 9 min 49 s · docker pull x · Quality',
    '- 42 s · pnpm test · main',
    'Silences over 3 min:',
    '- 12:03:10 · 4 min 05 s · main',
    'Timeline:',
    '- none',
  ]);
});

test('recordText: the file starts with the summary; agent and interleaved views', () => {
  const { sessionFile } = install();
  const record = buildRecord(sessionFile, { now: NOW });
  const text = recordText(record, UTC);
  assert.equal(text[0], `# Session ${SESSION}`);
  assert.equal(text[1], '## Summary');

  const id = record.sections[2].agent.id;
  const one = recordText(record, { ...UTC, agent: id });
  assert.equal(one.filter((l) => l.startsWith('## ')).length, 1);
  assert.equal(one[0], `## ${record.sections[2].heading}`);

  const merged = recordText(record, { ...UTC, interleaved: true });
  const events = merged.filter((l) => /^\d\d:\d\d:\d\d /.test(l));
  assert.equal(
    events.length,
    record.sections.reduce((n, s) => n + s.lines.length, 0),
  );
  assert.deepEqual(
    events.map((l) => l.slice(0, 8)),
    [...events.map((l) => l.slice(0, 8))].sort(),
  );
  assert.ok(events.some((l) => /^\d\d:\d\d:\d\d main +/.test(l)));
  assert.ok(events.some((l) => /^\d\d:\d\d:\d\d Standards +/.test(l)));
});

test('recordParts: a secret and its JSON-escaped form are redacted, even across a cut', () => {
  const secret = 'pa"ss-w0rd-zz';
  const escaped = JSON.stringify(secret).slice(1, -1);
  const sessionFile = withLines(
    bash('12:50:00', 'toolu_s', `echo ${'z'.repeat(190)}${secret}`),
    result('12:50:01', 'toolu_s', `got ${secret} and ${escaped}`),
  );
  const parts = recordParts(buildRecord(sessionFile, { now: NOW }), { secrets: [secret], limit: 10_000_000 });
  const all = parts.map((p) => p.bytes.toString('utf8')).join('');
  assert.ok(!all.includes(secret));
  assert.ok(!all.includes(escaped));
  assert.ok(!all.includes(`${'z'.repeat(10)}pa`), 'a cut kept part of the secret');
  assert.ok(all.includes('got [redacted] and [redacted]'));
});

function bigRecord() {
  const lines: string[] = [];
  for (let i = 0; i < 60; i++) {
    const time = `12:5${Math.floor(i / 10)}:${String((i % 10) * 5).padStart(2, '0')}`;
    lines.push(say(time, `step ${i}\n${'more '.repeat(20)}\nend`));
  }
  return buildRecord(withLines(...lines), { now: NOW });
}

test('recordParts: split at event boundaries into named parts that join back whole', () => {
  const record = bigRecord();
  const full = `${recordText(record, UTC).join('\n')}\n`;
  const limit = 2 * Math.ceil(Buffer.byteLength(full) / 4);
  const parts = recordParts(record, { secrets: [], limit });
  const n = parts.length;
  assert.ok(n > 1 && n <= 5, `${n} parts`);
  assert.deepEqual(
    parts.map((p) => p.name),
    parts.map((_, i) => `${SESSION}.log.part${i + 1}of${n}.md`),
  );
  const texts = parts.map((p) => p.bytes.toString('utf8'));
  assert.equal(texts.join(''), full);
  assert.ok(texts[0].startsWith(`# Session ${SESSION}\n## Summary\n`));
  for (const t of texts) assert.ok(t.endsWith('\n'));
  for (const t of texts.slice(1)) assert.ok(!t.startsWith('  '), 'a part starts with a continuation line');
  for (const p of parts) assert.ok(p.bytes.length <= limit / 2);
});

const FRESH = '0f0e0d0c-0b0a-4908-8706-050403020100';

// A session of the main log alone, made of `lines`.
function freshRecord(lines: string[]) {
  const file = join(tempDir('temper-record-'), `${FRESH}.jsonl`);
  writeFileSync(file, lines.join(''));
  return buildRecord(file, { now: NOW });
}

const clockAt = (i: number) => `12:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`;
// `count` say events whose rendered lines all have the same length.
const steps = (count: number, from = 0) =>
  Array.from({ length: count }, (_, i) =>
    say(clockAt(from + i), `step ${String(i).padStart(3, '0')} ${'x'.repeat(60)}`),
  );

const CUT_NOTE = /^\(lines (\d+)–(\d+) were cut to fit Kaneo's upload limit; the raw transcript has everything\)$/;

test('recordParts: past 5 parts only the first and last are kept, and part 1 names the cut lines', () => {
  const record = freshRecord(steps(22));
  const fullLines = recordText(record, UTC);
  const unit = Buffer.byteLength(fullLines.find((l) => l.includes('step 001'))!) + 1;
  const size = 4 * unit + 10; // four steps to a part
  const parts = recordParts(record, { secrets: [], limit: 2 * size });
  assert.deepEqual(
    parts.map((p) => p.name),
    [`${FRESH}.log.part1of2.md`, `${FRESH}.log.part2of2.md`],
  );
  for (const p of parts) assert.ok(p.bytes.length <= size);
  const first = parts[0].bytes.toString('utf8').split('\n').slice(0, -1);
  const last = parts[1].bytes.toString('utf8').split('\n').slice(0, -1);
  const note = first.find((l) => l.includes('were cut'))!;
  const match = CUT_NOTE.exec(note);
  assert.ok(match, note);
  const [a, b] = [Number(match[1]), Number(match[2])];
  const summaryEnd = fullLines.indexOf(`## main session ${FRESH}`) - 1;
  assert.equal(first.indexOf(note), summaryEnd, 'the note follows the summary');
  const kept = first.filter((l) => l !== note);
  assert.deepEqual([...kept, ...fullLines.slice(a - 1, b), ...last], fullLines);
  // Every dropped part held four whole steps, so the cut lines say how many parts there were before the drop.
  const dropped = b - a + 1;
  assert.equal(dropped % 4, 0);
  assert.equal(2 + dropped / 4, 7);
});

test('recordParts: part 1 holds the cut note within the part size when the summary nearly fills it', () => {
  const progress = Array.from({ length: 30 }, (_, i) =>
    say(clockAt(i), `build: step ${String(i).padStart(2, '0')} — ${'y'.repeat(40)}`),
  );
  const record = freshRecord([...progress, ...steps(100, 30)]);
  const fullLines = recordText(record, UTC);
  const head = fullLines.slice(0, fullLines.indexOf(`## main session ${FRESH}`) - 1);
  const size = Buffer.byteLength(`${head.join('\n')}\n`) + 30;
  const parts = recordParts(record, { secrets: [], limit: 2 * size });
  assert.equal(parts.length, 2);
  for (const p of parts) assert.ok(p.bytes.length <= size, `${p.name} is ${p.bytes.length} bytes, over ${size}`);
  const first = parts[0].bytes.toString('utf8');
  assert.ok(first.startsWith(`# Session ${FRESH}\n## Summary\n`));
  assert.ok(first.split('\n').some((l) => CUT_NOTE.test(l)));
});

test('recordParts: a line longer than a part is cut into parts that each fit and join back whole', () => {
  const record = buildRecord(withLines(say('12:30:00', 'a'.repeat(6000))), { now: NOW });
  const full = `${recordText(record, UTC).join('\n')}\n`;
  const size = Math.ceil(Buffer.byteLength(full) / 3.5);
  const parts = recordParts(record, { secrets: [], limit: 2 * size });
  assert.ok(parts.length > 1 && parts.length <= 5, `${parts.length} parts`);
  for (const p of parts) assert.ok(p.bytes.length <= size);
  assert.equal(Buffer.concat(parts.map((p) => p.bytes)).toString('utf8'), full);
});

test('recordParts: a cut through a long line never splits a multi-byte character', () => {
  const record = buildRecord(withLines(say('12:30:00', '€'.repeat(2000))), { now: NOW });
  const full = `${recordText(record, UTC).join('\n')}\n`;
  // Three sizes a byte apart: at least one puts a cut inside a three-byte character.
  for (const extra of [0, 1, 2]) {
    const size = Math.ceil(Buffer.byteLength(full) / 3.5) + extra;
    const parts = recordParts(record, { secrets: [], limit: 2 * size });
    assert.ok(parts.length > 1 && parts.length <= 5, `${parts.length} parts`);
    for (const p of parts) {
      assert.ok(p.bytes.length <= size);
      assert.ok(Buffer.from(p.bytes.toString('utf8')).equals(p.bytes), `${p.name} splits a character`);
    }
    assert.equal(parts.map((p) => p.bytes.toString('utf8')).join(''), full);
  }
});

test('recordParts: a record under the limit is one part', () => {
  const { sessionFile } = install();
  const record = buildRecord(sessionFile, { now: NOW });
  const parts = recordParts(record, { secrets: [], limit: 10_000_000 });
  assert.deepEqual(
    parts.map((p) => p.name),
    [`${SESSION}.log.md`],
  );
  assert.equal(parts[0].bytes.toString('utf8'), `${recordText(record, UTC).join('\n')}\n`);
});

test('buildRecord: a broken line mid-file is a format error naming the file', () => {
  const { sessionFile, dir } = install();
  const log = join(dir, 'subagents', `agent-${FIXTURE_FACTS.nested.agents[0].id}.jsonl`);
  breakLineMidFile(log, 1);
  assert.throws(
    () => buildRecord(sessionFile, { now: NOW }),
    (err) => err instanceof TreeFormatError && err.file === log && err.message.includes(`${log} line 2 isn't JSON`),
  );
});
