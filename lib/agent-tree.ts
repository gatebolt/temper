import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync, type Stats } from 'node:fs';
import path from 'node:path';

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
  isFork: boolean; // meta.isFork: its log starts by replaying its parent's lines
  children: AgentNode[]; // ordered by startedAt
};
export type Tree = { root: AgentNode; agents: number; lastWrite: number; waiting: boolean };
export type SessionEvent =
  | { kind: 'say'; at: number | null; text: string }
  | { kind: 'think'; at: number | null; text: string }
  | { kind: 'call'; at: number | null; id: string; name: string; text: string } // text: describeCall's output
  | { kind: 'result'; at: number | null; id: string; text: string; isError: boolean };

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
  thinking?: unknown;
};
type Line = {
  type?: unknown;
  timestamp?: unknown;
  version?: unknown;
  content?: unknown;
  message?: { model?: unknown; content?: unknown };
};
type End = { at: number | null; status: 'done' | 'failed' };
type Result = { at: number | null; isError: boolean; launched: boolean };

// What the tree needs from one log's own lines, gathered in one pass so each lookup after it is a map read.
type Summary = {
  started: boolean; // false while a fork's replayed lines are still being skipped
  firstAt: number | null;
  lastAt: number | null;
  lastModel: string | null;
  callIds: Set<string>;
  answered: Set<string>;
  toolUses: { id: string; call: string; at: number }[];
  agentCalls: Map<string, number | null>; // Agent tool_use id → its line's time
  results: Map<string, Result>; // tool_use id → its first tool_result
  notes: Map<string, End>; // tool-use-id → its first task-notification
};
type Log = { summary: Summary; mtime: number };
type Meta = {
  toolUseId: string;
  description: string;
  parentAgentId: string | null;
  model: string | null;
  isFork: boolean;
  stoppedByUser: boolean;
  mtime: number;
};
type Agent = { id: string; meta: Meta; metaFile: string; log: Log };

const ROOT = 'session';
const NOTIFICATION = /<task-notification>([\s\S]*?)<\/task-notification>/g;

// A session whose log and agent files add up to more than this is not read whole: not for its tree, its readable
// record or temper session.
export const TREE_LIMIT_BYTES = 200 * 1024 * 1024;

// The bytes of a session's log and its agents' files. Regular files only, by lstat.
export function sessionBytes(sessionFile: string): number {
  const regular = (f: string) => {
    const st = lstatSync(f, { throwIfNoEntry: false });
    return st?.isFile() ? st.size : 0;
  };
  const dir = subagentsDir(sessionFile);
  let total = regular(sessionFile);
  if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    for (const name of readdirSync(dir)) total += regular(path.join(dir, name));
  }
  return total;
}

export function readTree(sessionFile: string): Tree {
  const session = readLog(sessionFile, null);
  const agents = readAgents(sessionFile);
  const owners = new Map<string, Summary>([[ROOT, session.summary]]);
  for (const agent of agents) owners.set(agent.id, agent.log.summary);

  // Every Agent call, by id, with the logs that hold it: a fork's replayed lines are left out, so a duplicate here
  // is never a fork copying its parent.
  const calls = new Map<string, { owner: string; at: number | null }[]>();
  for (const [owner, summary] of owners) {
    for (const [id, at] of summary.agentCalls) {
      const held = calls.get(id) ?? [];
      held.push({ owner, at });
      calls.set(id, held);
    }
  }

  const root = node(ROOT, path.basename(sessionFile, '.jsonl'), session.summary);
  root.startedAt = session.summary.firstAt;
  root.model = session.summary.lastModel;
  const nodes = new Map<string, AgentNode>([[ROOT, root]]);
  const parents = new Map<string, string>();
  for (const agent of agents) {
    const { meta } = agent;
    const held = calls.get(meta.toolUseId) ?? [];
    if (!held.length) {
      throw metaError(agent.metaFile, `names toolUseId ${meta.toolUseId}, which matches no Agent call`, sessionFile);
    }
    const call = meta.parentAgentId
      ? held.find((h) => h.owner === meta.parentAgentId)
      : (held.find((h) => h.owner === ROOT) ?? held[0]);
    if (!call) {
      throw metaError(
        agent.metaFile,
        `names parentAgentId ${meta.parentAgentId}, but its Agent call is in ${held.map((h) => h.owner).join(', ')}`,
        sessionFile,
      );
    }
    parents.set(agent.id, call.owner);
    const n = node(agent.id, meta.description, agent.log.summary);
    n.startedAt = call.at;
    n.model = meta.model;
    n.isFork = meta.isFork;
    const end = findEnd(meta.toolUseId, owners.get(call.owner)!, session.summary);
    n.endedAt = end?.at ?? null;
    n.status = end?.status ?? 'running';
    if (meta.stoppedByUser) {
      n.status = 'failed';
      n.endedAt ??= agent.log.summary.lastAt;
    }
    nodes.set(agent.id, n);
  }

  for (const [id, parent] of parents) nodes.get(parent)!.children.push(nodes.get(id)!);
  const reached = setDepths(root);
  const lost = agents.find((agent) => !reached.has(agent.id));
  if (lost) throw metaError(lost.metaFile, 'is an agent the session never reaches', sessionFile);
  for (const n of nodes.values()) n.children.sort((a, b) => (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity));

  const mtimes = [session.mtime, ...agents.flatMap((agent) => [agent.log.mtime, agent.meta.mtime])];
  return {
    root,
    agents: agents.length,
    lastWrite: Math.max(...mtimes),
    waiting: [...nodes.values()].some((n) => n.now !== null),
  };
}

