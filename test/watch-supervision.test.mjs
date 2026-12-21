import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { alive } from './helpers/alive.mjs';
import { runCycle } from '../lib/watch/cycle.ts';
import { supervisionTick } from '../lib/watch/options.ts';
import { tempDir } from './helpers/temp-dir.ts';
import { installFixture } from './helpers/agent-tree-fixtures.ts';
import { MIN, blockedNote, entriesOf, every5Min, initEvent, pluginOf, ready, result, setup, sleep } from './helpers/watch-setup.mjs';

test('progress lines keep a card alive past the stall limit', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': [...every5Min(8), ...ready] },
    limits: { stallMs: 20 * MIN },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(Number(readFileSync(t.clockFile, 'utf8')) >= 40 * MIN);
  assert.equal(await t.column('s'), 'In Progress');
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  assert.doesNotMatch(t.events(), /watch: blocked/);
});

test('tool events alone keep a card alive past the stall limit', async () => {
  const toolEvent = { raw: JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } }) };
  const tools = Array.from({ length: 8 }, () => [toolEvent, { sleep: 40 }, { advanceClock: 5 * MIN }]).flat();
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': [...tools, ...ready] },
    limits: { stallMs: 20 * MIN },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(Number(readFileSync(t.clockFile, 'utf8')) >= 40 * MIN);
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  assert.doesNotMatch(t.events(), /watch: blocked/);
});

test('with a stall time set, silence past it stops the session', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: undefined }, watch: '{ "stallMinutes": 20 }',
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — stall 20 min. Got to: KAN-1 build: task 1/1 — start'),
    t.comments('s').join('\n'));
  assert.match(t.events(), /^KAN-1 watch: blocked — budget exceeded — stall 20 min$/m);
  assert.equal(alive(t.calls()[0].pid), false);
});

test('a quiet session gets a still running line naming the deepest running command, every 5 minutes', async () => {
  const fixture = installFixture('running', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } },
      { emit: 'build: task 2/5 — email sign-in' }, { sleep: 200 },
      { advanceClock: 6 * MIN }, { sleep: 200 }, { advanceClock: 5 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const quiet = t.events().split('\n').filter((l) => / — still running: /.test(l));
  assert.equal(quiet.length, 2, t.events());
  for (const l of quiet) assert.match(l, /^KAN-1 build: task 2\/5 — still running: pnpm test \(\d+ min\)$/);
});

test('a session that posts its own line between quiet spells gets a fresh watcher line naming the new step', async () => {
  const fixture = installFixture('running', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } },
      { emit: 'build: task 1/5 — email sign-in' }, { sleep: 200 },
      { advanceClock: 6 * MIN }, { sleep: 200 },
      { emit: 'build: task 2/5 — reset tokens' }, { sleep: 200 },
      { advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const quiet = t.events().split('\n').filter((l) => / — still (running|working)/.test(l));
  assert.equal(quiet.length, 2, t.events());
  assert.match(quiet[0], /^KAN-1 build: task 1\/5 — still /);
  assert.match(quiet[1], /^KAN-1 build: task 2\/5 — still /);
});

test('a session that keeps posting gets no watcher line', async () => {
  const fixture = installFixture('running', { configDir: tempDir('temper-tree-') });
  const steps = Array.from({ length: 4 }, (_, i) => [{ emit: `build: task ${i + 1}/4 — go` }, { sleep: 100 }, { advanceClock: 4 * MIN }]).flat();
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, ...steps, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.doesNotMatch(t.events(), /still (running|working)/);
});

test('a quiet session with no transcript gets a still working line', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^KAN-1 card: session — still working \(\d+ min since last line\)$/m);
});

test('a quiet session too large to read gets a still working line', async () => {
  const fixture = installFixture('running', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    limits: { stallMs: null, quietMs: 5 * MIN, treeLimitBytes: 1000 },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, { advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^KAN-1 card: session — still working \(\d+ min since last line\)$/m);
  assert.doesNotMatch(t.events(), /still running/);
});

test('a quiet session with a long, multi-line open command shows its first line cut to 60 characters', async () => {
  const folder = tempDir('temper-tree-');
  const file = join(folder, 'root.jsonl');
  const dir = join(folder, 'root');
  mkdirSync(dir);
  const first = `pnpm test ${'x'.repeat(80)}`;
  writeFileSync(file, [
    { type: 'user', timestamp: '2026-12-16T12:00:00.000Z', message: { content: 'go' } },
    { type: 'assistant', timestamp: '2026-12-16T12:01:00.000Z', message: { model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: `${first}\necho second line` } }] } },
  ].map((line) => `${JSON.stringify(line)}\n`).join(''));
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file, dir } }, { advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const line = t.events().split('\n').find((l) => / — still running: /.test(l)) ?? '';
  const shown = /still running: (.*) \(\d+ min\)$/.exec(line)?.[1] ?? '';
  assert.match(shown, /^pnpm test x+…$/, line);
  assert.equal(shown.length, 60, line);
  assert.doesNotMatch(line, /second line/);
});

test('a quiet session whose only open call is an Agent call gets a still working line', async () => {
  const folder = tempDir('temper-tree-');
  const file = join(folder, 'root.jsonl');
  const dir = join(folder, 'root');
  mkdirSync(dir);
  writeFileSync(file, [
    { type: 'user', timestamp: '2026-12-16T12:00:00.000Z', message: { content: 'go' } },
    { type: 'assistant', timestamp: '2026-12-16T12:01:00.000Z', message: { model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id: 't1', name: 'Agent', input: { description: 'build it', prompt: 'go' } }] } },
  ].map((line) => `${JSON.stringify(line)}\n`).join(''));
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file, dir } }, { advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^KAN-1 card: session — still working \(\d+ min since last line\)$/m);
  assert.doesNotMatch(t.events(), /still running/);
});

