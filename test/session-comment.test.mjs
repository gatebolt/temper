import test from 'node:test';
import assert from 'node:assert/strict';
import { drawTree } from '../lib/agent-tree.ts';
import { COMMENT_MAX, MARKER } from '../lib/board.ts';
import { checkResult, sessionComment } from '../lib/session-comment.ts';
import { summaryLines } from '../lib/session-record.ts';

const base = { sessionId: 'sid-1', outcome: 'ready to land', ms: 125_000,
  usage: { input_tokens: 1200, output_tokens: 340, cost_usd: 1.5 }, fixRound: 1, fixRounds: 3,
  commits: [{ sha: 'abc1234', title: 'feat: one' }], files: ['a.js', 'b.js'], verdictLine: 'clean',
  keys: [{ name: 'temper KAN-1 sid-1', id: 'k1', start: 'temp', createdAt: 0, deletedAt: 1000 }],
  transcript: { links: [{ name: 'sid-1.jsonl.gz', url: 'http://x/y' }] } };

test('lists every field', () => {
  assert.equal(sessionComment(base), [
    'Session sid-1 — ready to land',
    'Time 2 min · tokens in 1200 / out 340 · cost $1.50 · fix round 1 of 3',
    'Commits:', 'abc1234 feat: one',
    'Files changed: 2: a.js, b.js',
    'Check: clean',
    'Keys: temper KAN-1 sid-1 (id k1, starts temp) 1970-01-01T00:00:00.000Z → 1970-01-01T00:00:01.000Z',
    'Transcript: [sid-1.jsonl.gz](http://x/y)',
  ].join('\n'));
});

test('cuts the file list at 20 and says how many more', () => {
  const files = Array.from({ length: 23 }, (_, i) => `f${i}`);
  const line = sessionComment({ ...base, files }).split('\n').find((l) => l.startsWith('Files changed'));
  assert.equal(line, `Files changed: 23: ${files.slice(0, 20).join(', ')} and 3 more`);
});

test('says none for no commits and not run for no check', () => {
  const text = sessionComment({ ...base, commits: [], verdictLine: undefined, transcript: undefined });
  assert.match(text, /^Commits: none$/m);
  assert.match(text, /^Check: not run$/m);
  assert.match(text, /^Transcript: none found$/m);
});

test('says unknown for a cost and tokens the session never reported, never $0.00', () => {
  for (const usage of [null, { input_tokens: 5 }, {}]) {
    const line = sessionComment({ ...base, usage }).split('\n')[1];
    assert.equal(line, 'Time 2 min · tokens unknown · cost unknown · fix round 1 of 3');
  }
});

test("checkResult reads the Result of temper's Check verdict comment, and nothing else", () => {
  const verdict = '🔧 temper: ## Check verdict\n\n- Result: not clean\n- Commit: abc, tree clean\n- Blocking: x';
  assert.equal(checkResult(verdict), 'not clean');
  assert.equal(checkResult('🔧 temper: ## Check verdict\n- Result:   clean  \n'), 'clean');
  assert.equal(checkResult('## Check verdict\n\n- Result: clean'), null);
  assert.equal(checkResult('🔧 temper: Decisions\n- Result: clean'), null);
  assert.equal(checkResult('🔧 temper: ## Check verdict\n\nno result line'), null);
  assert.equal(checkResult(undefined), null);
});

test('the tree follows the time line in a code block', () => {
  const lines = sessionComment({ ...base, tree: { lines: ['✓ a · 1 min · x · 2 calls', '  ✗ b · 1 min · x · 1 calls'] } }).split('\n');
  assert.deepEqual(lines.slice(1, 7), [lines[1], 'Agents:', '```', '✓ a · 1 min · x · 2 calls', '  ✗ b · 1 min · x · 1 calls', '```']);
  assert.match(lines[1], /^Time /);
  assert.match(lines[7], /^Commits:/);
});

test('a tree note is one line', () => {
  const lines = sessionComment({ ...base, tree: { note: 'bad line 3' } }).split('\n');
  assert.equal(lines[2], 'Agents: tree not drawn — bad line 3');
  assert.match(lines[3], /^Commits:/);
});

test('no tree, or one with no lines, adds nothing', () => {
  for (const tree of [null, undefined, { lines: [] }]) assert.doesNotMatch(sessionComment({ ...base, tree }), /Agents/);
});

const START = Date.UTC(2026, 11, 16, 12, 0, 0);
const agentNode = (i, name) => ({ id: `a${i}`, name, depth: 1, startedAt: START, endedAt: START + 60_000, status: 'done',
  model: 'claude-opus-5-5', calls: 12, now: null, isFork: false, children: [] });
const treeOf = (names) => {
  const root = { ...agentNode(0, 'sid-1'), id: 'session', depth: 0, children: names.map((n, i) => agentNode(i + 1, n)) };
  return { root, agents: names.length, lastWrite: START + 60_000, waiting: false };
};
const drawn = (tree) => ({ draw: (maxLines) => drawTree(tree, { now: START, finished: true, maxLines }) });
const summaryOf = ({ slowest = 5, silences = 10, timeline = 40 } = {}) => ({
  slowest: Array.from({ length: slowest }, (_, i) => ({ call: `Bash npm run gate-${i} -- --everything ${'x'.repeat(100)}`,
    ms: (10 - i) * 60_000, agent: 'main' })),
  silences: Array.from({ length: silences }, (_, i) => ({ from: START + i * 600_000, ms: (4 + i) * 60_000, agent: 'reviewer' })),
  timeline: Array.from({ length: timeline }, (_, i) => ({ at: START + i * 60_000,
    text: `build: step ${i} — ${'a long description of what happened in this step '.repeat(2)}` })),
});

