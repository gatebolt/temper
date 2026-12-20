import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readTree, TreeFormatError } from '../agent-tree.ts';
import { UsageError } from '../cli.ts';
import { statePaths } from '../paths.ts';
import { readSession } from '../session-log.ts';
import { findTranscript } from '../transcripts.ts';
import type { Vm } from './context.ts';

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
    // sessions.jsonl not yet written is not an error.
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

function lastChange(sessionFile: string) {
  let newest = regularStat(sessionFile)?.mtimeMs ?? 0;
  const dir = path.join(path.dirname(sessionFile), path.basename(sessionFile, '.jsonl'), 'subagents');
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    names = [];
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

// How a command that shows one build is told which: `temper tree` and `temper session` choose alike.
export type Ask =
  { kind: 'running' } | { kind: 'list' } | { kind: 'ticket'; ticket: string } | { kind: 'number'; n: number };

const TICKET = /^[A-Za-z][A-Za-z0-9]*-\d+$/;
const NUMBER = /^[1-9]\d*$/;

const usage = (command: string) =>
  `say which build: temper ${command}, temper ${command} <ticket>, temper ${command} --list or temper ${command} <number>`;

export function parseAsk(args: string[], command: string): Ask {
  if (args.length > 1) throw new UsageError(usage(command));
  const [arg] = args;
  if (arg === undefined) return { kind: 'running' };
  if (arg === '--list') return { kind: 'list' };
  if (TICKET.test(arg)) return { kind: 'ticket', ticket: arg };
  if (NUMBER.test(arg) && Number.isSafeInteger(Number(arg))) return { kind: 'number', n: Number(arg) };
  throw new UsageError(usage(command));
}

const two = (n: number) => String(n).padStart(2, '0');

// The time a build began, with its date when that wasn't today.
export function startedText(at: number, now: number) {
  const date = new Date(at);
  const time = `${two(date.getHours())}:${two(date.getMinutes())}`;
  if (date.toDateString() === new Date(now).toDateString()) return time;
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${time}`;
}

const row = (build: Build, n: number, now: number) =>
  `${n}  ${build.label}  ${startedText(build.startedAt, now)}  ${build.running ? 'running' : 'finished'}`;

// The builds of this place: the watcher's cards on the VM, the repo you're in on a Mac. A string is what went wrong.
export async function placeBuilds(vm: Vm, command: string): Promise<Build[] | string> {
  if (vm.platform !== 'darwin') return cardBuilds({ home: vm.home, env: vm.env });
  const repoTop = await mainCheckout(vm);
  if (!repoTop) return `temper ${command}: run it from inside a git repo: it shows the builds of the repo you're in`;
  return localBuilds({ home: vm.home, env: vm.env, repoTop, now: vm.now() });
}

// The main checkout, also from one of its worktrees: the folder that holds the common .git. A submodule's or a bare
// repo's common dir is no such .git, so there it is the checkout you're in. Null outside a repo.
async function mainCheckout(vm: Vm): Promise<string | null> {
  const git = async (args: string[]) => {
    const { status, stdout } = await vm.run('git', ['rev-parse', ...args], { cwd: vm.cwd });
    return status === 0 ? stdout.trim() || null : null;
  };
  const common = await git(['--path-format=absolute', '--git-common-dir']);
  if (!common) return null;
  return path.basename(common) === '.git' ? path.dirname(common) : git(['--show-toplevel']);
}

// The build asked for, or the exit code once it has printed a list or said why there is none.
export async function chooseBuild(vm: Vm, ask: Ask, all: Build[], command: string): Promise<Build | number> {
  const recent = recentBuilds(all);
  const now = vm.now();
  if (ask.kind === 'list') {
    if (!recent.length) vm.out('no builds yet');
    recent.forEach((build, i) => vm.out(row(build, i + 1, now)));
    return 0;
  }
  if (ask.kind === 'number') {
    const build = recent[ask.n - 1];
    if (build) return build;
    vm.err(`there is no build ${ask.n}: temper ${command} --list lists them`);
    return 1;
  }
  if (ask.kind === 'ticket') {
    const [build] = ticketBuilds(all, ask.ticket);
    if (build) return build;
    vm.err(`no build of ${ask.ticket} found`);
    return 1;
  }
  const running = all.filter((b) => b.running);
  if (!running.length) {
    vm.out(`no build is running. temper ${command} --list lists recent ones.`);
    return 0;
  }
  if (running.length === 1) return running[0];
  recent.forEach((build, i) => {
    if (build.running) vm.out(row(build, i + 1, now));
  });
  vm.out(`temper ${command} <number> opens one.`);
  return 0;
}

// A card's builds, newest first.
export function ticketBuilds(all: Build[], ticket: string): Build[] {
  const wanted = ticket.toUpperCase();
  return recentBuilds(all.filter((b) => b.ticket?.toUpperCase() === wanted));
}

// Whether the build shown still runs. Only that build is checked: the list is read once per command.
export function stillRunning(vm: Vm, build: Build) {
  if (build.ticket === null) return isLocalRunning({ sessionFile: build.sessionFile, now: vm.now() });
  const session = path.basename(build.sessionFile, '.jsonl');
  return isCardRunning({ home: vm.home, ticket: build.ticket, session });
}

// A read that may only have met a file Claude Code was rewriting: a meta caught empty or partial, an Agent line not yet
// flushed, or a file gone between lstat and open. A live view tries again, until READS_IN_A_ROW fail.
export const mayPass = (err: unknown) =>
  err instanceof TreeFormatError || (err instanceof Error && 'code' in err && err.code === 'ENOENT');
export const READS_IN_A_ROW = 3;
