import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// Reads a Claude Code session log and its agents' logs into a tree, read only. The rules for linking agents are in
// .scratch/agent-tree/research/nested-agents.md.

export type AgentStatus = 'done' | 'running' | 'failed' | null; // null: the files don't say
export type NowCall = { call: string; since: number }; // since: ms epoch of the waiting tool call
export type AgentNode = {
  id: string; // 'session' for the root, else the agent file id
  name: string; // meta.description; the root's name is the session id
  depth: number; // 0 for the root
  startedAt: number | null; // root: its first line; agent: its parent's Agent call time
  endedAt: number | null;
  status: AgentStatus;
  model: string | null; // meta.model; root: the last assistant message's model
  calls: number; // distinct tool_use ids in its own log
  now: NowCall | null; // last tool_use in its own log with no tool_result yet
  children: AgentNode[]; // ordered by startedAt
};
export type Tree = { root: AgentNode; agents: number; lastWrite: number; waiting: boolean };

export class TreeFormatError extends Error {
  file: string;
  version: string | null;
  constructor(file: string, what: string, version: string | null) {
    const by = version ? `Claude Code ${version}` : 'an unknown Claude Code version';
    super(`can't read Claude Code's files: ${file} ${what} (written by ${by})`);
    this.name = 'TreeFormatError';
    this.file = file;
    this.version = version;
  }
}

type Block = {
  type?: unknown;
  id?: unknown;
  name?: unknown;
  input?: unknown;
  tool_use_id?: unknown;
  is_error?: unknown;
  content?: unknown;
  text?: unknown;
};
type Line = {
  type?: unknown;
  timestamp?: unknown;
  version?: unknown;
  content?: unknown;
  message?: { model?: unknown; content?: unknown };
};
type Stamped = { line: Line; at: number | null };
type Log = { file: string; lines: Stamped[]; version: string | null; mtime: number };
type Meta = {
  toolUseId: string;
  description: string;
  parentAgentId: string | null;
  model: string | null;
  isFork: boolean;
  stoppedByUser: boolean;
};
type Agent = { id: string; meta: Meta; metaFile: string; log: Log; own: Stamped[] };
type End = { at: number | null; status: 'done' | 'failed' };

const ROOT = 'session';
const NOTIFICATION = /<task-notification>([\s\S]*?)<\/task-notification>/g;

export function readTree(sessionFile: string): Tree {
  const session = readLog(sessionFile);
  const agents = readAgents(sessionFile);
  const owners = new Map<string, Stamped[]>([[ROOT, session.lines]]);
  for (const agent of agents) owners.set(agent.id, agent.own);

  // Every Agent call, by id, with the logs that hold it: a fork's replayed lines are left out, so a duplicate here
  // is never a fork copying its parent.
  const calls = new Map<string, { owner: string; at: number | null }[]>();
  for (const [owner, lines] of owners) {
    for (const { line, at } of lines) {
      for (const block of blocks(line)) {
        if (block.type !== 'tool_use' || block.name !== 'Agent' || typeof block.id !== 'string') continue;
        const held = calls.get(block.id) ?? [];
        if (!held.some((h) => h.owner === owner)) held.push({ owner, at });
        calls.set(block.id, held);
      }
    }
  }

  const root = node(ROOT, path.basename(sessionFile, '.jsonl'), session.lines);
  root.startedAt = session.lines.find((s) => s.at !== null)?.at ?? null;
  root.model = lastModel(session.lines);
  const nodes = new Map<string, AgentNode>([[ROOT, root]]);
  const parents = new Map<string, string>();
  for (const agent of agents) {
    const { meta } = agent;
    const held = calls.get(meta.toolUseId) ?? [];
    if (!held.length) {
      throw new TreeFormatError(agent.metaFile, `names toolUseId ${meta.toolUseId}, which matches no Agent call`, null);
    }
    const call = meta.parentAgentId
      ? held.find((h) => h.owner === meta.parentAgentId)
      : (held.find((h) => h.owner === ROOT) ?? held[0]);
    if (!call) {
      throw new TreeFormatError(
        agent.metaFile,
        `names parentAgentId ${meta.parentAgentId}, but its Agent call is in ${held.map((h) => h.owner).join(', ')}`,
        null,
      );
    }
    parents.set(agent.id, call.owner);
    const n = node(agent.id, meta.description, agent.own);
    n.startedAt = call.at;
    n.model = meta.model;
    const end = findEnd(meta.toolUseId, owners.get(call.owner)!, session.lines);
    n.endedAt = end?.at ?? null;
    n.status = end?.status ?? 'running';
    if (meta.stoppedByUser) {
      n.status = 'failed';
      n.endedAt ??= [...agent.own].reverse().find((s) => s.at !== null)?.at ?? null;
    }
    nodes.set(agent.id, n);
  }

  for (const [id, parent] of parents) nodes.get(parent)!.children.push(nodes.get(id)!);
  const reached = setDepths(root);
  const lost = agents.find((agent) => !reached.has(agent.id));
  if (lost) throw new TreeFormatError(lost.metaFile, 'is an agent the session never reaches', null);
  for (const n of nodes.values()) n.children.sort((a, b) => (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity));

  const logs = [session, ...agents.map((agent) => agent.log)];
  const mtimes = [...logs.map((log) => log.mtime), ...agents.map((agent) => lstatSync(agent.metaFile).mtimeMs)];
  return {
    root,
    agents: agents.length,
    lastWrite: Math.max(...mtimes),
    waiting: [...nodes.values()].some((n) => n.now !== null),
  };
}