function node(id: string, name: string, summary: Summary): AgentNode {
  return {
    id,
    name,
    depth: 0,
    startedAt: null,
    endedAt: null,
    status: null,
    model: null,
    calls: summary.callIds.size,
    now: openCall(summary),
    isFork: false,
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
  const dir = subagentsDir(sessionFile);
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
  const agents: Agent[] = [];
  for (const name of readdirSync(dir).sort()) {
    const match = /^agent-(.+)\.meta\.json$/.exec(name);
    if (!match) continue;
    const id = match[1];
    const metaFile = path.join(dir, name);
    const meta = readMeta(metaFile, sessionFile);
    const logFile = agentLogFile(sessionFile, id);
    // A fork's log starts by replaying its parent's lines, so it is read from its own start.
    const log = present(logFile)
      ? readLog(logFile, meta.isFork ? meta.toolUseId : null)
      : { summary: emptySummary(true), mtime: 0 };
    agents.push({ id, meta, metaFile, log });
  }
  return agents;
}

function subagentsDir(sessionFile: string): string {
  return path.join(path.dirname(sessionFile), path.basename(sessionFile, '.jsonl'), 'subagents');
}

// The log an agent's own lines are in: the session's own log for the root.
export function agentLogFile(sessionFile: string, agentId: string): string {
  return agentId === ROOT ? sessionFile : path.join(subagentsDir(sessionFile), `agent-${agentId}.jsonl`);
}

// One log's text, tool calls, results and thinking in file order. A fork's replayed lines and a last line still
// being written are left out, as readTree leaves them out.
export function readEvents(sessionFile: string, agentId: string): SessionEvent[] {
  const file = agentLogFile(sessionFile, agentId);
  let forkId: string | null = null;
  if (agentId !== ROOT) {
    const meta = readMeta(file.replace(/\.jsonl$/, '.meta.json'), sessionFile);
    if (meta.isFork) forkId = meta.toolUseId;
    if (!present(file)) return []; // an agent whose log isn't written yet
  }
  return [...readCached(eventCache, file, forkId, eventFold(forkId)).view.events];
}

type Events = { started: boolean; events: SessionEvent[] };

function eventFold(forkId: string | null): Fold<Events> {
  return {
    empty: () => ({ started: forkId === null, events: [] }),
    copy: (state) => ({ started: state.started, events: [...state.events] }),
    add: (state, line) => {
      const lineBlocks = blocks(line);
      if (!state.started) {
        state.started = endsReplay(lineBlocks, forkId);
        return;
      }
      const at = lineTime(line);
      for (const block of lineBlocks) {
        if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim() !== '') {
          state.events.push({ kind: 'think', at, text: block.thinking });
        } else if (block.type === 'text' && line.type === 'assistant' && typeof block.text === 'string') {
          state.events.push({ kind: 'say', at, text: block.text });
        } else if (block.type === 'tool_use' && typeof block.id === 'string') {
          const name = typeof block.name === 'string' ? block.name : '?';
          state.events.push({ kind: 'call', at, id: block.id, name, text: describeCall(block) });
        } else if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
          const text = resultText(block.content);
          state.events.push({ kind: 'result', at, id: block.tool_use_id, text, isError: block.is_error === true });
        }
      }
    },
  };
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

function regularStat(file: string): Stats {
  let stat: Stats | null;
  try {
    stat = lstatSync(file);
  } catch {
    stat = null;
  }
  if (!stat?.isFile()) throw new TreeFormatError(file, "isn't a regular file", null);
  return stat;
}

