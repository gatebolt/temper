import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  agentLogFile,
  clearTreeCache,
  readEvents,
  readTree,
  TreeFormatError,
  type AgentNode,
  type SessionEvent,
  type Tree,
} from '../lib/agent-tree.ts';
import {
  FIXTURE_FACTS,
  addDepth3,
  appendHalfLine,
  breakLineMidFile,
  dropMetaKey,
  installFixture,
  type FixtureName,
} from './helpers/agent-tree-fixtures.ts';
import { tempDir } from './helpers/temp-dir.ts';

function install(name: FixtureName) {
  return installFixture(name, { configDir: tempDir('temper-tree-') });
}

function walk(node: AgentNode, parent: AgentNode | null = null): { node: AgentNode; parent: AgentNode | null }[] {
  return [{ node, parent }, ...node.children.flatMap((child) => walk(child, node))];
}

function byId(tree: Tree): Map<string, { node: AgentNode; parent: AgentNode | null }> {
  return new Map(walk(tree.root).map((entry) => [entry.node.id, entry]));
}

function agentLog(dir: string, id: string) {
  return join(dir, 'subagents', `agent-${id}.jsonl`);
}

function agentMeta(dir: string, id: string) {
  return join(dir, 'subagents', `agent-${id}.meta.json`);
}

function setMetaKey(metaFile: string, key: string, value: unknown) {
  const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
  meta[key] = value;
  writeFileSync(metaFile, `${JSON.stringify(meta)}\n`);
}

// Sets is_error on the tool_result for `toolUseId` in `file`: no real Agent result carries it.
function markResultError(file: string, toolUseId: string) {
  const lines = readFileSync(file, 'utf8').split('\n');
  let marked = false;
  const out = lines.map((line) => {
    if (!line.includes(toolUseId)) return line;
    const event = JSON.parse(line);
    for (const block of Array.isArray(event.message?.content) ? event.message.content : []) {
      if (block.type === 'tool_result' && block.tool_use_id === toolUseId) {
        block.is_error = true;
        marked = true;
      }
    }
    return JSON.stringify(event);
  });
  assert.ok(marked, `${file} has no result for ${toolUseId}`);
  writeFileSync(file, out.join('\n'));
}

function throwsFormat(fn: () => unknown, file: string, version: 'known' | 'unknown' = 'known'): TreeFormatError {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  assert.ok(caught instanceof TreeFormatError, `expected a TreeFormatError, got ${String(caught)}`);
  assert.equal(caught.file, file);
  assert.match(caught.message, /^can't read Claude Code's files: /);
  assert.ok(caught.message.includes(file), caught.message);
  const by =
    version === 'known' ? /\(written by Claude Code 2\.1\.\S+\)$/ : /\(written by an unknown Claude Code version\)$/;
  assert.match(caught.message, by);
  return caught;
}

test('nested: depth 1 and 2 agents sit under their parents', () => {
  const facts = FIXTURE_FACTS.nested;
  const tree = readTree(install('nested').sessionFile);
  const nodes = byId(tree);
  assert.equal(tree.root.id, 'session');
  assert.equal(tree.root.name, facts.session);
  assert.equal(tree.root.depth, 0);
  assert.equal(tree.agents, facts.agents.length);
  for (const agent of facts.agents) {
    const entry = nodes.get(agent.id);
    assert.ok(entry, `${agent.id} is missing`);
    assert.equal(entry.node.name, agent.name);
    assert.equal(entry.node.depth, agent.depth);
    assert.equal(entry.parent?.id, agent.parentId);
  }
  const deep = facts.agents.find((agent) => agent.depth === 2)!;
  assert.ok(!tree.root.children.some((child) => child.id === deep.id));
});

test('depth 3 links the same way', () => {
  const { sessionFile, dir } = install('nested');
  const made = addDepth3(dir);
  const entry = byId(readTree(sessionFile)).get(made.agentId);
  assert.ok(entry);
  assert.equal(entry.parent?.id, made.parentId);
  assert.equal(entry.node.depth, 3);
  assert.equal(entry.node.name, made.name);
  assert.equal(entry.node.startedAt, Date.parse(made.startedAt));
});

