// One card session at a time, across every linked board.
import type { Card } from './board.ts';
import { KaneoError } from './kaneo.ts';
import type { KeyManager } from './keys.ts';
import { releaseLock, takeLock } from './loop-lock.ts';
import { prStore } from './prs.ts';
import { versionText } from './version.ts';
import { COLUMN, LABEL, pickAcross, wrapUpDue } from './workflow.ts';
import { firstLine } from './watch/text.ts';
import {
  ClaudeMissing,
  MacosRefused,
  UNSANDBOXED_WARNING,
  VersionChanged,
  WatchRefused,
  resolveClaude,
} from './watch/refusals.ts';
import type { Ctx, CycleOptions, Memo, Options, WatchOptions } from './watch/types.ts';
import { asPicked, sessionGone, writeStatus } from './watch/status.ts';
import { startKeys, stopKeys } from './watch/bot-keys.ts';
import { memoOf, resolveOptions } from './watch/options.ts';
import { resetAnswered } from './watch/card-state.ts';
import { isForbidden, onBoard } from './watch/forbidden.ts';
import { handBackLeftovers } from './watch/assignment.ts';
import { refreshTimeAndCost } from './watch/time-entries.ts';
import { noteUntyped, openBoards, refresh } from './watch/boards.ts';
import { baseOf } from './watch/project-branch.ts';
import { upkeepAll } from './watch/pr-upkeep.ts';
import { projectPrs } from './watch/project-prs.ts';
import { landAll } from './watch/landing.ts';
import { followUps } from './watch/follow-ups.ts';
import { rollUpStart, rollUps } from './watch/roll-ups.ts';
import { projectBlocks, resumeInitiatives } from './watch/initiatives.ts';
import { stopIfUpdated } from './watch/version-check.ts';
import { pausedNow } from './watch/pause.ts';
import { deleteLeftovers, reapLeftovers } from './watch/leftovers.ts';
import { safetyNetReady } from './watch/safety-net-ready.ts';
import { runCard, wrapUp } from './watch/card-run.ts';

// An idle watcher signs in this often, to accept the bot's invites; a busy one signs in for each session's key.
const INVITE_CHECK_MS = 5 * 60_000;