// A meta carries no version: its agent's log says which Claude Code wrote it, else the session's log does.
function metaError(metaFile: string, what: string, sessionFile: string): TreeFormatError {
  const log = metaFile.replace(/\.meta\.json$/, '.jsonl');
  return new TreeFormatError(metaFile, what, regularVersion(log) ?? regularVersion(sessionFile));
}

function regularVersion(file: string): string | null {
  return lstatSync(file, { throwIfNoEntry: false })?.isFile() ? fileVersion(file) : null;
}

function readMeta(file: string, sessionFile: string): Meta {
  const { mtimeMs } = regularStat(file);
  let meta: unknown;
  try {
    meta = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw metaError(file, "isn't JSON", sessionFile);
  }
  if (!isObject(meta)) throw metaError(file, "isn't a JSON object", sessionFile);
  for (const key of ['toolUseId', 'description'] as const) {
    if (typeof meta[key] !== 'string') throw metaError(file, `has no ${key}`, sessionFile);
  }
  return {
    toolUseId: meta.toolUseId as string,
    description: meta.description as string,
    parentAgentId: typeof meta.parentAgentId === 'string' ? meta.parentAgentId : null,
    model: typeof meta.model === 'string' ? meta.model : null,
    isFork: meta.isFork === true,
    stoppedByUser: meta.stoppedByUser === true,
    mtime: mtimeMs,
  };
}

// Logs only grow by appending, and the tree and the record are redrawn every 2 s, so what each log has given so far
// is kept with the bytes read. A longer file whose last read bytes are unchanged is read from there on; anything else
// is read again whole.
type Entry<T> = {
  ino: number;
  size: number;
  mtime: number;
  offset: number; // bytes read into `state`: whole lines only
  lines: number; // lines read into `state`, counted for error messages
  check: Buffer; // the last bytes before `offset`, to tell an append from a rewrite
  state: T;
  view: T; // `state` plus a whole last line that has no newline yet
};
// How one kind of reading gathers a log's lines into its state.
type Fold<T> = { empty: () => T; add: (state: T, line: Line) => void; copy: (state: T) => T };
const CHECK_BYTES = 4096;
const CACHE_LIMIT = 2000;
const cache = new Map<string, Entry<Summary>>();
const eventCache = new Map<string, Entry<Events>>();

export function clearTreeCache(): void {
  cache.clear();
  eventCache.clear();
}

function summaryFold(forkId: string | null): Fold<Summary> {
  return {
    empty: () => emptySummary(forkId === null),
    add: (summary, line) => addLine(summary, line, forkId),
    copy: copySummary,
  };
}

function readLog(file: string, forkId: string | null): Log {
  const { view, mtime } = readCached(cache, file, forkId, summaryFold(forkId));
  return { summary: view, mtime };
}

// A last line with no newline yet is still being written, so it is left out until it is whole.
function readCached<T>(
  store: Map<string, Entry<T>>,
  file: string,
  forkId: string | null,
  fold: Fold<T>,
): { view: T; mtime: number } {
  const stat = regularStat(file);
  const key = `${forkId ?? ''}\0${file}`;
  let entry = store.get(key);
  if (!entry || entry.ino !== stat.ino || entry.size !== stat.size || entry.mtime !== stat.mtimeMs) {
    const fd = openSync(file, 'r');
    try {
      let chunk: Buffer | null = null;
      if (entry && entry.ino === stat.ino && stat.size > entry.size) {
        const from = entry.offset - entry.check.length;
        const bytes = readRange(fd, from, stat.size);
        if (bytes.subarray(0, entry.check.length).equals(entry.check)) chunk = bytes.subarray(entry.check.length);
      }
      if (!chunk) {
        entry = freshEntry(fold);
        chunk = readRange(fd, 0, stat.size);
      }
      entry = extend(file, entry!, chunk, fold);
    } finally {
      closeSync(fd);
    }
    Object.assign(entry, { ino: stat.ino, size: stat.size, mtime: stat.mtimeMs });
  }
  store.delete(key);
  store.set(key, entry);
  if (store.size > CACHE_LIMIT) store.delete(store.keys().next().value!);
  return { view: entry.view, mtime: stat.mtimeMs };
}

function freshEntry<T>(fold: Fold<T>): Entry<T> {
  const state = fold.empty();
  return { ino: 0, size: 0, mtime: 0, offset: 0, lines: 0, check: Buffer.alloc(0), state, view: state };
}

function readRange(fd: number, start: number, end: number): Buffer {
  const buffer = Buffer.alloc(end - start);
  let done = 0;
  while (done < buffer.length) {
    const read = readSync(fd, buffer, done, buffer.length - done, start + done);
    if (read === 0) break;
    done += read;
  }
  return buffer.subarray(0, done);
}

