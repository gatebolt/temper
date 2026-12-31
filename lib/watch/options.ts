import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendEvent } from '../events.ts';
import { githubHost, type GitHost } from '../githost/github.ts';
import { KaneoError } from '../kaneo.ts';
import { TREE_LIMIT_BYTES } from '../agent-tree.ts';
import { landCard } from '../land.ts';
import { mirrorDir, statePaths } from '../paths.ts';
import { quietMsFrom } from '../team/core/decisions/quiet-role.ts';
import { limitInUse } from '../team/core/memory-limit.ts';
import { KILL_GRACE_MS } from '../reap.ts';
import { upkeepPr } from '../upkeep.ts';
import { readVersion } from '../version.ts';
import { readWatchSettings } from './settings.ts';
import type { WatchSettings } from './settings.ts';
import { WatchRefused } from './refusals.ts';
import type { CycleOptions, KaneoUntil, Limits, Memo, Options } from './types.ts';
import { githubStampOf, readGithubTokens } from './github-tokens.ts';

type PullRequestSteps = { land: typeof landCard; upkeep: typeof upkeepPr };
export type PullRequestOptions = CycleOptions & PullRequestSteps;

export type WatchOptions = Partial<PullRequestSteps> & {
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
  platform?: string;
  npm?: string;
  fetch?: typeof globalThis.fetch;
  perMinute?: number;
};

const ROOT = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..', '..');
// How long a watcher that is told to stop may go on talking to Kaneo. Its unit gives it 90 seconds for all it does then.
const STOP_MS = 60_000;
const DEFAULT_LIMITS = {
  killGraceMs: KILL_GRACE_MS,
  backoffMs: 65_000,
  backoffMaxMs: 600_000,
  refusalWaitMs: 300_000,
  stopMs: STOP_MS,
  treeLimitBytes: TREE_LIMIT_BYTES,
};
const memos = new WeakMap<WatchOptions, Memo>();

function abortableSleep(signal?: AbortSignal) {
  return (ms: number) =>
    new Promise<void>((resolve) => {
      if (signal?.aborted) return resolve();
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      }
      signal?.addEventListener('abort', done, { once: true });
    });
}

// All that is asked of Kaneo, the waits between requests included, fails once `ms` have passed since the stop. It fails
// as Kaneo out of reach does: Kaneo has refused nothing.
function untilStopped(signal: AbortSignal | undefined, ms: number, fetch?: typeof globalThis.fetch): KaneoUntil {
  const late = new AbortController();
  const outOfTime = new KaneoError({ status: 0, code: 'NETWORK', message: 'the watcher is stopping' });
  const begin = () => {
    setTimeout(() => late.abort(outOfTime), ms).unref();
  };
  if (signal?.aborted) begin();
  else signal?.addEventListener('abort', begin, { once: true });
  return {
    fetch: (input, init) =>
      (fetch ?? globalThis.fetch)(input, {
        ...init,
        signal: AbortSignal.any([late.signal, ...(init?.signal ? [init.signal] : [])]),
      }),
    sleep: (wait) =>
      new Promise((resolve, reject) => {
        if (late.signal.aborted) return reject(late.signal.reason);
        const stop = () => {
          clearTimeout(timer);
          reject(late.signal.reason);
        };
        const timer = setTimeout(() => {
          late.signal.removeEventListener('abort', stop);
          resolve();
        }, wait);
        late.signal.addEventListener('abort', stop, { once: true });
      }),
  };
}

// A settings file that can't be read is not a hiccup to wait out: nothing is built from it. A card being built is
// finished first, with the settings as they were.
function settingsOrRefusal(home: string, m: Memo) {
  try {
    m.settings = readWatchSettings({ home });
    return m.settings;
  } catch (err) {
    if (m.build !== null && m.settings !== null) return m.settings;
    throw new WatchRefused((err as Error).message);
  }
}

// A limit the caller gives wins over watch.json, null included.
function limitsFrom(given: Partial<Limits> | undefined, settings: WatchSettings): Limits {
  const limits = { ...DEFAULT_LIMITS, ...given } as Limits;
  limits.quietMs ??= quietMsFrom(settings.stallMinutes);
  limits.contextTokens ??= limitInUse(settings.contextTokens);
  limits.cardCostLimitUsd = given?.cardCostLimitUsd !== undefined ? given.cardCostLimitUsd : settings.cardCostLimitUsd;
  limits.uploadLimitBytes ??= settings.uploadLimitBytes;
  return limits;
}

// Kaneo, keys, secrets and the event log all come from the memo: the watcher acts only as the bot, so a client given
// in opts is never used.
function bindToMemo(o: Options, m: Memo) {
  o.kaneo = { url: m.login?.url as string };
  o.keys = m.started ? m.keys : null;
  o.client = o.keys?.client() ?? null;
  o.secrets = () => {
    if (githubStampOf(o) !== m.githubStamp) readGithubTokens(o, m);
    return m.secrets;
  };
  o.fetch = m.kaneoUntil.fetch;
  o.post = (line: string) => appendEvent(line, { home: o.home, secrets: o.secrets() });
}

export function resolveOptions(opts: WatchOptions, m: Memo): Options & PullRequestSteps {
  const env = opts.env ?? process.env;
  const home = opts.home ?? os.homedir();
  const settings = settingsOrRefusal(home, m);
  const o = {
    pluginDir: ROOT,
    env,
    home,
    pollMs: () => 30_000 + Math.floor(Math.random() * 30_000),
    now: Date.now,
    sleep: abortableSleep(opts.signal),
    hostFor: (repo: string) => githubHost({ repo, env, mirror: mirrorDir(home, repo) }),
    land: landCard,
    upkeep: upkeepPr,
    ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)),
    limits: limitsFrom(opts.limits, settings),
  } as Options & PullRequestSteps;
  o.watch = settings.watch;
  o.paths = statePaths(home);
  bindToMemo(o, m);
  return o;
}

// `secrets` is shared by every cycle's options, so each key the manager makes is redacted from then on.
export function memoOf(opts: WatchOptions): Memo {
  if (!memos.has(opts)) {
    memos.set(opts, {
      waiting: new Map(),
      idle: false,
      noted: new Set(),
      lastBoard: undefined,
      safetyNet: null,
      safetyNetProblem: null,
      current: null,
      build: null,
      finishedCards: new Map(),
      stoppedCards: new Map(),
      prReplies: new Map(),
      seenComments: new Map(),
      conversationsRead: new Map(),
      commentTickets: new Map(),
      wholeCommentTickets: new Set(),
      lookedForPullRequest: new Map(),
      notLookedAt: new Set(),
      saidToGoOn: new Set(),
      claudeHold: null,
      toldToWait: new Map(),
      treeMistakes: new Map(),
      projectFailures: new Map(),
      unsettledRuns: new Map(),
      mainNotIn: new Map(),
      goneBlockers: new Set(),
      claudeMissingSince: null,
      blockedCursor: new Map(),
      putThereByUser: new Set(),
      takenOutByUser: new Set(),
      settings: null,
      ctxs: null,
      isListingOld: false,
      isEachBoardLookedAt: false,
      timeEntries: new Map(),
      version: opts.version === undefined ? readVersion(opts.pluginDir ?? ROOT) : opts.version,
      watcherPaused: null,
      secrets: [],
      login: null,
      keys: null,
      started: false,
      rights: new Map(),
      skipped: new Map(),
      githubStamp: null,
      kaneoUntil: untilStopped(opts.signal, opts.limits?.stopMs ?? STOP_MS, opts.fetch),
    });
  }
  return memos.get(opts) as Memo;
}