test("an agent starts at its parent's Agent call, not its own first line", () => {
  const nodes = byId(readTree(install('nested').sessionFile));
  for (const agent of FIXTURE_FACTS.nested.agents) {
    const node = nodes.get(agent.id)!.node;
    assert.equal(node.startedAt, Date.parse(agent.startedAt), agent.id);
    assert.ok(node.startedAt! < Date.parse(agent.openedAt!), agent.id);
  }
});

test('children are ordered by startedAt', () => {
  for (const { node } of walk(readTree(install('nested').sessionFile).root)) {
    const starts = node.children.map((child) => child.startedAt!);
    assert.deepEqual(
      starts,
      [...starts].sort((a, b) => a - b),
    );
  }
});

test('background agent ends at its task-notification', () => {
  const { sessionFile, dir } = install('nested');
  const nodes = byId(readTree(sessionFile));
  const notified = new Map<string, number>();
  for (const line of readFileSync(sessionFile, 'utf8').split('\n').filter(Boolean)) {
    const event = JSON.parse(line);
    const match = /<tool-use-id>(\S+?)<\/tool-use-id>/.exec(JSON.stringify(event));
    if (match && !notified.has(match[1])) notified.set(match[1], Date.parse(event.timestamp));
  }
  const background = FIXTURE_FACTS.nested.agents.filter((agent) => agent.requestShape === 'background');
  assert.ok(background.length > 0);
  for (const agent of background) {
    const meta = JSON.parse(readFileSync(agentMeta(dir, agent.id), 'utf8'));
    const node = nodes.get(agent.id)!.node;
    assert.equal(node.status, 'done', agent.id);
    assert.equal(node.endedAt, notified.get(meta.toolUseId), agent.id);
  }
});

test('a foreground agent ends at its result', () => {
  const nodes = byId(readTree(install('nested').sessionFile));
  for (const agent of FIXTURE_FACTS.nested.agents.filter((a) => a.requestShape === 'foreground')) {
    const node = nodes.get(agent.id)!.node;
    assert.equal(node.status, 'done');
    assert.ok(node.endedAt! > node.startedAt!, agent.id);
  }
});

test('failed: error result and stopped by user are failed', () => {
  const facts = FIXTURE_FACTS.failed;
  const { sessionFile, dir } = install('failed');
  let nodes = byId(readTree(sessionFile));
  for (const agent of facts.agents) {
    assert.equal(nodes.get(agent.id)!.node.status, agent.status, agent.id);
  }
  assert.ok(facts.agents.some((agent) => agent.stoppedByUser && agent.status === 'failed'));

  const foreground = facts.agents.find((agent) => agent.requestShape === 'foreground')!;
  const toolUseId = JSON.parse(readFileSync(agentMeta(dir, foreground.id), 'utf8')).toolUseId;
  markResultError(sessionFile, toolUseId);
  nodes = byId(readTree(sessionFile));
  assert.equal(nodes.get(foreground.id)!.node.status, 'failed');
});

test("older: no model and no finished give null model and the status from the parent's log", () => {
  const facts = FIXTURE_FACTS.older;
  const nodes = byId(readTree(install('older').sessionFile));
  for (const agent of facts.agents) {
    const entry = nodes.get(agent.id)!;
    assert.equal(entry.node.model, agent.model, agent.id);
    assert.equal(entry.node.status, agent.status, agent.id);
    assert.equal(entry.parent?.id, agent.parentId, agent.id);
    assert.equal(entry.node.startedAt, Date.parse(agent.startedAt), agent.id);
  }
  assert.ok(facts.agents.some((agent) => agent.model === null));
  assert.ok(facts.agents.some((agent) => agent.status === 'failed'));
});

test("a fork's replayed lines are not its own calls", () => {
  const fork = FIXTURE_FACTS.older.agents.find((agent) => agent.forked)!;
  const node = byId(readTree(install('older').sessionFile)).get(fork.id)!.node;
  assert.equal(node.calls, fork.calls);
  assert.equal(node.calls, 1);
  assert.equal(node.now, null);
});

