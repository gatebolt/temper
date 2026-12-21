// The watcher's entry: one cycle after another, across every linked board, each handing cards to the Flow lead.
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendEvent } from './events.ts';
import { githubHost } from './githost/github.ts';
import { KaneoError } from './kaneo.ts';
import { landCard } from './land.ts';
import { releaseLock, takeLock } from './loop-lock.ts';
import { mirrorDir, statePaths } from './paths.ts';
import { upkeepPr } from './upkeep.ts';
import { readVersion, versionText } from './version.ts';
import { type Limits, STOP_MS, DEFAULT_LIMITS, readWatchSettings } from './watch/settings.ts';
import {
  type WatchOptions, type Options, type CycleOptions, type Memo, abortableSleep, untilStopped,
} from './watch/options.ts';
import {
  WatchRefused, ClaudeMissing, VersionChanged, pausedNow, backOff, UNSANDBOXED_WARNING, CONTAINERS_REFUSED,
  containersOn, claudeFor, MacosRefused, sandboxRefusal, refuse, stopFor, sessionGone,
} from './watch/refusals.ts';
import { githubStampOf, readGithubTokens, startKeys, stopKeys, renewWatcherKey } from './watch/keys.ts';
import { isForbidden } from './watch/card-state.ts';
import { INVITE_CHECK_MS } from './watch/boards.ts';
import { safetyNetReady, reapLeftovers, deleteLeftovers } from './team/role-session.ts';
import { cycle } from './watch/cycle.ts';

const ROOT = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..');

const memos = new WeakMap<WatchOptions, Memo>();

function settingsOrRefuse(home: string) {
  try {
    return readWatchSettings({ home });
  } catch (err) {
    // A settings file that can't be read is not a hiccup to wait out: nothing is built from it.
    throw new WatchRefused((err as Error).message);
  }
}

// What the caller gave wins over the settings file, which wins over the defaults.
function limitsFor(opts: WatchOptions, settings: ReturnType<typeof readWatchSettings>): Limits {
  const limits = { ...DEFAULT_LIMITS, ...opts.limits } as Limits;
  limits.stallMs = opts.limits?.stallMs !== undefined ? opts.limits.stallMs
    : settings.stallMinutes === null ? null : settings.stallMinutes * 60_000;
  limits.cardCostLimitUsd = opts.limits?.cardCostLimitUsd !== undefined ? opts.limits.cardCostLimitUsd : settings.cardCostLimitUsd;
  limits.uploadLimitBytes ??= settings.uploadLimitBytes;
  return limits;
}

function resolveOptions(opts: WatchOptions, m: Memo): Options {
  const env = opts.env ?? process.env;
  const home = opts.home ?? os.homedir();
  const settings = settingsOrRefuse(home);
  const limits = limitsFor(opts, settings);
  const o = {
    pluginDir: ROOT, env, home,
    pollMs: () => 30_000 + Math.floor(Math.random() * 30_000),
    now: Date.now, sleep: abortableSleep(opts.signal),
    hostFor: (repo: string) => githubHost({ repo, env, mirror: mirrorDir(home, repo) }),
    land: landCard, upkeep: upkeepPr,
    ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)),
    limits,
  } as Options;
  o.sandbox = opts.sandbox ?? settings.sandbox;
  o.sandboxLimits = settings.sandboxLimits;
  o.watch = settings.watch;
  o.modelTiers = settings.modelTiers;
  o.paths = statePaths(home);
  // The watcher acts only as the bot: a client given in opts is never used.
  o.kaneo = { url: m.login?.url as string };
  o.keys = m.started ? m.keys : null;
  o.client = o.keys?.client() ?? null;
  o.secrets = () => {
    if (githubStampOf(o) !== m.githubStamp) readGithubTokens(o, m);
    return m.secrets;
  };
  o.fetch = m.kaneoUntil.fetch;
  o.post = (line: string) => appendEvent(line, { home, secrets: o.secrets() });
  return o;
}

// `secrets` is shared by every cycle's options, so each key the manager makes is redacted from then on.
function memoOf(opts: WatchOptions): Memo {
  if (!memos.has(opts)) {
    memos.set(opts, {
      waiting: new Map(), idle: false, untyped: new Set(), noted: new Set(), lastBoard: undefined,
      safetyNet: null, safetyNetProblem: null, current: null, flow: null, ctxs: null, timeEntries: new Map(),
      lastPollAt: null, roleSession: null, droppedWrites: 0,
      version: opts.version === undefined ? readVersion(opts.pluginDir ?? ROOT) : opts.version, watcherPaused: null,
      secrets: [], login: null, keys: null, started: false, rights: new Map(), skipped: new Map(),
      githubStamp: null,
      kaneoUntil: untilStopped(opts.signal, opts.limits?.stopMs ?? STOP_MS, opts.fetch),
    });
  }
  return memos.get(opts) as Memo;
}

