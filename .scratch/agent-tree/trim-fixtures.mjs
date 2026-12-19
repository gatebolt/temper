// Trims real Claude Code session files into the fixtures under test/fixtures/agent-tree/.
// Run by hand, once:  node .scratch/agent-tree/trim-fixtures.mjs
// Reads ~/.claude/projects (read only). Writes test/fixtures/agent-tree/<case>/** and facts.json.
// Tests never run it.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(repo, 'test', 'fixtures', 'agent-tree');
const projects = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects');

// The real sessions. `keep` limits a session to those agents and the ones that start from them.
const SOURCES = {
  // Two background agents' reviews, one of which started two foreground agents of its own.
  nested: {
    project: '-private-tmp-claude-501-s-838534015586-scratchpad-live-refactor4--claude-worktrees-shared-format-module',
    session: '80430ab6-1ee3-43c7-9946-a6e8390605d6',
    scrub: false,
  },
  // An older Claude Code: metas with no model or finished, aliases for models, one agent that failed,
  // and a depth-2 agent whose log opens before its parent's Agent call.
  older: {
    project: '-Users-agent-zayaan-Developer-warden',
    session: '7ceaf225-7839-47bc-b787-130c7b871a84',
    keep: ['aba58090b145515f3', 'ad02f8d23b3898716', 'a6bab44b9f19f7764', 'acfc156093a9b347d'],
    scrub: true,
  },
  // Two background agents the user stopped, two foreground ones that finished.
  failed: {
    project: '-Users-agent-zayaan-Developer-gatebolt--claude-worktrees-self-hosted-install',
    session: '7bc8eb71-7653-445f-85be-bb4d3d84cc3b',
    scrub: true,
  },
};

const readLines = (file) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
const NOTE = /<task-notification>[\s\S]*?<\/task-notification>/g;
const keepTags = (text) => {
  const found = [];
  for (const note of text.match(NOTE) ?? []) {
    const id = note.match(/<tool-use-id>([^<]+)<\/tool-use-id>/)?.[1];
    const status = note.match(/<status>([^<]+)<\/status>/)?.[1];
    if (id && status) found.push({ id, status });
  }
  return found;
};
const noteText = (id, status) =>
  `<task-notification>\n<tool-use-id>${id}</tool-use-id>\n<status>${status}</status>\n</task-notification>`;
const textOf = (content) =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((block) => (typeof block?.text === 'string' ? block.text : '')).join('\n')
      : '';

function trimInput(name, input = {}) {
  if (name === 'Bash') return { command: 'pnpm test' };
  if (name === 'Agent') {
    const kept = {};
    if (typeof input.description === 'string') kept.description = input.description;
    if (typeof input.subagent_type === 'string') kept.subagent_type = input.subagent_type;
    return kept;
  }
  const kept = {};
  if (typeof input.file_path === 'string') kept.file_path = '/home/u/repo/src/index.ts';
  else if (typeof input.pattern === 'string') kept.pattern = 'TODO';
  else if (typeof input.path === 'string') kept.path = '/home/u/repo';
  else if (typeof input.skill === 'string') kept.skill = 'review';
  return kept;
}

// ctx: { dropIds: Set of Agent call ids to leave out, keepNoteIds: Set of ids whose notifications stay, rename: Map id -> description }
function trimBlocks(content, ctx) {
  if (typeof content === 'string') {
    const notes = keepTags(content);
    if (notes.length) {
      const kept = notes.filter((n) => ctx.keepNoteIds.has(n.id));
      return kept.length ? kept.map((n) => noteText(n.id, n.status)).join('\n') : null;
    }
    return '…';
  }
  if (!Array.isArray(content)) return null;
  const blocks = [];
  for (const block of content) {
    if (block.type === 'text') {
      const notes = keepTags(block.text ?? '');
      if (notes.length) {
        for (const n of notes) if (ctx.keepNoteIds.has(n.id)) blocks.push({ type: 'text', text: noteText(n.id, n.status) });
      } else blocks.push({ type: 'text', text: '…' });
    } else if (block.type === 'thinking') blocks.push({ type: 'thinking', thinking: '…' });
    else if (block.type === 'tool_use') {
      if (ctx.dropIds.has(block.id)) continue;
      const input = trimInput(block.name, block.input);
      if (block.name === 'Agent' && ctx.rename.has(block.id)) input.description = ctx.rename.get(block.id);
      blocks.push({ type: 'tool_use', id: block.id, name: block.name, input });
    } else if (block.type === 'tool_result') {
      if (ctx.dropIds.has(block.tool_use_id)) continue;
      const kept = { type: 'tool_result', tool_use_id: block.tool_use_id };
      if (block.is_error !== undefined) kept.is_error = block.is_error;
      kept.content = textOf(block.content).startsWith('Async agent launched') ? 'Async agent launched' : '…';
      blocks.push(kept);
    }
  }
  return blocks.length ? blocks : null;
}