test('running: an agent with no result is running, with now from its last open call', () => {
  const facts = FIXTURE_FACTS.running;
  const tree = readTree(install('running').sessionFile);
  const nodes = byId(tree);
  const open = facts.agents.find((agent) => agent.status === 'running' && agent.now)!;
  const node = nodes.get(open.id)!.node;
  assert.equal(node.status, 'running');
  assert.equal(node.endedAt, null);
  assert.deepEqual(node.now, { call: open.now!.call, sinceEpochMs: Date.parse(open.now!.since) });
  assert.equal(tree.waiting, true);
  for (const agent of facts.agents) assert.equal(nodes.get(agent.id)!.node.status, agent.status, agent.id);
});

test('a finished session is not waiting', () => {
  assert.equal(readTree(install('nested').sessionFile).waiting, false);
});

test('a call other than Bash shows its tool name and first string input', () => {
  const { sessionFile, dir } = install('nested');
  const id = FIXTURE_FACTS.nested.agents[0].id;
  appendFileSync(
    agentLog(dir, id),
    `${JSON.stringify({
      type: 'assistant',
      timestamp: '2026-12-16T12:10:00.000Z',
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'toolu_read', name: 'Read', input: { limit: 3, file_path: '/x/y.ts' } }],
      },
    })}\n`,
  );
  const node = byId(readTree(sessionFile)).get(id)!.node;
  assert.deepEqual(node.now, { call: 'Read /x/y.ts', sinceEpochMs: Date.parse('2026-12-16T12:10:00.000Z') });
});

test('calls count each tool call once', () => {
  const tree = readTree(install('nested').sessionFile);
  const nodes = byId(tree);
  assert.equal(tree.root.calls, FIXTURE_FACTS.nested.root.calls);
  for (const agent of FIXTURE_FACTS.nested.agents) {
    assert.equal(nodes.get(agent.id)!.node.calls, agent.calls, agent.id);
  }
});

test('the root carries its first line, its last model and no status', () => {
  for (const name of ['nested', 'older', 'failed'] as const) {
    const root = readTree(install(name).sessionFile).root;
    const facts = FIXTURE_FACTS[name].root;
    assert.equal(root.startedAt, Date.parse(facts.startedAt), name);
    assert.equal(root.model, facts.model, name);
    assert.equal(root.now, facts.now, name);
    assert.equal(root.status, null, name);
  }
});

test('session without agents', () => {
  const { sessionFile, dir } = install('nested');
  rmSync(dir, { recursive: true });
  const tree = readTree(sessionFile);
  assert.equal(tree.agents, 0);
  assert.deepEqual(tree.root.children, []);
  assert.equal(tree.root.calls, FIXTURE_FACTS.nested.root.calls);
});

test('lastWrite is the latest mtime among the files', () => {
  const { sessionFile, dir } = install('nested');
  const files = [sessionFile, ...readdirSync(join(dir, 'subagents')).map((name) => join(dir, 'subagents', name))];
  const latest = Math.max(...files.map((file) => statSync(file).mtimeMs));
  assert.equal(readTree(sessionFile).lastWrite, latest);
});

test('a half-written last line is ignored and read whole once complete', () => {
  const { sessionFile } = install('nested');
  const before = readTree(sessionFile);
  const original = readFileSync(sessionFile, 'utf8');
  appendHalfLine(sessionFile);
  const half = readTree(sessionFile);
  assert.deepEqual(half.root, before.root);
  assert.equal(half.agents, before.agents);
  assert.equal(half.waiting, before.waiting);

  const written = readFileSync(sessionFile, 'utf8').slice(original.length);
  const whole = JSON.stringify({
    type: 'assistant',
    timestamp: '2026-12-16T12:09:00.000Z',
    message: {
      role: 'assistant',
      model: 'claude-made-up',
      content: [{ type: 'tool_use', id: 'toolu_new', name: 'Bash', input: { command: 'echo hi' } }],
    },
  });
  assert.ok(whole.startsWith(written), 'the completed line must extend the half line');
  appendFileSync(sessionFile, `${whole.slice(written.length)}\n`);
  const after = readTree(sessionFile);
  assert.equal(after.root.calls, before.root.calls + 1);
  assert.equal(after.root.model, 'claude-made-up');
  assert.deepEqual(after.root.now, { call: 'echo hi', sinceEpochMs: Date.parse('2026-12-16T12:09:00.000Z') });
  assert.equal(after.waiting, true);
});