export async function runCycle(opts: WatchOptions) {
  const m = memoOf(opts);
  const o = resolveOptions(opts, m) as CycleOptions;
  const claude = claudeFor(o, opts.claude);
  if (claude) o.claude = claude;
  await startKeys(o, m);
  // A role changed since a check passed shows no 403 until the bot tries what it lost or gained: each new key asks
  // again.
  if (await o.keys.maybeSwapWatcherKey()) {
    for (const [workspaceId, known] of m.rights) if (known.result.ok) m.rights.delete(workspaceId);
  }
  await o.keys.maybeAcceptInvites(INVITE_CHECK_MS);
  const status = await cycle(o, m);
  if (status !== 'idle') m.idle = false;
  return status;
}

// Refusals that stop the watcher before its first cycle: the sandbox, then the containers. True when it may go on.
async function startedClean(o: Options, m: Memo): Promise<boolean> {
  const why = await sandboxRefusal(o);
  if (why) {
    await refuse(o, m, new WatchRefused(why));
    return false;
  }
  // Role sessions run on the VM only, until the sandbox is built (TEMPER-1).
  if (containersOn(o)) {
    await refuse(o, m, new WatchRefused(CONTAINERS_REFUSED));
    return false;
  }
  return true;
}

async function startUp(o: Options, m: Memo): Promise<boolean> {
  o.post(`watch: started — temper ${versionText(m.version)}`);
  if (!(await startedClean(o, m))) return false;
  o.post(UNSANDBOXED_WARNING);
  await reapLeftovers(o);
  await deleteLeftovers(o);
  // Before Kaneo is asked anything: it may be refusing the sign-in, and a command may be waiting on the pause.
  pausedNow(o, m);
  // Any other failure here is tried again by the first cycle.
  await startKeys(o, m).catch((err) => (err instanceof WatchRefused ? refuse(o, m, err) : null));
  if (!o.signal?.aborted) safetyNetReady(o, m);
  return true;
}

function failureText(err: unknown): string {
  const reason = (err as Error).message.split('\n')[0];
  if (isForbidden(err)) return `Kaneo refused a request (${reason})`;
  return err instanceof KaneoError ? `Kaneo unreachable (${reason})` : `cycle failed (${reason})`;
}

type LoopState = { backoff: number; renewed: boolean };

// A 401 means the watcher's key was rejected: make a new one once, and stop if that is rejected too.
async function renewAfter401(o: Options, m: Memo, st: LoopState) {
  if (st.renewed) stopFor(o, m, new Error("Kaneo rejected the watcher's key, and the new one made for it too"));
  st.renewed = true;
  await renewWatcherKey(o, m);
}

// What a failed cycle does next: false stops the watcher, true goes round again.
async function afterFailure(o: Options, m: Memo, err: unknown, st: LoopState): Promise<boolean> {
  if (o.signal?.aborted) return false;
  if (err instanceof VersionChanged) throw err;
  if (err instanceof WatchRefused) { await refuse(o, m, err); return false; }
  if ((err as KaneoError).status === 401) {
    await renewAfter401(o, m, st);
    return true;
  }
  if (err instanceof ClaudeMissing) stopFor(o, m, err);
  // Built on every failure, as before: a rejection that isn't an Error throws here and stops the watcher.
  const what = failureText(err);
  if (!st.backoff) o.post(`watch: waiting — ${what}`);
  st.backoff = st.backoff ? Math.min(st.backoff * 2, o.limits.backoffMaxMs) : o.limits.backoffMs;
  await backOff(o, m, st.backoff);
  return true;
}

async function watchLoop(o: Options, m: Memo, opts: WatchOptions) {
  const st: LoopState = { backoff: 0, renewed: false };
  while (!o.signal?.aborted) {
    let status;
    try {
      status = await runCycle(opts);
      if (st.backoff) o.post('watch: resumed');
      st.backoff = 0;
      st.renewed = false;
    } catch (err) {
      if (await afterFailure(o, m, err, st)) continue;
      return;
    }
    // Never straight on: with a session running or work done, the next look comes after a tick; idle, a poll.
    await o.sleep(status === 'ran' ? o.limits.tickMs : o.pollMs());
  }
}

async function shutDown(o: Options, m: Memo) {
  // The sessions still running are stopped, and their ends kept, before their keys go.
  await m.flow?.stopAll(o as CycleOptions, m).catch((err) =>
    o.post(`watch: note — stopping the role sessions failed: ${(err as Error).message.split('\n')[0]}`));
  // With no session left, a pause written meanwhile is acknowledged before the watcher goes.
  if (sessionGone(m)) pausedNow(o, m);
  await stopKeys(o, m);
  releaseLock(o.paths.pid);
}

// Retries for ever with backoff so an outage can't end an overnight run; only an unusable bot login, a watcher key
// Kaneo keeps rejecting, a missing claude or a new version on disk stops it.
export async function runWatcher(given: WatchOptions) {
  if ((given.platform ?? process.platform) === 'darwin') throw new MacosRefused();
  const opts = { ...given };
  const m = memoOf(opts);
  const o = resolveOptions(opts, m);
  opts.claude = claudeFor(o, given.claude);
  const holder = takeLock(o.paths.pid);
  if (holder) throw new Error(`a watcher is already running (pid ${holder})`);
  try {
    if (await startUp(o, m)) await watchLoop(o, m, opts);
  } finally {
    await shutDown(o, m);
  }
}