test('watcher lines don\'t keep a stalled session alive', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    limits: { stallMs: undefined, quietMs: 5 * MIN }, watch: '{ "stallMinutes": 20 }',
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 200 },
      ...Array.from({ length: 5 }, () => [{ advanceClock: 5 * MIN }, { sleep: 200 }]).flat(), { sleep: 20_000 }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /still working/);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — stall 20 min. Got to: KAN-1 build: task 1/1 — start'),
    t.comments('s').join('\n'));
});

test('a stopped session records its tokens from its transcript, with cost unknown', async () => {
  const msg = (output) => JSON.stringify({ type: 'assistant', message: {
    id: 'msg_1', model: 'claude-opus-5-5', usage: { input_tokens: 10, cache_read_input_tokens: 90, cache_creation_input_tokens: 0, output_tokens: output } } });
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ transcript: `${msg(4)}\n${msg(50)}\n` }, { emit: 'build: task 1/1 — start' }, { sleep: 300 },
      { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: undefined }, watch: '{ "stallMinutes": 20 }',
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) => /tokens in 100 \/ out 50 · cost unknown/.test(c)), t.comments('s').join('\n'));
  assert.deepEqual(entriesOf(t, 's').map((e) => e.description), ['temper: card session — tokens in 100 / out 50, cost unknown']);
});

test('each session adds one line to sessions.jsonl', async () => {
  const resultEvent = { total_cost_usd: 0.6, modelUsage: { 'claude-opus-5-5': { inputTokens: 10, cacheReadInputTokens: 90, outputTokens: 50 } } };
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [initEvent, { label: 'ready-to-land' }, { resultEvent }] } });
  const { pluginDir } = pluginOf(t, '0.17.0');
  assert.equal(await runCycle({ ...t.opts, pluginDir }), 'ran');
  const lines = readFileSync(join(t.state, 'sessions.jsonl'), 'utf8').trimEnd().split('\n').map(JSON.parse);
  assert.equal(lines.length, 1);
  const [line] = lines;
  assert.match(line.session, /^[0-9a-f-]{36}$/);
  assert.equal(typeof line.minutes, 'number');
  assert.match(line.at, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual({ ...line, session: null, minutes: null, at: null }, { at: null, repo: 'o/app', ticket: 'KAN-1', type: 'story',
    session: null, temper: '0.17.0', minutes: null, outcome: 'ready to land', tokens: { 'claude-opus-5-5': { in: 100, out: 50 } }, costUsd: 0.6 });
});

test('a stalled session adds its line with the outcome stalled and no cost', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: undefined }, watch: '{ "stallMinutes": 20 }',
  });
  assert.equal(await runCycle(t.opts), 'ran');
  const [line, ...rest] = readFileSync(join(t.state, 'sessions.jsonl'), 'utf8').trimEnd().split('\n').map(JSON.parse);
  assert.equal(rest.length, 0);
  assert.equal(line.outcome, 'stalled');
  assert.equal(line.costUsd, null);
});

test('a session log that cannot be written is only a note, and the session comment is still posted', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ label: 'ready-to-land' }, result()] } });
  mkdirSync(join(t.state, 'sessions.jsonl'), { recursive: true });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^KAN-1 watch: note — session log not written: /m);
  assert.equal(t.comments('s').filter((c) => /^🔧 temper: Session /.test(c)).length, 1, t.comments('s').join('\n'));
});

test('a transcript that cannot be read leaves the tokens unknown and the card going', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: undefined }, watch: '{ "stallMinutes": 20 }',
  });
  // Once the session has written its transcript, swap the file for a directory, so reading it fails.
  const projects = join(t.opts.home, '.claude', 'projects');
  const spoil = () => {
    if (!existsSync(projects)) return;
    for (const d of readdirSync(projects)) for (const f of readdirSync(join(projects, d))) {
      const file = join(projects, d, f);
      if (f.endsWith('.jsonl') && statSync(file).isFile() && statSync(file).size > 0) { rmSync(file); mkdirSync(file); }
    }
  };
  assert.equal(await runCycle({ ...t.opts, sleep: (ms) => { spoil(); return sleep(ms); } }), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.match(t.events(), /^KAN-1 watch: note — tokens not read: /m);
  assert.deepEqual(entriesOf(t, 's').map((e) => e.description), ['temper: card session — tokens unknown, cost unknown']);
});

test('with no stall time, hours of silence do not stop the session', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], limits: { stallMs: undefined },
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { advanceClock: 5 * 60 * MIN }, { sleep: 300 }, ...ready] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  assert.doesNotMatch(t.events(), /watch: blocked/);
});

test('the supervise tick is 30 s with no stall time and a quarter of it otherwise', () => {
  assert.equal(supervisionTick(null), 30_000);
  assert.equal(supervisionTick(20 * MIN), 30_000);
  assert.equal(supervisionTick(60_000), 15_000);
});

test('a running session is supervised every 30 s when no stall time is set', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], limits: { stallMs: undefined, tickMs: undefined },
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, ...ready] },
  });
  const asked = [];
  // Ask for the real tick, wait only a moment, so the loop is seen without waiting 30 s.
  const sleepFast = (ms) => { asked.push(ms); return sleep(Math.min(ms, 20)); };
  assert.equal(await runCycle({ ...t.opts, sleep: sleepFast }), 'ran');
  assert.ok(asked.includes(30_000), `asked for ${[...new Set(asked)].join(', ')}`);
});