function node(id: string, name: string, lines: Stamped[]): AgentNode {
  return {
    id,
    name,
    depth: 0,
    startedAt: null,
    endedAt: null,
    status: null,
    model: null,
    calls: countCalls(lines),
    now: openCall(lines),
    children: [],
  };
}

function setDepths(root: AgentNode): Set<string> {
  const reached = new Set<string>();
  const visit = (n: AgentNode, depth: number) => {
    reached.add(n.id);
    n.depth = depth;
    for (const child of n.children) visit(child, depth + 1);
  };
  visit(root, 0);
  return reached;
}

// The agents' files sit flat in <session>/subagents/, whatever their depth. A meta makes an agent: a log with none
// (such as a compaction's) is not one.
function readAgents(sessionFile: string): Agent[] {
  const dir = path.join(path.dirname(sessionFile), path.basename(sessionFile, '.jsonl'), 'subagents');
  if (!existsSync(dir)) return [];
  const agents: Agent[] = [];
  for (const name of readdirSync(dir).sort()) {
    const match = /^agent-(.+)\.meta\.json$/.exec(name);
    if (!match) continue;
    const id = match[1];
    const metaFile = path.join(dir, name);
    const meta = readMeta(metaFile);
    const logFile = path.join(dir, `agent-${id}.jsonl`);
    const log = present(logFile) ? readLog(logFile) : { file: logFile, lines: [], version: null, mtime: 0 };
    agents.push({ id, meta, metaFile, log, own: meta.isFork ? forkOwnLines(log.lines, meta.toolUseId) : log.lines });
  }
  return agents;
}

// A fork's log starts by replaying its parent's lines, up to and including the Agent call that started it. Its own
// work begins after the line holding that call's tool_result, which carries the fork's directive.
function forkOwnLines(lines: Stamped[], toolUseId: string): Stamped[] {
  const start = lines.findIndex(({ line }) =>
    blocks(line).some((block) => block.type === 'tool_result' && block.tool_use_id === toolUseId),
  );
  return start === -1 ? [] : lines.slice(start + 1);
}