function trimLog(lines, ctx, { branch, agentLog }) {
  const result = [];
  let opened = false;
  for (const d of lines) {
    const base = {};
    for (const key of ['type', 'timestamp', 'version', 'isSidechain', 'agentId', 'uuid']) {
      if (d[key] !== undefined) base[key] = d[key];
    }
    if (d.gitBranch !== undefined) base.gitBranch = branch ?? d.gitBranch;
    let kept = null;
    if ((d.type === 'assistant' || d.type === 'user') && d.message) {
      const content = trimBlocks(d.message.content, ctx);
      if (content !== null) {
        const message = {};
        for (const key of ['id', 'role', 'model']) if (d.message[key] !== undefined) message[key] = d.message[key];
        message.content = content;
        kept = { ...base, message };
      }
    } else if (d.type === 'queue-operation' && d.operation === 'enqueue' && typeof d.content === 'string') {
      const content = trimBlocks(d.content, ctx);
      if (content && content !== '…') kept = { type: d.type, operation: d.operation, timestamp: d.timestamp, content };
    }
    // The agent log's opening line stays even when it is not a message, with its own timestamp.
    if (agentLog && !opened && d.timestamp) {
      opened = true;
      if (!kept) kept = base;
    }
    if (kept) result.push(kept);
  }
  return result;
}

const jsonl = (lines) => lines.map((line) => JSON.stringify(line)).join('\n') + '\n';
const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());

// The reference reader: what the real files say about every agent in a trimmed session.
function readFacts(dir, session) {
  const subs = join(dir, session, 'subagents');
  const logs = new Map([['session', readLines(join(dir, `${session}.jsonl`))]]);
  const metas = new Map();
  if (existsSync(subs)) {
    for (const name of readdirSync(subs)) {
      if (name.endsWith('.meta.json')) metas.set(name.slice(6, -10), JSON.parse(readFileSync(join(subs, name), 'utf8')));
      else if (name.endsWith('.jsonl')) logs.set(name.slice(6, -6), readLines(join(subs, name)));
    }
  }
  // A forked agent's log replays its parent's lines, so an Agent call can sit in two logs.
  // Its start is the call in the log of the agent that really made it.
  const callAt = new Map();
  const ends = new Map();
  const notes = new Map();
  for (const [owner, lines] of logs) {
    for (const d of lines) {
      const content = d.message?.content;
      if (d.type === 'queue-operation') for (const n of keepTags(d.content)) notes.set(n.id, n.status);
      if (typeof content === 'string') for (const n of keepTags(content)) notes.set(n.id, n.status);
      if (!Array.isArray(content)) continue;
      for (const b of content) {
        if (b.type === 'tool_use' && b.name === 'Agent' && !callAt.has(`${owner}/${b.id}`)) {
          callAt.set(`${owner}/${b.id}`, Date.parse(d.timestamp));
        }
        if (b.type === 'tool_result') ends.set(b.tool_use_id, { error: b.is_error === true, at: Date.parse(d.timestamp) });
        if (b.type === 'text') for (const n of keepTags(b.text)) notes.set(n.id, n.status);
      }
    }
  }
  const stats = (lines) => {
    const calls = new Set();
    const results = new Set();
    let last = null;
    let model = null;
    for (const d of lines) {
      const content = d.message?.content;
      if (d.message?.model && d.type === 'assistant') model = d.message.model;
      if (!Array.isArray(content)) continue;
      for (const b of content) {
        if (b.type === 'tool_use') {
          if (!calls.has(b.id)) last = { id: b.id, name: b.name, input: b.input, since: Date.parse(d.timestamp) };
          calls.add(b.id);
        }
        if (b.type === 'tool_result') results.add(b.tool_use_id);
      }
    }
    const waiting = [...calls].filter((id) => !results.has(id));
    const now = waiting.length && last && waiting.includes(last.id) ? last : null;
    return { calls: calls.size, model, now };
  };
  const nowText = (now) =>
    now && {
      call: now.name === 'Bash' ? now.input.command : `${now.name} ${Object.values(now.input).find((v) => typeof v === 'string') ?? ''}`.trim(),
      since: iso(now.since),
    };
  const rootLines = logs.get('session');
  const rootStats = stats(rootLines);
  const agents = [];
  for (const [id, meta] of metas) {
    const parent = meta.parentAgentId ?? 'session';
    const startedAt = callAt.get(`${parent}/${meta.toolUseId}`);
    if (startedAt === undefined) throw new Error(`${id}: no Agent call for ${meta.toolUseId} in ${parent}`);
    const own = stats(logs.get(id));
    const note = notes.get(meta.toolUseId);
    let status;
    if (meta.requestShape === 'background') status = note ? (note === 'completed' ? 'done' : 'failed') : null;
    else {
      const end = ends.get(meta.toolUseId);
      status = end ? (end.error ? 'failed' : 'done') : null;
    }
    if (status === null) status = meta.stoppedByUser ? 'failed' : 'running';
    const opened = logs.get(id).find((d) => d.timestamp)?.timestamp;
    agents.push({
      id,
      name: meta.description,
      depth: meta.spawnDepth,
      parentId: parent,
      forked: meta.isFork === true,
      requestShape: meta.requestShape ?? null,
      status,
      stoppedByUser: meta.stoppedByUser === true,
      model: meta.model ?? null,
      calls: own.calls,
      startedAt: iso(startedAt),
      openedAt: opened ?? null,
      now: nowText(own.now),
    });
  }
  agents.sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
  const stamps = rootLines.map((d) => d.timestamp).filter(Boolean);
  return {
    session,
    root: { calls: rootStats.calls, model: rootStats.model, startedAt: stamps[0], now: nowText(rootStats.now) },
    agents,
  };
}

