// One card session at a time, across every linked board.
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
import { COLUMN } from './workflow.ts';
import { type Limits, STOP_MS, DEFAULT_LIMITS, readWatchSettings } from './watch/settings.ts';
import {
  type WatchOptions, type Options, type CycleOptions, type Ctx, type Memo, abortableSleep, untilStopped,
} from './watch/options.ts';
import { writeStatus } from './watch/status.ts';
import {
  WatchRefused, ClaudeMissing, VersionChanged, sessionGone, stopIfUpdated, pausedNow, backOff, UNSANDBOXED_WARNING,
  SANDBOX_UNFINISHED_WARNING, containersOn, claudeFor, MacosRefused, sandboxRefusal, refuse, stopFor,
} from './watch/refusals.ts';
import { githubStampOf, readGithubTokens, startKeys, stopKeys, renewWatcherKey } from './watch/keys.ts';
import { handBackLeftovers, resetAnswered, isForbidden } from './watch/card-state.ts';
import {
  noteUntyped, INVITE_CHECK_MS, onBoard, openBoards, refresh, resumeInitiatives, projectBlocks,
} from './watch/boards.ts';
import { upkeepAll, landAll, projectPrs } from './watch/landing.ts';
import { followUps, rollUps } from './watch/follow-ups.ts';
import { safetyNetReady, reapLeftovers, deleteContainers, deleteLeftovers } from './watch/card-spawn.ts';
import { supervisionTick, buildOne } from './watch/card-run.ts';
export { readWatchSettings } from './watch/settings.ts';
export { UNSANDBOXED_WARNING, SANDBOX_NOT_BUILT, SANDBOX_UNFINISHED_WARNING } from './watch/refusals.ts';
export { FIX_LINE, supervisionTick } from './watch/card-run.ts';

const ROOT = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..');

const memos = new WeakMap<WatchOptions, Memo>();

function resolveOptions(opts: WatchOptions, m: Memo): Options {
  const env = opts.env ?? process.env;
  const home = opts.home ?? os.homedir();
  const limits = { ...DEFAULT_LIMITS, ...opts.limits } as Limits;
  let settings;
  try {
    settings = readWatchSettings({ home });
  } catch (err) {
    // A settings file that can't be read is not a hiccup to wait out: nothing is built from it.
    throw new WatchRefused((err as Error).message);
  }
  limits.stallMs = opts.limits?.stallMs !== undefined ? opts.limits.stallMs
    : settings.stallMinutes === null ? null : settings.stallMinutes * 60_000;
  limits.cardCostLimitUsd = opts.limits?.cardCostLimitUsd !== undefined ? opts.limits.cardCostLimitUsd : settings.cardCostLimitUsd;
  limits.tickMs ??= supervisionTick(limits.stallMs);
  limits.uploadLimitBytes ??= settings.uploadLimitBytes;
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
      safetyNet: null, safetyNetProblem: null, current: null, session: null, ctxs: null, timeEntries: new Map(),
      version: opts.version === undefined ? readVersion(opts.pluginDir ?? ROOT) : opts.version, watcherPaused: null,
      secrets: [], login: null, keys: null, started: false, rights: new Map(), skipped: new Map(),
      githubStamp: null,
      kaneoUntil: untilStopped(opts.signal, opts.limits?.stopMs ?? STOP_MS, opts.fetch),
    });
  }
  return memos.get(opts) as Memo;
}

function sayIdle(o: Options, m: Memo, ctxs: Ctx[]) {
  if (m.idle) return;
  m.idle = true;
  const blocked = ctxs.flatMap((c) => c.cards).filter((c) => c.column === COLUMN.blocked).length;
  o.post(`watch: idle — ${blocked ? `${blocked} Blocked, ` : ''}nothing Ready`);
}

