import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Board, Card } from '../board.ts';
import type { GitHost } from '../githost/github.ts';
import type { Client } from '../kaneo.ts';
import type { SandboxLimits } from '../card-container.ts';
import type { KeyManager } from '../keys.ts';
import { readBotLogin } from '../keyfile.ts';
import { landCard } from '../land.ts';
import { statePaths } from '../paths.ts';
import type { PrRecord } from '../prs.ts';
import type { RightsResult } from '../rights.ts';
import type { SandboxType } from '../sandbox.ts';
import type { TeamSettings } from '../team/types.ts';
import { timeAndCostTable } from '../time-cost.ts';
import { upkeepPr } from '../upkeep.ts';
import type { WatchList } from '../watch-list.ts';
import { type Limits, type ModelTiers } from './settings.ts';

export type CurrentCard = { ticket: string; phase: string; startedAt: string };

// The team's Flow lead as the watcher drives it; lib/team/flow-lead.ts builds it.
export type FlowLead = {
  // 'ran' when a session runs, or anything was started, ended or decided this tick.
  tick(o: CycleOptions, m: Memo, ctxs: Ctx[], hold: { held: boolean }): Promise<'ran' | 'idle'>;
  running(): { sessionId: string } | null;
  stopAll(o: CycleOptions, m: Memo): Promise<void>;
};

export type WatchOptions = {
  hostFor?: (repo: string) => GitHost;
  pluginDir?: string;
  // The version of the code that runs, null when it couldn't be read; left out, it is read from pluginDir.
  version?: string | null;
  claude?: string;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  home?: string;
  limits?: Partial<Limits>;
  pollMs?: () => number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  land?: typeof landCard;
  upkeep?: typeof upkeepPr;
  platform?: string;
  npm?: string;
  fetch?: typeof globalThis.fetch;
  perMinute?: number;
  // Left out, watch.json says.
  sandbox?: SandboxType;
};

export type Options = {
  sandbox: SandboxType;
  sandboxLimits: SandboxLimits;
  watch: WatchList;
  // Null until the watcher has signed in as the bot.
  client: Client | null;
  keys: KeyManager | null;
  fetch: typeof globalThis.fetch;
  perMinute?: number;
  pluginDir: string;
  env: NodeJS.ProcessEnv;
  home: string;
  pollMs: () => number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  hostFor: (repo: string) => GitHost;
  land: typeof landCard;
  upkeep: typeof upkeepPr;
  signal?: AbortSignal;
  npm?: string;
  limits: Limits;
  modelTiers: ModelTiers;
  // The Flow lead's caps, the quiet limit taken from the stall setting.
  team: TeamSettings;
  paths: ReturnType<typeof statePaths>;
  kaneo: { url: string };
  // Every secret known by now, to be asked for anew at each use: the GitHub token can be rotated at any time.
  secrets: () => string[];
  post: (line: string) => void;
};
export type CycleOptions = Options & {
  claude: string; noteOnce: (line: string) => void; client: Client; keys: KeyManager;
};

export type Ctx = {
  projectId: string; workspaceId: string; name: string; board: Board; host: GitHost; clone: string; main: string;
  cards: Card[]; dirty?: boolean; refused?: boolean;
};
export type Skipped = { reason: string; passes: boolean };
export type Cloned = { host: GitHost; clone: string; main: string };
export type Opened = { problem: string; passes?: boolean; fix?: string } | (Cloned & { problem?: undefined });

export type Memo = {
  waiting: Map<string, string>; idle: boolean; untyped: Set<string>; noted: Set<string>;
  lastBoard: string | undefined; safetyNet: string | null; safetyNetProblem: string | null;
  current: CurrentCard | null; flow: FlowLead | null; ctxs: Ctx[] | null;
  lastPollAt: string | null; roleSession: RoleSessionStatus | null; droppedWrites: number;
  timeEntries: Parameters<typeof timeAndCostTable>[2];
  version: string | null; watcherPaused: StatusFile['watcherPaused'];
  secrets: string[]; login: ReturnType<typeof readBotLogin> | null; keys: KeyManager | null; started: boolean;
  rights: Map<string, { result: RightsResult; at: number }>; skipped: Map<string, StatusFile['skipped'][number]>;
  githubStamp: string | null; kaneoUntil: KaneoUntil;
};

export type RoleSessionStatus = {
  ticket: string; role: string; task: number | 'card'; round: number; tier: string; model: string; startedAt: string;
  lastActivityAt: string;
};

export type StatusFile = {
  updatedAt: string;
  // When the boards were last polled, and the role session being built, if any.
  lastPollAt: string | null;
  session: RoleSessionStatus | null;
  // Board writes refused for good and dropped, since the watcher started.
  droppedWrites: number;
  version: string | null;
  current: CurrentCard | null;
  queue: string[];
  prs: { ticket: string | null; url: string; phase: PrRecord['phase'] }[];
  blocked: string[];
  paused: string[];
  watcherPaused: { since: string; idle: true } | null;
  kaneoRequestsLastMinute: number;
  actingAs: { name: string; email: string } | null;
  // `passes`: the watcher asks Kaneo again by itself, so nobody has to do anything.
  // `fix` is null when there is none to give, and not there when the bot's rights are the reason.
  skipped: { name: string; reason: string; passes?: boolean; fix?: string | null }[];
};

export const firstLine = (err: unknown) => String((err as Failure | undefined)?.stderr || (err as Failure | undefined)?.message || err).trim().split('\n')[0];
type Failure = { stderr?: unknown; message?: unknown };

export function abortableSleep(signal?: AbortSignal) {
  return (ms: number) => new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); }
    signal?.addEventListener('abort', done, { once: true });
  });
}

type KaneoUntil = { fetch: typeof globalThis.fetch; sleep: (ms: number) => Promise<void> };

// All that is asked of Kaneo, the waits between requests included, fails once `ms` have passed since the stop.
export function untilStopped(signal: AbortSignal | undefined, ms: number, fetch?: typeof globalThis.fetch): KaneoUntil {
  const late = new AbortController();
  const begin = () => { setTimeout(() => late.abort(new Error('the watcher is stopping')), ms).unref(); };
  if (signal?.aborted) begin();
  else signal?.addEventListener('abort', begin, { once: true });
  return {
    fetch: (input, init) => (fetch ?? globalThis.fetch)(input, { ...init,
      signal: AbortSignal.any([late.signal, ...(init?.signal ? [init.signal] : [])]) }),
    sleep: (wait) => new Promise((resolve, reject) => {
      if (late.signal.aborted) return reject(late.signal.reason);
      const stop = () => { clearTimeout(timer); reject(late.signal.reason); };
      const timer = setTimeout(() => { late.signal.removeEventListener('abort', stop); resolve(); }, wait);
      late.signal.addEventListener('abort', stop, { once: true });
    }),
  };
}

export const oneLine = (text: string) => String(text).split('\n').map((l) => l.trim()).filter(Boolean).join(' ');

// A file a crash cut short is set aside as <file>.corrupt and said once; the watcher carries on from `fallback`.
export function readJson<T>(o: Options, file: string, fallback: T): T {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    renameSync(file, `${file}.corrupt`);
    o.post(`watch: note — ${path.relative(o.paths.state, file)} was unreadable (${(err as Error).message.split('\n')[0]}); `
      + `kept as ${path.basename(file)}.corrupt and started afresh`);
    return fallback;
  }
}
// Written whole or not at all: a crash mid-write leaves the old file.
export function writeJson(file: string, value: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, file);
}
