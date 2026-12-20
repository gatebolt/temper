import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readTree, TreeFormatError } from '../agent-tree.ts';
import { statePaths } from '../paths.ts';
import { readSession } from '../session-log.ts';
import { findTranscript } from '../transcripts.ts';

export type Build = {
  label: string; // the ticket on the VM; the branch on the Mac
  ticket: string | null;
  sessionFile: string;
  startedAt: number; // the session file's first line timestamp, else its birthtime
  running: boolean;
};

const RECENT_WRITE = 15 * 60_000;
const OPEN_CALL_WINDOW = 24 * 60 * 60_000;
const LIST_LIMIT = 20;

export const encodeFolder = (dir: string) => dir.replace(/[^A-Za-z0-9]/g, '-');

const configDir = (home: string, env: NodeJS.ProcessEnv) => env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');

// Claude Code's files are read only, and only regular files: a link or FIFO is skipped.
function regularStat(file: string) {
  try {
    const stat = lstatSync(file);
    return stat.isFile() ? stat : null;
  } catch {
    return null;
  }
}

function readLines(file: string): Record<string, unknown>[] {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const lines: Record<string, unknown>[] = [];
  for (const line of text.split('\n')) {
    try {
      const value = JSON.parse(line);
      if (value && typeof value === 'object' && !Array.isArray(value)) lines.push(value);
    } catch {
      // A half-written last line, or a line that isn't JSON.
    }
  }
  return lines;
}

function startedAt(file: string, lines: Record<string, unknown>[]) {
  const first = lines[0]?.timestamp;
  const parsed = typeof first === 'string' ? Date.parse(first) : NaN;
  return Number.isNaN(parsed) ? (regularStat(file)?.birthtimeMs ?? 0) : parsed;
}

function ticketFiles(dir: string) {
  try {
    return readdirSync(dir).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

type CardState = { current: unknown; finished: Set<string> };

function readCardState(state: ReturnType<typeof statePaths>): CardState {
  const status = readJson(state.status) as { current?: { ticket?: unknown } | null } | null;
  const finished = new Set<string>();
  try {
    for (const line of readFileSync(state.sessions, 'utf8').split('\n')) {
      const record = readSession(line);
      if (record?.session) finished.add(record.session);
    }
  } catch {
    // No sessions.jsonl yet.
  }
  return { current: status?.current?.ticket, finished };
}

const cardRunning = ({ current, finished }: CardState, ticket: string, ids: string[], id: string) =>
  current === ticket && ids[ids.length - 1] === id && !finished.has(id);

function cardSessionIds(cards: string, ticket: string) {
  const card = readJson(path.join(cards, `${ticket}.json`)) as { sessions?: unknown } | null;
  if (!card || !Array.isArray(card.sessions)) return null;
  return card.sessions.filter((id): id is string => typeof id === 'string');
}

// One card session's running state, from the watcher's files alone: for a redraw that re-checks only the build it shows.
export function isCardRunning({ home, ticket, session }: { home: string; ticket: string; session: string }): boolean {
  const state = statePaths(home);
  const ids = cardSessionIds(state.cards, ticket);
  return ids !== null && cardRunning(readCardState(state), ticket, ids, session);
}

export function cardBuilds({ home, env }: { home: string; env: NodeJS.ProcessEnv }): Build[] {
  const state = statePaths(home);
  const watcher = readCardState(state);

  const builds: Build[] = [];
  for (const name of ticketFiles(state.cards)) {
    const ticket = name.slice(0, -'.json'.length);
    const ids = cardSessionIds(state.cards, ticket);
    if (!ids) continue;
    for (const id of ids) {
      const found = findTranscript(home, id, env);
      const sessionFile =
        found && regularStat(found) ? found : path.join(state.state, 'transcripts', ticket, `${id}.jsonl`);
      if (!regularStat(sessionFile)) continue;
      builds.push({
        label: ticket,
        ticket,
        sessionFile,
        startedAt: startedAt(sessionFile, readLines(sessionFile)),
        running: cardRunning(watcher, ticket, ids, id),
      });
    }
  }
  return builds;
}

// The newest mtime among the session log and every regular file in <session>/subagents/.
function lastChange(sessionFile: string) {
  let newest = regularStat(sessionFile)?.mtimeMs ?? 0;
  const dir = path.join(path.dirname(sessionFile), path.basename(sessionFile, '.jsonl'), 'subagents');
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    // No subagents.
  }
  for (const name of names) newest = Math.max(newest, regularStat(path.join(dir, name))?.mtimeMs ?? 0);
  return newest;
}

// One local session's running state: its files' mtimes, then an open tool call. Reads no other session.
export function isLocalRunning({ sessionFile, now }: { sessionFile: string; now: number }): boolean {
  const age = now - lastChange(sessionFile);
  if (age <= RECENT_WRITE) return true;
  if (age > OPEN_CALL_WINDOW) return false;
  try {
    return readTree(sessionFile).waiting;
  } catch (err) {
    if (err instanceof TreeFormatError) return false;
    throw err;
  }
}

export function localBuilds({
  home,
  env,
  repoTop,
  now,
}: {
  home: string;
  env: NodeJS.ProcessEnv;
  repoTop: string;
  now: number;
}): Build[] {
  const projects = path.join(configDir(home, env), 'projects');
  const own = encodeFolder(repoTop);
  const worktrees = `${own}--claude-worktrees-`;
  let folders: string[] = [];
  try {
    folders = readdirSync(projects).filter((name) => name === own || name.startsWith(worktrees));
  } catch {
    return [];
  }
  const builds: Build[] = [];
  for (const folder of folders) {
    const dir = path.join(projects, folder);
    let names: string[] = [];
    try {
      names = readdirSync(dir).filter((name) => name.endsWith('.jsonl'));
    } catch {
      continue;
    }
    for (const name of names) {
      const sessionFile = path.join(dir, name);
      if (!regularStat(sessionFile)) continue;
      const lines = readLines(sessionFile);
      const branch = lines
        .map((line) => line.gitBranch)
        .filter((b): b is string => typeof b === 'string' && b !== '')
        .pop();
      builds.push({
        label: branch ?? '?',
        ticket: null,
        sessionFile,
        startedAt: startedAt(sessionFile, lines),
        running: isLocalRunning({ sessionFile, now }),
      });
    }
  }
  return builds;
}

// The numbered list: the 20 most recent builds, then any running build older than those, all newest first.
export function recentBuilds(builds: Build[]): Build[] {
  const sorted = [...builds].sort((a, b) => b.startedAt - a.startedAt);
  return [...sorted.slice(0, LIST_LIMIT), ...sorted.slice(LIST_LIMIT).filter((b) => b.running)];
}