test('the summary follows the tree in its own code block, without its heading', () => {
  const summary = summaryOf({ slowest: 1, silences: 0, timeline: 1 });
  const lines = sessionComment({ ...base, tree: { lines: ['✓ a · 1 min · x · 2 calls'] }, summary }).split('\n');
  const at = lines.indexOf('Summary:');
  assert.equal(lines[at - 1], '```', 'right after the tree');
  assert.deepEqual(lines.slice(at, at + 3), ['Summary:', '```', 'Slowest commands:']);
  assert.ok(!lines.includes('## Summary'));
  const end = lines.indexOf('```', at + 2);
  assert.deepEqual(lines.slice(at + 2, end), summaryLines(summary, { timeZone: 'UTC' }).slice(1));
  assert.match(lines[end + 1], /^Commits:/);
});

test('an empty summary adds nothing', () => {
  assert.doesNotMatch(sessionComment({ ...base, summary: { slowest: [], silences: [], timeline: [] } }), /Summary/);
});

const READABLE_LINKS = [{ name: 'sid-1.jsonl.gz', url: 'http://x/y' }, { name: 'sid-1.log.md', url: 'http://x/z' }];

test('over the limit, the timeline gives way first and the whole tree stays', () => {
  const names = Array.from({ length: 30 }, (_, i) => `agent ${i} with a fairly long description of its task`);
  const summary = summaryOf({ timeline: 400 });
  const text = sessionComment({ ...base, transcript: { links: READABLE_LINKS }, tree: drawn(treeOf(names)), summary });
  assert.ok((`${MARKER} ${text}`).length <= COMMENT_MAX, `${text.length}`);
  for (const name of names) assert.ok(text.includes(name), name);
  assert.match(text, /^- … \d+ earlier$/m);
  assert.match(text, /^\(more in the readable record\)$/m);
  assert.equal((text.match(/ · reviewer$/gm) ?? []).length, 10, 'every silence kept');
});

test('a 60+ agent build keeps the end-of-session comment under 10,000 characters with both the tree and the summary', () => {
  const names = Array.from({ length: 65 }, (_, i) =>
    `agent ${i}: review the session record module against the plan and every constraint it names, at length`);
  const commits = Array.from({ length: 15 }, (_, i) => ({ sha: `abc${i}def`, title: `feat(KAN-1): ${'a long commit subject '.repeat(3)}${i}` }));
  const files = Array.from({ length: 40 }, (_, i) => `lib/some/rather/deeply/nested/folder/file-number-${i}.ts`);
  const text = sessionComment({ ...base, commits, files, tree: drawn(treeOf(names)), summary: summaryOf() });
  assert.ok((`${MARKER} ${text}`).length <= COMMENT_MAX, `${(`${MARKER} ${text}`).length}`);
  assert.match(text, /^Agents:$/m);
  assert.match(text, /^Summary:$/m);
  assert.match(text, /^- 10 min 00 s · Bash npm run gate-0/m);
  assert.ok(!text.includes('[… cut to fit]'));
  assert.ok(names.filter((name) => text.includes(name)).length >= 5, 'some agent lines survive');
  assert.ok(/^- \d\d:\d\d:\d\d (?:build: step|· )/m.test(text) || /^- … \d+ shorter$/m.test(text)
    || /^\((?:more in the readable record|cut to fit)\)$/m.test(text), 'a timeline or silence line, or the cut note');
});

test('the Transcript line links the readable record after the raw parts, or says why it is not attached', () => {
  const links = [{ name: 'sid-1.jsonl.gz', url: 'http://x/y' }, { name: 'sid-1.log.md', url: 'http://x/z' }];
  assert.match(sessionComment({ ...base, transcript: { links } }),
    /^Transcript: \[sid-1\.jsonl\.gz\]\(http:\/\/x\/y\), \[sid-1\.log\.md\]\(http:\/\/x\/z\)$/m);
  assert.match(sessionComment({ ...base, transcript: { links: links.slice(0, 1), readable: 'it broke' } }),
    /^Transcript: \[sid-1\.jsonl\.gz\]\(http:\/\/x\/y\); readable record not attached — it broke$/m);
});

test('a cut summary points to the readable record only when it is attached', () => {
  const summary = summaryOf({ timeline: 400 });
  const attached = sessionComment({ ...base, transcript: { links: READABLE_LINKS }, summary });
  assert.match(attached, /^\(more in the readable record\)$/m);
  assert.doesNotMatch(attached, /^\(cut to fit\)$/m);
  for (const transcript of [{ links: READABLE_LINKS.slice(0, 1), readable: 'it broke' }, { links: READABLE_LINKS.slice(0, 1) },
    { note: 'not kept' }, undefined]) {
    const text = sessionComment({ ...base, transcript, summary });
    assert.match(text, /^\(cut to fit\)$/m, JSON.stringify(transcript));
    assert.doesNotMatch(text, /readable record\)$/m);
  }
});

test('a tree that throws while it is drawn is a note, and the comment is still made', () => {
  const tree = { draw: () => { throw new Error('bad node\nsecond line'); } };
  const lines = sessionComment({ ...base, tree }).split('\n');
  assert.equal(lines[2], 'Agents: tree not drawn — bad node');
  assert.match(lines[3], /^Commits:/);
});