function build(name, source) {
  const caseDir = join(out, name);
  const sessionDir = join(caseDir, source.session);
  const subsOut = join(sessionDir, 'subagents');
  const subsIn = join(projects, source.project, source.session, 'subagents');
  mkdirSync(subsOut, { recursive: true });

  let ids = readdirSync(subsIn)
    .filter((f) => f.endsWith('.meta.json'))
    .map((f) => f.slice(6, -10));
  const metaOf = (id) => JSON.parse(readFileSync(join(subsIn, `agent-${id}.meta.json`), 'utf8'));
  if (source.keep) {
    const wanted = new Set(source.keep);
    // Add each wanted agent's parents so the chain stays whole.
    for (const id of [...wanted]) {
      for (let at = metaOf(id).parentAgentId; at; at = metaOf(at).parentAgentId) wanted.add(at);
    }
    ids = ids.filter((id) => wanted.has(id));
  }
  const kept = new Set(ids);
  const keptToolIds = new Set(ids.map((id) => metaOf(id).toolUseId));

  const raw = new Map([['session', readLines(join(projects, source.project, `${source.session}.jsonl`))]]);
  for (const id of ids) raw.set(id, readLines(join(subsIn, `agent-${id}.jsonl`)));

  const dropIds = new Set();
  for (const lines of raw.values()) {
    for (const d of lines) {
      for (const b of Array.isArray(d.message?.content) ? d.message.content : []) {
        if (b.type === 'tool_use' && b.name === 'Agent' && !keptToolIds.has(b.id)) dropIds.add(b.id);
      }
    }
  }
  const rename = new Map();
  if (source.scrub) {
    ids.forEach((id, n) => {
      const meta = metaOf(id);
      rename.set(meta.toolUseId, `${meta.agentType.replace(/^.*:/, '')} ${n + 1}`);
    });
  }
  const ctx = { dropIds, keepNoteIds: keptToolIds, rename };
  const branch = name === 'nested' ? undefined : 'main';

  writeFileSync(join(caseDir, `${source.session}.jsonl`), jsonl(trimLog(raw.get('session'), ctx, { branch })));
  for (const id of ids) {
    writeFileSync(join(subsOut, `agent-${id}.jsonl`), jsonl(trimLog(raw.get(id), ctx, { branch, agentLog: true })));
    const meta = metaOf(id);
    if (rename.has(meta.toolUseId)) meta.description = rename.get(meta.toolUseId);
    writeFileSync(join(subsOut, `agent-${id}.meta.json`), JSON.stringify(meta) + '\n');
  }
  return kept;
}

// `running`: nested, cut short. The Quality review (a0ec12ae…) has no end yet, and its log stops after a call.
function cutRunning(from, to, session, agentId) {
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
  const subs = join(to, session, 'subagents');
  const meta = JSON.parse(readFileSync(join(subs, `agent-${agentId}.meta.json`), 'utf8'));
  delete meta.finished;
  writeFileSync(join(subs, `agent-${agentId}.meta.json`), JSON.stringify(meta) + '\n');

  const parentFile = join(to, `${session}.jsonl`);
  const parent = readLines(parentFile).filter((d) => {
    const text = typeof d.content === 'string' ? d.content : textOf(d.message?.content);
    return !(text.includes('<task-notification>') && text.includes(`<tool-use-id>${meta.toolUseId}</tool-use-id>`));
  });
  writeFileSync(parentFile, jsonl(parent));

  // Cut after the last Bash call that still has a result after it, so that the call has none.
  const logFile = join(subs, `agent-${agentId}.jsonl`);
  const lines = readLines(logFile);
  let cut = -1;
  lines.forEach((d, i) => {
    if (d.type === 'assistant' && Array.isArray(d.message.content) && d.message.content.some((b) => b.type === 'tool_use' && b.name === 'Bash')) cut = i;
  });
  if (cut < 0) throw new Error('no Bash call to stop at');
  writeFileSync(logFile, jsonl(lines.slice(0, cut + 1)));
}

rmSync(out, { recursive: true, force: true });
const facts = {};
for (const [name, source] of Object.entries(SOURCES)) {
  build(name, source);
  facts[name] = readFacts(join(out, name), source.session);
}
cutRunning(join(out, 'nested'), join(out, 'running'), SOURCES.nested.session, 'a0ec12ae7cdee4f86');
facts.running = readFacts(join(out, 'running'), SOURCES.nested.session);
writeFileSync(join(out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n');
console.log(JSON.stringify(facts, null, 1).slice(0, 6000));