test('a broken line mid-file stops the tree', () => {
  const { sessionFile, dir } = install('nested');
  const log = agentLog(dir, FIXTURE_FACTS.nested.agents[0].id);
  breakLineMidFile(log, 1);
  const err = throwsFormat(() => readTree(sessionFile), log);
  assert.ok(err.message.includes('Claude Code 2.1.'), err.message);
  assert.match(err.version!, /^2\.1\./);
});

test('a line that is JSON but not an object stops the tree', () => {
  const { sessionFile } = install('nested');
  const lines = readFileSync(sessionFile, 'utf8').split('\n');
  lines[2] = '[1, 2]';
  writeFileSync(sessionFile, lines.join('\n'));
  throwsFormat(() => readTree(sessionFile), sessionFile);
});

test("a meta that is not a JSON object stops the tree, with its agent log's version", () => {
  const { sessionFile, dir } = install('nested');
  const id = FIXTURE_FACTS.nested.agents[0].id;
  const log = agentLog(dir, id);
  writeFileSync(log, readFileSync(log, 'utf8').replace(/"version":"[^"]*"/g, '"version":"2.1.999"'));
  const meta = agentMeta(dir, id);
  writeFileSync(meta, '"just a string"\n');
  const err = throwsFormat(() => readTree(sessionFile), meta);
  assert.equal(err.version, '2.1.999');
});

test("a meta error falls back to the session log's version when the agent has no log", () => {
  const { sessionFile, dir } = install('nested');
  const id = FIXTURE_FACTS.nested.agents[0].id;
  rmSync(agentLog(dir, id));
  const meta = agentMeta(dir, id);
  writeFileSync(meta, 'not json\n');
  throwsFormat(() => readTree(sessionFile), meta);
});

test('a meta without toolUseId stops the tree', () => {
  const { sessionFile, dir } = install('nested');
  const meta = agentMeta(dir, FIXTURE_FACTS.nested.agents[0].id);
  dropMetaKey(meta, 'toolUseId');
  throwsFormat(() => readTree(sessionFile), meta);
});

test('a meta without description stops the tree', () => {
  const { sessionFile, dir } = install('nested');
  const meta = agentMeta(dir, FIXTURE_FACTS.nested.agents[0].id);
  dropMetaKey(meta, 'description');
  throwsFormat(() => readTree(sessionFile), meta);
});

test('a meta without spawnDepth still reads', () => {
  const { sessionFile, dir } = install('nested');
  const agent = FIXTURE_FACTS.nested.agents[0];
  dropMetaKey(agentMeta(dir, agent.id), 'spawnDepth');
  assert.equal(byId(readTree(sessionFile)).get(agent.id)?.node.name, agent.name);
});

test('an agent whose toolUseId matches no call stops the tree', () => {
  const { sessionFile, dir } = install('nested');
  const meta = agentMeta(dir, FIXTURE_FACTS.nested.agents[0].id);
  setMetaKey(meta, 'toolUseId', 'toolu_01NOSUCHCALLNOSUCHCALL');
  throwsFormat(() => readTree(sessionFile), meta);
});

test('a parentAgentId that disagrees stops the tree', () => {
  const { sessionFile, dir } = install('nested');
  const deep = FIXTURE_FACTS.nested.agents.find((agent) => agent.depth === 2)!;
  const other = FIXTURE_FACTS.nested.agents.find((agent) => agent.depth === 1 && agent.id !== deep.parentId)!;
  const meta = agentMeta(dir, deep.id);
  setMetaKey(meta, 'parentAgentId', other.id);
  throwsFormat(() => readTree(sessionFile), meta);
});

test('a path that is not a regular file stops the tree', () => {
  const { sessionFile, dir } = install('nested');
  const log = agentLog(dir, FIXTURE_FACTS.nested.agents[0].id);
  rmSync(log);
  symlinkSync(sessionFile, log);
  throwsFormat(() => readTree(sessionFile), log, 'unknown');
});

test('a subagents folder that is a link is not followed', () => {
  const { sessionFile, dir } = install('nested');
  const subagents = join(dir, 'subagents');
  const moved = `${dir}-moved`;
  renameSync(subagents, moved);
  symlinkSync(moved, subagents);
  const tree = readTree(sessionFile);
  assert.equal(tree.agents, 0);
  assert.deepEqual(tree.root.children, []);
});

test('never writes', () => {
  const { sessionFile, dir } = install('older');
  const files = [sessionFile, ...readdirSync(join(dir, 'subagents')).map((name) => join(dir, 'subagents', name))];
  const snapshot = () =>
    files.map((file) => [file, createHash('sha256').update(readFileSync(file)).digest('hex'), statSync(file).mtimeMs]);
  const before = snapshot();
  readTree(sessionFile);
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(readdirSync(join(dir, 'subagents')).length, files.length - 1);
});

function coldRead(sessionFile: string): Tree {
  clearTreeCache();
  return readTree(sessionFile);
}

function bashLine(id: string, command: string, timestamp: string) {
  return `${JSON.stringify({
    type: 'assistant',
    timestamp,
    message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] },
  })}\n`;
}

test('a second readTree after an append reads the new lines', () => {
  const { sessionFile, dir } = install('nested');
  const id = FIXTURE_FACTS.nested.agents[0].id;
  const before = readTree(sessionFile);
  appendFileSync(agentLog(dir, id), bashLine('toolu_appended', 'echo more', '2026-12-16T12:10:00.000Z'));
  appendFileSync(sessionFile, bashLine('toolu_root_appended', 'echo root', '2026-12-16T12:10:01.000Z'));
  const warm = readTree(sessionFile);
  assert.equal(byId(warm).get(id)!.node.calls, byId(before).get(id)!.node.calls + 1);
  assert.equal(warm.root.calls, before.root.calls + 1);
  assert.deepEqual(warm.root.now, { call: 'echo root', sinceEpochMs: Date.parse('2026-12-16T12:10:01.000Z') });
  assert.deepEqual(warm, coldRead(sessionFile));
});

test('a file rewritten shorter is read again from the start', () => {
  const { sessionFile } = install('nested');
  const before = readTree(sessionFile);
  // Drops one line that holds a tool call other than an Agent call, so every agent still links.
  const lines = readFileSync(sessionFile, 'utf8').split('\n');
  const drop = lines.findIndex((line) => line.includes('"type":"tool_use"') && !line.includes('"name":"Agent"'));
  writeFileSync(sessionFile, lines.filter((_, i) => i !== drop).join('\n'));
  const warm = readTree(sessionFile);
  assert.ok(warm.root.calls < before.root.calls);
  assert.deepEqual(warm, coldRead(sessionFile));
});

test('a file rewritten at the same length is read again from the start', () => {
  const { sessionFile } = install('nested');
  readTree(sessionFile);
  const text = readFileSync(sessionFile, 'utf8');
  const at = text.lastIndexOf('"model":"claude-opus-5-5"');
  const changed = `${text.slice(0, at)}"model":"claude-opus-5-6"${text.slice(at + '"model":"claude-opus-5-5"'.length)}`;
  assert.equal(changed.length, text.length);
  writeFileSync(sessionFile, changed);
  utimesSync(sessionFile, new Date(), new Date(Date.now() + 5000));
  const warm = readTree(sessionFile);
  assert.equal(warm.root.model, 'claude-opus-5-6');
  assert.deepEqual(warm, coldRead(sessionFile));
});

test('an incomplete last line is read whole once completed, through the cache', () => {
  const { sessionFile } = install('nested');
  const before = readTree(sessionFile);
  const original = readFileSync(sessionFile, 'utf8');
  appendHalfLine(sessionFile);
  const half = readTree(sessionFile);
  assert.deepEqual(half.root, before.root);
  const written = readFileSync(sessionFile, 'utf8').slice(original.length);
  const whole = bashLine('toolu_whole', 'echo whole', '2026-12-16T12:09:00.000Z');
  assert.ok(whole.startsWith(written));
  appendFileSync(sessionFile, whole.slice(written.length));
  const after = readTree(sessionFile);
  assert.equal(after.root.calls, before.root.calls + 1);
  assert.deepEqual(after, coldRead(sessionFile));
});

test('a broken last line that more lines follow stops the tree, through the cache', () => {
  const { sessionFile } = install('nested');
  appendFileSync(sessionFile, '{"type":"assist');
  const ignored = readTree(sessionFile);
  assert.equal(ignored.root.calls, FIXTURE_FACTS.nested.root.calls);
  appendFileSync(sessionFile, `\n${bashLine('toolu_after', 'echo after', '2026-12-16T12:10:00.000Z')}`);
  throwsFormat(() => readTree(sessionFile), sessionFile);
});

test('a broken last line that ends in a newline stops the tree', () => {
  const { sessionFile } = install('nested');
  appendFileSync(sessionFile, '{"type":"assist\n');
  throwsFormat(() => readTree(sessionFile), sessionFile);
});

function kinds(events: SessionEvent[], kind: SessionEvent['kind']) {
  return events.filter((event) => event.kind === kind);
}

test('readEvents: the root log in file order, a call per tool use and a result per call', () => {
  const { sessionFile } = install('nested');
  const events = readEvents(sessionFile, 'session');
  const calls = kinds(events, 'call');
  assert.equal(calls.length, FIXTURE_FACTS.nested.root.calls);
  assert.equal(kinds(events, 'think').length, 23);
  assert.equal(kinds(events, 'say').length, 19);
  const stamps = events.map((event) => event.at).filter((at): at is number => at !== null);
  assert.deepEqual(
    stamps,
    [...stamps].sort((a, b) => a - b),
  );
  const seen = new Set<string>();
  for (const event of events) {
    if (event.kind === 'call') seen.add(event.id);
    if (event.kind === 'result') assert.ok(seen.has(event.id), `result ${event.id} before its call`);
  }
  assert.equal(kinds(events, 'result').length, calls.length);
});

test("readEvents: a call carries its tool name and the tree's description of it", () => {
  const { sessionFile } = install('nested');
  const bash = readEvents(sessionFile, 'session').find((event) => event.kind === 'call' && event.name === 'Bash');
  assert.ok(bash && bash.kind === 'call');
  const line = readFileSync(sessionFile, 'utf8')
    .split('\n')
    .find((text) => text.includes(bash.id) && text.includes('"tool_use"'))!;
  const block = JSON.parse(line).message.content.find((b: { id?: string }) => b.id === bash.id);
  assert.equal(bash.text, block.input.command);
});

test('readEvents: thinking shows only when not blank, results keep string content and is_error', () => {
  const { sessionFile } = install('nested');
  const before = readEvents(sessionFile, 'session').length;
  const line = (message: object) =>
    `${JSON.stringify({ type: 'assistant', timestamp: '2026-12-16T12:09:00.000Z', message })}\n`;
  appendFileSync(
    sessionFile,
    line({ role: 'assistant', content: [{ type: 'thinking', thinking: '  \n' }] }) +
      line({
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'ponder' },
          { type: 'text', text: 'hi' },
        ],
      }) +
      line({
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'toolu_x', name: 'Read', input: { file: 'a.ts' } }],
      }) +
      `${JSON.stringify({
        type: 'user',
        timestamp: '2026-12-16T12:09:01.000Z',
        message: {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'toolu_x', content: 'nope', is_error: true },
            { type: 'text', text: 'not said' },
          ],
        },
      })}\n`,
  );
  const added = readEvents(sessionFile, 'session').slice(before);
  const at = Date.parse('2026-12-16T12:09:00.000Z');
  assert.deepEqual(added, [
    { kind: 'think', at, text: 'ponder' },
    { kind: 'say', at, text: 'hi' },
    { kind: 'call', at, id: 'toolu_x', name: 'Read', text: 'Read a.ts' },
    { kind: 'result', at: at + 1000, id: 'toolu_x', text: 'nope', isError: true },
  ]);
});

