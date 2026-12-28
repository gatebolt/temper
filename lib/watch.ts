// The watcher's run loop: starts it, retries failed cycles, and stops it cleanly.
import { KaneoError } from './kaneo.ts';
import type { KeyManager } from './keys.ts';
import { releaseLock, takeLock } from './loop-lock.ts';
import { versionText } from './version.ts';
import {
  ClaudeMissing,
  LONGEST_WITHOUT_CLAUDE_MS,
  MacosRefused,
  UNSANDBOXED_WARNING,
  VersionChanged,
  WatchRefused,
  resolveClaude,
} from './watch/refusals.ts';
import type { Memo, Options } from './watch/types.ts';
import { dropBuildIfOver, stopBuild } from './watch/building.ts';
import { writeStatus } from './watch/status.ts';
import { startKeys, stopKeys } from './watch/bot-keys.ts';
import { beginStopSteps, stopIsOver } from './watch/stop-steps.ts';
import { memoOf, resolveOptions, type WatchOptions } from './watch/options.ts';
import { isForbidden } from './watch/forbidden.ts';
import { stopIfUpdated } from './watch/version-check.ts';
import { pausedNow } from './watch/pause.ts';
import {
  deleteFilesOfKilledSessions,
  deleteLeftLooks,
  deleteLeftScratchClones,
  reapLeftovers,
} from './watch/leftovers.ts';
import { safetyNetReady } from './watch/safety-net-ready.ts';
import { runCycle } from './watch/cycle.ts';

// Sleeps a back-off a poll at a time, so a pause or a new version is seen about as soon as when Kaneo answers.
async function backOff(o: Options, m: Memo, ms: number) {
  for (let left = ms; left > 0 && !o.signal?.aborted;) {
    dropBuildIfOver(m);
    if (m.build === null) {
      stopIfUpdated(o, m);
      pausedNow(o, m);
    }
    await m.build?.backUp();
    const nap = Math.min(left, o.pollMs());
    await o.sleep(nap);
    left -= nap;
  }
}

// Waits before stopping, so systemd's restarts don't hammer Kaneo's sign-in.
async function refuse(o: Options, m: Memo, err: WatchRefused): Promise<void> {
  o.post(`watch: refused — ${err.message}`);
  await backOff(o, m, o.limits.refusalWaitMs);
  if (!o.signal?.aborted) await stopFor(o, m, err);
}

// Before the watcher dies: the card must say it stopped, and a new pause must be acknowledged.
async function stopFor(o: Options, m: Memo, err: Error): Promise<never> {
  await stopBuild(o, m, err.message);
  dropBuildIfOver(m);
  if (m.build === null) pausedNow(o, m);
  throw err;
}

// A 401 means Kaneo no longer takes the watcher's key (it was deleted, or expired while the VM slept): one new key
// is tried before the watcher stops.
async function renewWatcherKey(o: Options, m: Memo) {
  o.post("watch: note — Kaneo rejected the watcher's key (401); signing in again for a new one");
  try {
    await (m.keys as KeyManager).renewWatcherKey();
  } catch (err) {
    if (o.signal?.aborted) return;
    await stopFor(
      o,
      m,
      new Error(`Kaneo rejected the watcher's key, and a new one could not be made: ${(err as Error).message}`),
    );
  }
}

// Retries for ever with backoff so an outage can't end an overnight run; only an unusable bot login, a watcher key
// Kaneo keeps rejecting, a claude that stays missing or a new version on disk stops it.
export async function runWatcher(given: WatchOptions) {
  if ((given.platform ?? process.platform) === 'darwin') throw new MacosRefused();
  const opts = { ...given };
  const m = memoOf(opts);
  const o = resolveOptions(opts, m);
  opts.claude = resolveClaude(given.claude, o.env);
  const holder = takeLock(o.paths.pid);
  if (holder) throw new Error(`a watcher is already running (pid ${holder})`);
  try {
    beginStopSteps(o);
    await startUp(o, m);
    await cycleUntilStopped(opts, o, m);
  } finally {
    await stopBuild(o, m, null);
    stopIsOver(o);
    await stopKeys(o, m);
    releaseLock(o.paths.pid);
  }
}