// lstat, so a link that leads nowhere is still found, and then refused as not a regular file.
function present(file: string): boolean {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

function requireRegular(file: string, version: () => string | null) {
  let regular: boolean;
  try {
    regular = lstatSync(file).isFile();
  } catch {
    regular = false;
  }
  if (!regular) throw new TreeFormatError(file, "isn't a regular file", version());
}

function readMeta(file: string): Meta {
  requireRegular(file, () => null);
  let meta: unknown;
  try {
    meta = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new TreeFormatError(file, "isn't JSON", null);
  }
  if (!isObject(meta)) throw new TreeFormatError(file, "isn't a JSON object", null);
  for (const [key, type] of [
    ['toolUseId', 'string'],
    ['description', 'string'],
    ['spawnDepth', 'number'],
  ] as const) {
    if (typeof meta[key] !== type) throw new TreeFormatError(file, `has no ${key}`, null);
  }
  return {
    toolUseId: meta.toolUseId as string,
    description: meta.description as string,
    parentAgentId: typeof meta.parentAgentId === 'string' ? meta.parentAgentId : null,
    model: typeof meta.model === 'string' ? meta.model : null,
    isFork: meta.isFork === true,
    stoppedByUser: meta.stoppedByUser === true,
  };
}

// An unparseable last line is a line still being written, so it is left out.
function readLog(file: string): Log {
  requireRegular(file, () => null);
  const mtime = lstatSync(file).mtimeMs;
  const raw = readFileSync(file, 'utf8').split('\n');
  const numbered = raw.map((text, i) => ({ text, number: i + 1 })).filter(({ text }) => text.trim() !== '');
  const parsed: { value: unknown; number: number; ok: boolean }[] = numbered.map(({ text, number }) => {
    try {
      return { value: JSON.parse(text), number, ok: true };
    } catch {
      return { value: undefined, number, ok: false };
    }
  });
  const version = () => {
    for (let i = parsed.length - 1; i >= 0; i--) {
      const value = parsed[i].value;
      if (isObject(value) && typeof value.version === 'string') return value.version;
    }
    return null;
  };
  const lines: Stamped[] = [];
  parsed.forEach(({ value, number, ok }, i) => {
    const last = i === parsed.length - 1;
    if (!ok) {
      if (last) return;
      throw new TreeFormatError(file, `line ${number} isn't JSON`, version());
    }
    if (!isObject(value)) {
      if (last) return;
      throw new TreeFormatError(file, `line ${number} isn't a JSON object`, version());
    }
    const line = value as Line;
    const at = typeof line.timestamp === 'string' ? Date.parse(line.timestamp) : NaN;
    lines.push({ line, at: Number.isNaN(at) ? null : at });
  });
  return { file, lines, version: version(), mtime };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function blocks(line: Line): Block[] {
  const content = line.message?.content;
  return Array.isArray(content) ? content.filter(isObject) : [];
}

function countCalls(lines: Stamped[]): number {
  const ids = new Set<string>();
  for (const { line } of lines) {
    for (const block of blocks(line)) if (block.type === 'tool_use' && typeof block.id === 'string') ids.add(block.id);
  }
  return ids.size;
}

function openCall(lines: Stamped[]): NowCall | null {
  const answered = new Set<string>();
  for (const { line } of lines) {
    for (const block of blocks(line)) {
      if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') answered.add(block.tool_use_id);
    }
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const { line, at } = lines[i];
    const open = blocks(line)
      .filter((block) => block.type === 'tool_use' && typeof block.id === 'string' && !answered.has(block.id))
      .pop();
    if (open && at !== null) return { call: describeCall(open), since: at };
  }
  return null;
}

// A Bash call shows its command; any other shows its tool name and its first string input.
function describeCall(block: Block): string {
  const name = typeof block.name === 'string' ? block.name : '?';
  const input = isObject(block.input) ? block.input : {};
  if (name === 'Bash' && typeof input.command === 'string') return input.command;
  const first = Object.values(input).find((value): value is string => typeof value === 'string');
  return first === undefined ? name : `${name} ${first}`;
}

function lastModel(lines: Stamped[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const { line } = lines[i];
    const model = line.message?.model;
    if (line.type === 'assistant' && typeof model === 'string' && model !== '<synthetic>') return model;
  }
  return null;
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(isObject)
    .map((block) => (typeof block.text === 'string' ? block.text : ''))
    .join('');
}

// A foreground agent ends at its parent's tool_result. A background one's result only says it launched; it ends at
// the first task-notification naming its call, looked for in its parent's log and then the session's (a background
// agent started by another agent is announced to the session).
function findEnd(toolUseId: string, parentLines: Stamped[], sessionLines: Stamped[]): End | null {
  for (const { line, at } of parentLines) {
    for (const block of blocks(line)) {
      if (block.type !== 'tool_result' || block.tool_use_id !== toolUseId) continue;
      if (block.is_error === true) return { at, status: 'failed' };
      if (!resultText(block.content).startsWith('Async agent launched')) return { at, status: 'done' };
      return notification(toolUseId, parentLines) ?? notification(toolUseId, sessionLines);
    }
  }
  return null;
}

function notification(toolUseId: string, lines: Stamped[]): End | null {
  for (const { line, at } of lines) {
    for (const text of lineTexts(line)) {
      for (const [, body] of text.matchAll(NOTIFICATION)) {
        if (/<tool-use-id>([^<]*)<\/tool-use-id>/.exec(body)?.[1].trim() !== toolUseId) continue;
        const status = /<status>([^<]*)<\/status>/.exec(body)?.[1].trim();
        return { at, status: status === 'completed' ? 'done' : 'failed' };
      }
    }
  }
  return null;
}

// Notifications arrive as a queue-operation's content or as a user message's text.
function lineTexts(line: Line): string[] {
  const texts: string[] = [];
  if (typeof line.content === 'string') texts.push(line.content);
  const content = line.message?.content;
  if (typeof content === 'string') texts.push(content);
  for (const block of blocks(line)) if (typeof block.text === 'string') texts.push(block.text);
  return texts;
}