// Reads `chunk`, the bytes after `entry.offset`, into a new entry. The old one is left as it was if a line is broken.
function extend<T>(file: string, entry: Entry<T>, chunk: Buffer, fold: Fold<T>): Entry<T> {
  const { lines: parsed, used, count, tail } = parseChunk(file, chunk, entry.lines);
  for (const line of parsed) fold.add(entry.state, line);
  const seen = Buffer.concat([entry.check, chunk.subarray(0, used)]);
  const next: Entry<T> = {
    ...entry,
    offset: entry.offset + used,
    lines: entry.lines + count,
    check: Buffer.from(seen.subarray(Math.max(0, seen.length - CHECK_BYTES))),
    view: entry.state,
  };
  // A last line with no newline yet is read only if it is whole; the next read takes it again from `offset`.
  if (tail) {
    next.view = fold.copy(entry.state);
    fold.add(next.view, tail);
  }
  return next;
}

// The whole lines in `chunk`, which starts after line `before` of `file`; a broken one throws. `used` and `count` are
// the bytes and lines they take. `tail` is a last line with no newline yet, when it is already whole JSON.
function parseChunk(
  file: string,
  chunk: Buffer,
  before: number,
): { lines: Line[]; used: number; count: number; tail: Line | null } {
  const end = chunk.lastIndexOf(0x0a) + 1;
  const segments = chunk.toString('utf8', 0, end).split('\n');
  segments.pop();
  const lines: Line[] = [];
  let used = 0;
  let count = 0;
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (segment.trim() !== '') {
      const value = parseLine(segment);
      if (value === 'bad' || value === 'not object') {
        const what = value === 'bad' ? "isn't JSON" : "isn't a JSON object";
        throw new TreeFormatError(file, `line ${before + i + 1} ${what}`, fileVersion(file));
      }
      lines.push(value);
    }
    used += Buffer.byteLength(segment) + 1;
    count++;
  }
  const rest = chunk.toString('utf8', end);
  const value = rest.trim() === '' ? 'bad' : parseLine(rest);
  const tail = value === 'bad' || value === 'not object' ? null : value;
  return { lines, used, count, tail };
}

function parseLine(text: string): Line | 'bad' | 'not object' {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return 'bad';
  }
  return isObject(value) ? (value as Line) : 'not object';
}

// The `version` of the last line in the file that has one: read again whole, only when there is an error to report.
function fileVersion(file: string): string | null {
  const lines = readFileSync(file, 'utf8').split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const value = parseLine(lines[i]);
    if (value !== 'bad' && value !== 'not object' && typeof value.version === 'string') return value.version;
  }
  return null;
}

function emptySummary(started: boolean): Summary {
  return {
    started,
    firstAt: null,
    lastAt: null,
    lastModel: null,
    callIds: new Set(),
    answered: new Set(),
    toolUses: [],
    agentCalls: new Map(),
    results: new Map(),
    notes: new Map(),
  };
}

function copySummary(summary: Summary): Summary {
  return {
    ...summary,
    callIds: new Set(summary.callIds),
    answered: new Set(summary.answered),
    toolUses: [...summary.toolUses],
    agentCalls: new Map(summary.agentCalls),
    results: new Map(summary.results),
    notes: new Map(summary.notes),
  };
}

function addLine(summary: Summary, line: Line, forkId: string | null): void {
  const lineBlocks = blocks(line);
  if (!summary.started) {
    summary.started = endsReplay(lineBlocks, forkId);
    return;
  }
  const at = lineTime(line);
  if (at !== null) {
    summary.firstAt ??= at;
    summary.lastAt = at;
  }
  const model = line.message?.model;
  if (line.type === 'assistant' && typeof model === 'string' && model !== '<synthetic>') summary.lastModel = model;
  for (const block of lineBlocks) {
    if (block.type === 'tool_use' && typeof block.id === 'string') {
      summary.callIds.add(block.id);
      if (block.name === 'Agent' && !summary.agentCalls.has(block.id)) summary.agentCalls.set(block.id, at);
      if (at !== null) summary.toolUses.push({ id: block.id, call: describeCall(block), at });
    } else if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
      summary.answered.add(block.tool_use_id);
      if (!summary.results.has(block.tool_use_id)) {
        const launched = resultText(block.content).startsWith('Async agent launched');
        summary.results.set(block.tool_use_id, { at, isError: block.is_error === true, launched });
      }
    }
  }
  for (const text of lineTexts(line)) {
    if (!text.includes('<task-notification>')) continue;
    for (const [, body] of text.matchAll(NOTIFICATION)) {
      const id = /<tool-use-id>([^<]*)<\/tool-use-id>/.exec(body)?.[1].trim();
      if (id === undefined || summary.notes.has(id)) continue;
      const status = /<status>([^<]*)<\/status>/.exec(body)?.[1].trim();
      summary.notes.set(id, { at, status: status === 'completed' ? 'done' : 'failed' });
    }
  }
}