test("readEvents: Claude Code's untimed request records are not the session's lines", () => {
  const { sessionFile } = install('nested');
  const before = readEvents(sessionFile, 'session');
  // Newer Claude Code versions keep each request's messages beside the session's own lines, with no timestamp.
  appendFileSync(
    sessionFile,
    `${JSON.stringify({
      type: 'api-request-blob',
      sessionId: 's',
      hash: 'h',
      message: {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'ponder again' },
          { type: 'tool_use', id: 'toolu_blob', name: 'Bash', input: { command: 'cd /x && ls' } },
        ],
      },
    })}\n`,
  );
  assert.deepEqual(readEvents(sessionFile, 'session'), before);
});

test("readEvents: a fork's replayed parent lines are left out", () => {
  const fork = FIXTURE_FACTS.older.agents.find((agent) => agent.forked)!;
  const { sessionFile } = install('older');
  const events = readEvents(sessionFile, fork.id);
  const calls = kinds(events, 'call');
  assert.equal(calls.length, fork.calls);
  const ids = events.flatMap((event) => (event.kind === 'call' || event.kind === 'result' ? [event.id] : []));
  assert.ok(!ids.includes('toolu_0149Rga71tjFZVUCvk91aUCu'), 'the Agent call that started the fork is replayed');
  assert.ok(!ids.includes('toolu_016C9XXYv76qvmm9BJvJaJhX'), 'a parent call is replayed');
});