async function cycle(o: CycleOptions, m: Memo) {
  o.noteOnce = (line: string) => {
    if (!m.noted.has(line)) o.post(line);
    m.noted.add(line);
  };
  if (!sessionGone(m)) throw new Error("the last card session's processes could not be stopped");
  const ctxs = await openBoards(o, m);
  m.ctxs = ctxs;
  const dropRefused = () => { for (const ctx of ctxs.filter((c) => c.refused)) ctxs.splice(ctxs.indexOf(ctx), 1); };
  const eachBoard = async (fn: (ctx: Ctx) => Promise<void>) => {
    for (const ctx of [...ctxs]) await onBoard(o, m, ctx, () => fn(ctx));
    dropRefused();
  };
  await eachBoard(async (ctx) => {
    noteUntyped(o, m, ctx.cards);
    resetAnswered(o, ctx.cards);
    await resumeInitiatives(ctx);
    await projectBlocks(o, ctx);
  });
  writeStatus(o, m);
  await upkeepAll(o, m, ctxs);
  dropRefused();
  await eachBoard(async (ctx) => {
    if (ctx.dirty) { await refresh(ctx); ctx.dirty = false; }
    await landAll(o, m, ctx);
    if (ctx.dirty) { await refresh(ctx); ctx.dirty = false; }
    await followUps(o, ctx);
    await rollUps(ctx);
    if (ctx.dirty) { await refresh(ctx); ctx.dirty = false; }
    await projectPrs(o, m, ctx);
    if (ctx.dirty) { await refresh(ctx); ctx.dirty = false; }
    await handBackLeftovers(o, ctx);
  });
  writeStatus(o, m);
  if (o.signal?.aborted) return 'idle';
  stopIfUpdated(o, m);
  if (pausedNow(o, m) || !safetyNetReady(o, m)) return 'idle';
  const ran = await buildOne(o, m, ctxs);
  dropRefused();
  if (!o.signal?.aborted) await eachBoard(async (ctx) => {
    await refresh(ctx);
    await handBackLeftovers(o, ctx);
  });
  writeStatus(o, m);
  if (ran) return 'ran';
  sayIdle(o, m, ctxs);
  return 'idle';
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
    o.post(`watch: started — temper ${versionText(m.version)}`);
    const why = await sandboxRefusal(o);
    if (why) {
      await refuse(o, m, new WatchRefused(why));
      return;
    }
    if (containersOn(o)) {
      o.post(SANDBOX_UNFINISHED_WARNING);
      await deleteContainers(o);
    } else {
      o.post(UNSANDBOXED_WARNING);
    }
    await reapLeftovers(o);
    await deleteLeftovers(o);
    // Before Kaneo is asked anything: it may be refusing the sign-in, and a command may be waiting on the pause.
    pausedNow(o, m);
    // Any other failure here is tried again by the first cycle.
    await startKeys(o, m).catch((err) => (err instanceof WatchRefused ? refuse(o, m, err) : null));
    if (!o.signal?.aborted) safetyNetReady(o, m);
    let backoff = 0;
    let renewed = false;
    while (!o.signal?.aborted) {
      let status;
      try {
        status = await runCycle(opts);
        if (backoff) o.post('watch: resumed');
        backoff = 0;
        renewed = false;
      } catch (err) {
        if (o.signal?.aborted) return;
        if (err instanceof VersionChanged) throw err;
        if (err instanceof WatchRefused) { await refuse(o, m, err); return; }
        if ((err as KaneoError).status === 401) {
          if (renewed) stopFor(o, m, new Error("Kaneo rejected the watcher's key, and the new one made for it too"));
          renewed = true;
          await renewWatcherKey(o, m);
          continue;
        }
        if (err instanceof ClaudeMissing) stopFor(o, m, err);
        const reason = (err as Error).message.split('\n')[0];
        const what = isForbidden(err) ? `Kaneo refused a request (${reason})`
          : err instanceof KaneoError ? `Kaneo unreachable (${reason})` : `cycle failed (${reason})`;
        if (!backoff) o.post(`watch: waiting — ${what}`);
        backoff = backoff ? Math.min(backoff * 2, o.limits.backoffMaxMs) : o.limits.backoffMs;
        await backOff(o, m, backoff);
        continue;
      }
      // A cycle that ran a card goes straight on to the next.
      if (status !== 'ran') await o.sleep(o.pollMs());
    }
  } finally {
    await stopKeys(o, m);
    releaseLock(o.paths.pid);
  }
}
