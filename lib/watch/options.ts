import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendEvent } from '../events.ts';
import { githubHost } from '../githost/github.ts';
import { TREE_LIMIT_BYTES } from '../agent-tree.ts';
import { landCard } from '../land.ts';
import { mirrorDir, statePaths } from '../paths.ts';
import { KILL_GRACE_MS } from '../reap.ts';
import { upkeepPr } from '../upkeep.ts';
import { readVersion } from '../version.ts';
import { readWatchSettings } from './settings.ts';
import type { WatchSettings } from './settings.ts';
import { WatchRefused } from './refusals.ts';
import type { KaneoUntil, Limits, Memo, Options, WatchOptions } from './types.ts';
import { githubStampOf, readGithubTokens } from './github-tokens.ts';

const ROOT = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..', '..');
// How long a watcher that is told to stop may go on talking to Kaneo. Its unit gives it 90 seconds for all it does then.
const STOP_MS = 60_000;
const DEFAULT_LIMITS = {
  fixRounds: 3,
  killGraceMs: KILL_GRACE_MS,
  endGraceMs: 60_000,
  backoffMs: 65_000,
  backoffMaxMs: 600_000,
  refusalWaitMs: 300_000,
  stopMs: STOP_MS,
  treeLimitBytes: TREE_LIMIT_BYTES,
  quietMs: 5 * 60_000,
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

// All that is asked of Kaneo, the waits between requests included, fails once `ms` have passed since the stop.
function untilStopped(signal: AbortSignal | undefined, ms: number, fetch?: typeof globalThis.fetch): KaneoUntil {
  const late = new AbortController();
  const begin = () => {
    setTimeout(() => late.abort(new Error('the watcher is stopping')), ms).unref();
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

/** How often supervise looks: every 30 s, or sooner when a stall time is set. */
export function supervisionTick(stallMs: number | null): number {
  return stallMs === null ? 30_000 : Math.min(30_000, stallMs / 4);
}

// A settings file that can't be read is not a hiccup to wait out: nothing is built from it.
function settingsOrRefusal(home: string) {
  try {
    return readWatchSettings({ home });
  } catch (err) {
    throw new WatchRefused((err as Error).message);
  }
}

// A limit the caller gives wins over watch.json, null included.
function limitsFrom(given: Partial<Limits> | undefined, settings: WatchSettings): Limits {
  const limits = { ...DEFAULT_LIMITS, ...given } as Limits;
  const settingsStallMs = settings.stallMinutes === null ? null : settings.stallMinutes * 60_000;
  limits.stallMs = given?.stallMs !== undefined ? given.stallMs : settingsStallMs;
  limits.cardCostLimitUsd = given?.cardCostLimitUsd !== undefined ? given.cardCostLimitUsd : settings.cardCostLimitUsd;
  limits.tickMs ??= supervisionTick(limits.stallMs);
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

export function resolveOptions(opts: WatchOptions, m: Memo): Options {
  const env = opts.env ?? process.env;
  const home = opts.home ?? os.homedir();
  const settings = settingsOrRefusal(home);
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
  } as Options;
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
      untyped: new Set(),
      noted: new Set(),
      lastBoard: undefined,
      safetyNet: null,
      safetyNetProblem: null,
      current: null,
      session: null,
      ctxs: null,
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