test('readEvents: an agent that is not a fork reads its whole log', () => {
  const agent = FIXTURE_FACTS.nested.agents[0];
  const { sessionFile } = install('nested');
  assert.equal(kinds(readEvents(sessionFile, agent.id), 'call').length, agent.calls);
});

test('agentLogFile names the session log for the root and the agent log otherwise', () => {
  const { sessionFile, dir } = install('nested');
  assert.equal(agentLogFile(sessionFile, 'session'), sessionFile);
  assert.equal(agentLogFile(sessionFile, 'abc'), agentLog(dir, 'abc'));
});

test('readEvents: a half-written last line is not returned', () => {
  const { sessionFile } = install('nested');
  const before = readEvents(sessionFile, 'session');
  appendHalfLine(sessionFile);
  assert.deepEqual(readEvents(sessionFile, 'session'), before);
});

test('readEvents: a broken line mid-file throws', () => {
  const { sessionFile, dir } = install('nested');
  const id = FIXTURE_FACTS.nested.agents[0].id;
  const log = agentLog(dir, id);
  breakLineMidFile(log, 1);
  const err = throwsFormat(() => readEvents(sessionFile, id), log);
  assert.match(err.message, /line 2 isn't JSON/);
});

test('readEvents: a second read after an append reads only the appended bytes', () => {
  const { sessionFile } = install('nested');
  const before = readEvents(sessionFile, 'session');
  // An early line changed in place, at the same length, is not read again: only the appended bytes are.
  const text = readFileSync(sessionFile, 'utf8');
  writeFileSync(sessionFile, text.replace('"skill":"review"', '"skill":"reviev"'));
  appendFileSync(sessionFile, bashLine('toolu_appended', 'echo more', '2026-12-16T12:10:00.000Z'));
  const at = Date.parse('2026-12-16T12:10:00.000Z');
  assert.deepEqual(readEvents(sessionFile, 'session'), [
    ...before,
    { kind: 'call', at, id: 'toolu_appended', name: 'Bash', text: 'echo more' },
  ]);
  clearTreeCache();
  assert.ok(readEvents(sessionFile, 'session').some((e) => e.kind === 'call' && e.text === 'Skill reviev'));
});

test('readEvents: a file rewritten, not appended, is read again whole', () => {
  const { sessionFile } = install('nested');
  readEvents(sessionFile, 'session');
  const text = readFileSync(sessionFile, 'utf8');
  writeFileSync(sessionFile, text.replace('"skill":"review"', '"skill":"reviev"'));
  utimesSync(sessionFile, new Date(), new Date(Date.now() + 5000));
  const warm = readEvents(sessionFile, 'session');
  assert.ok(warm.some((e) => e.kind === 'call' && e.text === 'Skill reviev'));
  clearTreeCache();
  assert.deepEqual(warm, readEvents(sessionFile, 'session'));
});
