import test from 'node:test';
import assert from 'node:assert/strict';
import { checkResult, sessionComment } from '../lib/session-comment.ts';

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
