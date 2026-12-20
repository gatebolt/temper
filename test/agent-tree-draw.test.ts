import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentLine, clearTreeCache, drawTree, readTree, type AgentNode, type Tree } from '../lib/agent-tree.ts';
import { installFixture } from './helpers/agent-tree-fixtures.ts';
import { tempDir } from './helpers/temp-dir.ts';

const MIN = 60000;
const NOW = 1_000_000_000_000;

function node(over: Partial<AgentNode> & { name: string }): AgentNode {
  return {
    id: over.name,
    depth: 1,
    startedAt: NOW - 12 * MIN,
    endedAt: NOW,
    status: 'done',
    model: 'claude-opus-5-5',
    calls: 48,
    now: null,
    isFork: false,
    children: [],
    ...over,
  };
}

function tree(children: AgentNode[], root: Partial<AgentNode> = {}): Tree {
  const count = (n: AgentNode): number => n.children.reduce((s, c) => s + 1 + count(c), 0);
  const r = node({ name: 'sess', id: 'session', depth: 0, status: null, endedAt: null, children, ...root });
  return { root: r, agents: count(r), lastWrite: NOW, waiting: false };
}

test('marks, minutes, model and calls per line', () => {
  const t = tree([
    node({ name: 'Implement task 1' }),
    node({
      name: 'Implement task 2',
      status: 'running',
      endedAt: null,
      startedAt: NOW - 4 * MIN,
      model: 'claude-sonnet-5-5',
      calls: 20,
      now: { call: 'docker pull node:24', since: NOW - 3 * MIN },
    }),
    node({ name: 'Broke', status: 'failed', calls: 1 }),
    node({ name: 'Old reviewer', status: null, startedAt: NOW - 2 * MIN, endedAt: null, model: null, calls: 9 }),
  ]);
  assert.deepEqual(drawTree(t, { now: NOW, header: 'H' }), [
    'H',
    '✓ Implement task 1 · 12 min · opus-5-5 · 48 calls',
    '⏳ Implement task 2 · 4 min · sonnet-5-5 · 20 calls',
    '   now: docker pull node:24 (3 min)',
    '✗ Broke · 12 min · opus-5-5 · 1 calls',
    '? Old reviewer · 2 min · ? · 9 calls',
  ]);
});

test('nesting indents two spaces per depth', () => {
  const grand = node({
    name: 'Grand',
    depth: 2,
    status: 'running',
    endedAt: null,
    now: { call: 'ls', since: NOW - MIN },
  });
  const t = tree([node({ name: 'Child', children: [grand] })]);
  assert.deepEqual(drawTree(t, { now: NOW }), [
    '✓ Child · 12 min · opus-5-5 · 48 calls',
    '  ⏳ Grand · 12 min · opus-5-5 · 48 calls',
    '     now: ls (1 min)',
  ]);
});

test('now line is first line cut to 60', () => {
  const long = 'x'.repeat(100);
  const t = tree([
    node({ name: 'A', status: 'running', now: { call: `cat <<EOF\nline2\nline3`, since: NOW } }),
    node({ name: 'B', status: 'running', now: { call: long, since: NOW } }),
  ]);
  const lines = drawTree(t, { now: NOW });
  assert.equal(lines[1], '   now: cat <<EOF (0 min)');
  assert.equal(lines[3], `   now: ${'x'.repeat(59)}… (0 min)`);
});

test('an Agent call is not drawn as a now line, for an agent or the root', () => {
  const t = tree([node({ name: 'A', status: 'running', now: { call: 'Agent do it', since: NOW } })], {
    now: { call: 'Agent go', since: NOW },
  });
  assert.deepEqual(drawTree(t, { now: NOW, header: 'H' }), ['H', '⏳ A · 12 min · opus-5-5 · 48 calls']);
});

test("the root's now sits under the header at depth-1 indent", () => {
  const t = tree([node({ name: 'A' })], { now: { call: 'Bash ls', since: NOW - 2 * MIN } });
  assert.deepEqual(drawTree(t, { now: NOW, header: 'H' }), [
    'H',
    '   now: Bash ls (2 min)',
    '✓ A · 12 min · opus-5-5 · 48 calls',
  ]);
});

test('missing fields show ?', () => {
  const t = tree([node({ name: 'A', status: null, startedAt: null, endedAt: null, model: null })]);
  assert.deepEqual(drawTree(t, { now: NOW }), ['? A · ? min · ? · 48 calls']);
});

test('a running agent is ✗ once the build is finished', () => {
  const t = tree([node({ name: 'A', status: 'running', endedAt: null })]);
  assert.match(drawTree(t, { now: NOW, finished: true })[0]!, /^✗ A/);
});

test('cap keeps 99 lines and says how many agents are left', () => {
  const t = tree(Array.from({ length: 150 }, (_, i) => node({ name: `a${i}` })));
  const lines = drawTree(t, { now: NOW, maxLines: 100 });
  assert.equal(lines.length, 100);
  assert.equal(lines[98], '✓ a98 · 12 min · opus-5-5 · 48 calls');
  assert.equal(lines[99], '… 51 more agents');
});

test('the cap excludes the header', () => {
  const t = tree(Array.from({ length: 5 }, (_, i) => node({ name: `a${i}` })));
  const lines = drawTree(t, { now: NOW, header: 'H', maxLines: 3 });
  assert.deepEqual(lines.slice(0, 1).concat(lines.slice(-1)), ['H', '… 3 more agents']);
  assert.equal(lines.length, 4);
});

test('the real nested fixture draws without ?', () => {
  clearTreeCache();
  const { sessionFile } = installFixture('nested', { configDir: tempDir('temper-tree-') });
  const t = readTree(sessionFile);
  const lines = drawTree(t, { now: t.lastWrite, header: 'H' });
  assert.ok(lines.length > t.agents);
  for (const l of lines) assert.ok(!l.includes('?'), l);
});

test('a finished tree ends open agents at its last write, not the clock', () => {
  const t = tree([
    node({
      name: 'A',
      status: 'running',
      endedAt: null,
      startedAt: NOW - 20 * MIN,
      now: { call: 'ls', since: NOW - 5 * MIN },
    }),
  ]);
  assert.deepEqual(drawTree(t, { now: NOW + 3 * 24 * 60 * MIN, finished: true }), [
    '✗ A · 20 min · opus-5-5 · 48 calls',
    '   now: ls (5 min)',
  ]);
});

test('agentLine is the tree line of one agent', () => {
  const grand = node({ name: 'Grand', depth: 2, status: 'running', endedAt: null });
  assert.equal(agentLine(grand, { now: NOW }), '  ⏳ Grand · 12 min · opus-5-5 · 48 calls');
  assert.equal(agentLine(grand, { now: NOW, finished: true }), '  ✗ Grand · 12 min · opus-5-5 · 48 calls');
});

test('agentLine for the root has no indent', () => {
  const root = node({ name: 'sess', depth: 0, status: null });
  assert.equal(agentLine(root, { now: NOW }), '? sess · 12 min · opus-5-5 · 48 calls');
});