async function startUp(o: Options, m: Memo) {
  o.post(`watch: started — temper ${versionText(m.version)}`);
  o.post(UNSANDBOXED_WARNING);
  await reapLeftovers(o);
  await deleteLeftLooks(o);
  await deleteFilesOfKilledSessions(o);
  await deleteLeftScratchClones(o);
  // Before Kaneo is asked anything: it may be refusing the sign-in, and a command may be waiting on the pause.
  pausedNow(o, m);
  // Any other failure here is tried again by the first cycle.
  await startKeys(o, m).catch((err) => (err instanceof WatchRefused ? refuse(o, m, err) : null));
  if (!o.signal?.aborted) safetyNetReady(o, m);
}

type FailureStreak = { backoff: number; renewed: boolean };

async function cycleUntilStopped(opts: WatchOptions, o: Options, m: Memo) {
  const streak: FailureStreak = { backoff: 0, renewed: false };
  while (!o.signal?.aborted) {
    let status;
    try {
      status = await runCycle(opts);
      claudeIsBack(o, m);
      if (streak.backoff) o.post('watch: resumed');
      streak.backoff = 0;
      streak.renewed = false;
    } catch (err) {
      if ((await recoverFromFailedCycle(o, m, err, streak)) === 'stop') return;
      continue;
    }
    if (status !== 'ran') await o.sleep(o.pollMs());
  }
}

function claudeIsBack(o: Options, m: Memo) {
  if (m.claudeMissingSince === null) return;
  m.claudeMissingSince = null;
  o.post('watch: note — the program claude is back');
  writeStatus(o, m);
}

async function waitForMissingClaude(o: Options, m: Memo, err: ClaudeMissing) {
  if (m.claudeMissingSince === null) o.post(`watch: waiting — the program claude is missing (${err.detail})`);
  m.claudeMissingSince ??= o.now();
  if (o.now() - m.claudeMissingSince >= LONGEST_WITHOUT_CLAUDE_MS) await stopFor(o, m, err);
  writeStatus(o, m);
  await backOff(o, m, o.pollMs());
}

// 'stop' (or a throw) ends the watcher; 'retry' runs the next cycle.
async function recoverFromFailedCycle(
  o: Options,
  m: Memo,
  err: unknown,
  streak: FailureStreak,
): Promise<'stop' | 'retry'> {
  if (o.signal?.aborted) return 'stop';
  if (err instanceof ClaudeMissing) {
    await waitForMissingClaude(o, m, err);
    return 'retry';
  }
  claudeIsBack(o, m);
  if (err instanceof VersionChanged) throw err;
  if (err instanceof WatchRefused) {
    await refuse(o, m, err);
    return 'stop';
  }
  if ((err as KaneoError).status === 401) {
    if (streak.renewed)
      await stopFor(o, m, new Error("Kaneo rejected the watcher's key, and the new one made for it too"));
    streak.renewed = true;
    await renewWatcherKey(o, m);
    return 'retry';
  }
  const reason = waitingReason(err);
  if (!streak.backoff) o.post(`watch: waiting — ${reason}`);
  streak.backoff = streak.backoff ? Math.min(streak.backoff * 2, o.limits.backoffMaxMs) : o.limits.backoffMs;
  await backOff(o, m, streak.backoff);
  return 'retry';
}

function waitingReason(err: unknown) {
  const reason = (err as Error).message.split('\n')[0];
  if (isForbidden(err)) return `Kaneo refused a request (${reason})`;
  if (err instanceof KaneoError) return `Kaneo unreachable (${reason})`;
  return `cycle failed (${reason})`;
}