// A fork's own work begins after the line holding the tool_result of the Agent call that started it, which carries
// the fork's directive. Every line before it is replayed from its parent.
function endsReplay(lineBlocks: Block[], forkId: string | null): boolean {
  return lineBlocks.some((block) => block.type === 'tool_result' && block.tool_use_id === forkId);
}

function lineTime(line: Line): number | null {
  const stamp = typeof line.timestamp === 'string' ? Date.parse(line.timestamp) : NaN;
  return Number.isNaN(stamp) ? null : stamp;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function blocks(line: Line): Block[] {
  const content = line.message?.content;
  return Array.isArray(content) ? content.filter(isObject) : [];
}

function openCall(summary: Summary): NowCall | null {
  for (let i = summary.toolUses.length - 1; i >= 0; i--) {
    const { id, call, at } = summary.toolUses[i];
    if (!summary.answered.has(id)) return { call, since: at };
  }
  return null;
}

function describeCall(block: Block): string {
  const name = typeof block.name === 'string' ? block.name : '?';
  const input = isObject(block.input) ? block.input : {};
  if (name === 'Bash' && typeof input.command === 'string') return input.command;
  const first = Object.values(input).find((value): value is string => typeof value === 'string');
  return first === undefined ? name : `${name} ${first}`;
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
function findEnd(toolUseId: string, parent: Summary, session: Summary): End | null {
  const result = parent.results.get(toolUseId);
  if (!result) return null;
  if (result.isError) return { at: result.at, status: 'failed' };
  if (!result.launched) return { at: result.at, status: 'done' };
  return parent.notes.get(toolUseId) ?? session.notes.get(toolUseId) ?? null;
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

const CALL_WIDTH = 60;

function minutesBetween(from: number | null, to: number): string {
  return from === null ? '?' : String(Math.round((to - from) / 60000));
}

function nowLine(now: NowCall, at: number, pad: string): string | null {
  if (now.call.startsWith('Agent ')) return null; // the running child agent already shows below
  let call = now.call.split('\n')[0] ?? '';
  if (call.length > CALL_WIDTH) call = `${call.slice(0, CALL_WIDTH - 1)}…`;
  return `${pad}   now: ${call} (${minutesBetween(now.since, at)} min)`;
}

// An agent's line in the tree: indent, mark, name, minutes, model and calls. A running agent in a finished build failed.
export function agentLine(node: AgentNode, opts: { now: number; finished?: boolean }): string {
  const pad = '  '.repeat(Math.max(0, node.depth - 1));
  const status = node.status === 'running' && opts.finished ? 'failed' : node.status;
  const mark = status === 'done' ? '✓' : status === 'running' ? '⏳' : status === 'failed' ? '✗' : '?';
  const model = node.model === null ? '?' : node.model.replace(/^claude-/, '');
  const mins = minutesBetween(node.startedAt, node.endedAt ?? opts.now);
  return `${pad}${mark} ${node.name} · ${mins} min · ${model} · ${node.calls} calls`;
}

// The root has no line of its own: only the header and its `now:` line.
export function drawTree(
  tree: Tree,
  opts: { now: number; header?: string; finished?: boolean; maxLines?: number },
): string[] {
  const lines: { text: string; agent: boolean }[] = [];
  const end = opts.finished ? tree.lastWrite : opts.now; // a finished build stopped at its last write
  const rootNow = tree.root.now && nowLine(tree.root.now, end, '');
  if (rootNow) lines.push({ text: rootNow, agent: false });
  const walk = (n: AgentNode): void => {
    lines.push({ text: agentLine(n, { now: end, finished: opts.finished }), agent: true });
    const now = n.now && nowLine(n.now, end, '  '.repeat(n.depth - 1));
    if (now) lines.push({ text: now, agent: false });
    n.children.forEach(walk);
  };
  tree.root.children.forEach(walk);

  let shown = lines;
  const max = opts.maxLines;
  if (max !== undefined && lines.length > max) {
    shown = lines.slice(0, max - 1);
    const hidden = lines.slice(max - 1).filter((l) => l.agent).length;
    shown.push({ text: `… ${hidden} more agents`, agent: false });
  }
  const out = shown.map((l) => l.text);
  return opts.header === undefined ? out : [opts.header, ...out];
}