// The one session this cycle runs, in order: a due wrap-up, an Initiative fixing its project PR, then the next card
// across the boards. Returns whether anything ran.
async function buildOne(o: CycleOptions, m: Memo, ctxs: Ctx[]) {
  const prs = prStore(o.paths.prs);
  const startable = (c: Card) =>
    c.column === COLUMN.inProgress && !c.labels.includes(LABEL.paused) && !c.labels.includes(LABEL.readyToLand);
  // Before the claim: a project branch that can't be made or pushed leaves the card where it was.
  const baseFor = (ctx: Ctx, card: Card) => {
    try {
      return baseOf(o, ctx, card);
    } catch (err) {
      o.post(`watch: note — ${card.ticket} can't start: its base branch on ${ctx.host.repo}: ${firstLine(err)}`);
      return null;
    }
  };
  // After every session not stopped by a shutdown, the Initiative's time and cost is brought up to date.
  const run = (ctx: Ctx, card: Card, fn: () => Promise<unknown>) =>
    onBoard(o, m, ctx, async () => {
      await fn();
      if (!o.signal?.aborted) await refreshTimeAndCost(o, m, ctx, card);
    });
  for (const ctx of ctxs) {
    const due = ctx.cards.find(
      (c) => c.type === 'initiative' && startable(c) && !c.labels.includes(LABEL.wrapped) && wrapUpDue(ctx.cards, c),
    );
    const base = due && baseFor(ctx, due);
    if (base) return run(ctx, due, () => wrapUp(o, m, ctx, due, base));
  }
  for (const ctx of ctxs) {
    const fixing = ctx.cards.find((c) => c.type === 'initiative' && startable(c) && prs.get(c.id)?.phase === 'fixing');
    const base = fixing && baseFor(ctx, fixing);
    if (base) return run(ctx, fixing, () => runCard(o, m, ctx, fixing, { base, resume: true }));
  }
  const picked = pickAcross(
    ctxs.map((c) => ({ projectId: c.projectId, cards: asPicked(o, c.cards) })),
    m.lastBoard,
  );
  if (!picked) return false;
  m.lastBoard = picked.projectId;
  const ctx = ctxs.find((c) => c.projectId === picked.projectId) as Ctx;
  const base = baseFor(ctx, picked.card);
  if (!base) return false;
  return run(ctx, picked.card, async () => {
    await rollUpStart(ctx, picked.card);
    await runCard(o, m, ctx, picked.card, { base });
  });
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
  const dropRefused = () => {
    for (const ctx of ctxs.filter((c) => c.refused)) ctxs.splice(ctxs.indexOf(ctx), 1);
  };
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
    if (ctx.dirty) {
      await refresh(ctx);
      ctx.dirty = false;
    }
    await landAll(o, m, ctx);
    if (ctx.dirty) {
      await refresh(ctx);
      ctx.dirty = false;
    }
    await followUps(o, ctx);
    await rollUps(ctx);
    if (ctx.dirty) {
      await refresh(ctx);
      ctx.dirty = false;
    }
    await projectPrs(o, m, ctx);
    if (ctx.dirty) {
      await refresh(ctx);
      ctx.dirty = false;
    }
    await handBackLeftovers(o, ctx);
  });
  writeStatus(o, m);
  if (o.signal?.aborted) return 'idle';
  stopIfUpdated(o, m);
  if (pausedNow(o, m) || !safetyNetReady(o, m)) return 'idle';
  const ran = await buildOne(o, m, ctxs);
  dropRefused();
  if (!o.signal?.aborted)
    await eachBoard(async (ctx) => {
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
  const claude = resolveClaude(opts.claude, o.env);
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

// Sleeps a back-off a poll at a time, so a pause or a new version is seen about as soon as when Kaneo answers.
async function backOff(o: Options, m: Memo, ms: number) {
  for (let left = ms; left > 0 && !o.signal?.aborted;) {
    if (sessionGone(m)) {
      stopIfUpdated(o, m);
      pausedNow(o, m);
    }
    const nap = Math.min(left, o.pollMs());
    await o.sleep(nap);
    left -= nap;
  }
}

// Waits before stopping, so systemd's restarts don't hammer Kaneo's sign-in.
async function refuse(o: Options, m: Memo, err: WatchRefused): Promise<void> {
  o.post(`watch: refused — ${err.message}`);
  await backOff(o, m, o.limits.refusalWaitMs);
  if (!o.signal?.aborted) stopFor(o, m, err);
}

// The last word on a pause written or cleared since the last cycle that got this far.
function stopFor(o: Options, m: Memo, err: Error): never {
  if (sessionGone(m)) pausedNow(o, m);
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
    stopFor(
      o,
      m,
      new Error(`Kaneo rejected the watcher's key, and a new one could not be made: ${(err as Error).message}`),
    );
  }
}

// Retries for ever with backoff so an outage can't end an overnight run; only an unusable bot login, a watcher key
// Kaneo keeps rejecting, a missing claude or a new version on disk stops it.
export async function runWatcher(given: WatchOptions) {
  if ((given.platform ?? process.platform) === 'darwin') throw new MacosRefused();
  const opts = { ...given };
  const m = memoOf(opts);
  const o = resolveOptions(opts, m);
  opts.claude = resolveClaude(given.claude, o.env);
  const holder = takeLock(o.paths.pid);
  if (holder) throw new Error(`a watcher is already running (pid ${holder})`);
  try {
    o.post(`watch: started — temper ${versionText(m.version)}`);
    o.post(UNSANDBOXED_WARNING);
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
        if (err instanceof WatchRefused) {
          await refuse(o, m, err);
          return;
        }
        if ((err as KaneoError).status === 401) {
          if (renewed) stopFor(o, m, new Error("Kaneo rejected the watcher's key, and the new one made for it too"));
          renewed = true;
          await renewWatcherKey(o, m);
          continue;
        }
        if (err instanceof ClaudeMissing) stopFor(o, m, err);
        const reason = (err as Error).message.split('\n')[0];
        const what = isForbidden(err)
          ? `Kaneo refused a request (${reason})`
          : err instanceof KaneoError
            ? `Kaneo unreachable (${reason})`
            : `cycle failed (${reason})`;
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
