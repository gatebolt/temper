import { letGoOfDeletedCards } from '../team/stopped-cards.ts';
import { mayStartRole } from '../team/waiting-for-claude.ts';
import { COLUMN } from '../workflow.ts';
import {
  claimNext,
  dropBuildIfOver,
  endHoldIfOver,
  tellWhoWaits,
  tellWhoWaitsNoMore,
  tickBuild,
  type CycleStatus,
} from './building.ts';
import { resolveClaude } from './refusals.ts';
import type { Ctx, CycleOptions, Memo, Options } from './types.ts';
import { writeStatus } from './status.ts';
import { startKeys } from './bot-keys.ts';
import { memoOf, resolveOptions, type PullRequestOptions, type WatchOptions } from './options.ts';
import { resetAnswered } from './card-state.ts';
import { blockCutOffCards } from './cut-off-cards.ts';
import { onBoard } from './forbidden.ts';
import { handBackLeftovers } from './assignment.ts';
import { blockUntyped, openBoards } from './boards.ts';
import { sendPiecesBack } from './pieces-back.ts';
import { commentsToTickets } from './comments-to-tickets.ts';
import { testLateTickets } from './late-tickets.ts';
import { upkeepAll } from './pr-upkeep.ts';
import { projectPrs } from './project-prs.ts';
import { pullRequestsAgain } from './pull-requests-again.ts';
import { landAll } from './landing.ts';
import { takeUpStoppedCards } from './user-moves.ts';
import { followUps } from './follow-ups.ts';
import { rollUps } from './roll-ups.ts';
import { forgetWaysOn, resumeInitiatives } from './initiatives.ts';
import { dropGoneBlockers } from './gone-blockers.ts';
import { askAboutTrees } from './project-tree.ts';
import { settleDesigns } from './settle-designs.ts';
import { settleRuns } from './settle-runs.ts';
import { stopIfUpdated } from './version-check.ts';
import { pausedNow } from './pause.ts';
import { safetyNetReady } from './safety-net-ready.ts';
import { followParents, refresh, takeOldRolesOff } from './sub-tickets.ts';

// An idle watcher signs in this often, to accept the bot's invites; a busy one signs in for each session's key.
const INVITE_CHECK_MS = 5 * 60_000;

function sayIdle(o: Options, m: Memo, ctxs: Ctx[]) {
  if (m.idle) return;
  m.idle = true;
  const blocked = ctxs.flatMap((c) => c.cards).filter((c) => c.column === COLUMN.blocked).length;
  o.post(`watch: idle — ${blocked ? `${blocked} Blocked, ` : ''}nothing Ready`);
}

async function refreshIfDirty(ctx: Ctx) {
  if (!ctx.dirty) return;
  await refresh(ctx);
  ctx.dirty = false;
}

// Before any PR is followed.
async function respondToBoardMoves(o: CycleOptions, m: Memo, ctx: Ctx) {
  resetAnswered(o, ctx.cards);
  await letGoOfDeletedCards(o, m, ctx);
  await pullRequestsAgain(o, m, ctx);
  await takeUpStoppedCards(o, m, ctx);
  await blockUntyped(o, ctx);
  await resumeInitiatives(o, ctx);
  await askAboutTrees(o, m, ctx);
  forgetWaysOn(o, ctx);
  await takeOldRolesOff(o, m, ctx);
  await followParents(o, m, ctx);
  await sendPiecesBack(o, m, ctx);
}

// Each step sees the board as the one before it left it.
async function settleBoard(o: PullRequestOptions, m: Memo, ctx: Ctx) {
  await refreshIfDirty(ctx);
  await landAll(o, m, ctx);
  await refreshIfDirty(ctx);
  await followUps(o, ctx);
  await rollUps(o, ctx);
  await refreshIfDirty(ctx);
  const dealtWith = await commentsToTickets(o, m, ctx);
  await refreshIfDirty(ctx);
  await testLateTickets(o, ctx);
  await refreshIfDirty(ctx);
  await projectPrs(o, m, ctx, dealtWith);
  await refreshIfDirty(ctx);
  await handBackLeftovers(o, ctx);
}

type EachBoard = (fn: (ctx: Ctx) => Promise<void>) => Promise<void>;

// Only while no card is being built.
async function getReadyToClaim(
  o: CycleOptions,
  m: Memo,
  eachBoard: EachBoard,
  notToClaim: Set<string>,
): Promise<boolean> {
  stopIfUpdated(o, m);
  await eachBoard(async (ctx) => {
    await dropGoneBlockers(o, m, ctx);
    await settleDesigns(o, m, ctx, notToClaim);
    await settleRuns(o, m, ctx, notToClaim);
    await blockCutOffCards(o, m, ctx, notToClaim);
  });
  if (o.signal?.aborted) return false;
  m.isEachBoardLookedAt = true;
  writeStatus(o, m);
  const maySessionStart = !pausedNow(o, m) && safetyNetReady(o, m);
  await eachBoard((ctx) => endHoldIfOver(o, m, ctx));
  if (maySessionStart && mayStartRole(m)) return true;
  await eachBoard(async (ctx) => {
    await tellWhoWaits(o, m, ctx);
    await tellWhoWaitsNoMore(o, m, ctx);
  });
  return false;
}

async function cycle(o: PullRequestOptions, m: Memo): Promise<CycleStatus> {
  o.noteOnce = (line: string) => {
    if (!m.noted.has(line)) o.post(line);
    m.noted.add(line);
  };
  m.isListingOld = false;
  const ctxs = await openBoards(o, m);
  m.ctxs = ctxs;
  const dropRefused = () => {
    for (const ctx of ctxs.filter((c) => c.refused)) ctxs.splice(ctxs.indexOf(ctx), 1);
  };
  const eachBoard: EachBoard = async (fn) => {
    for (const ctx of [...ctxs]) await onBoard(o, m, ctx, () => fn(ctx));
    dropRefused();
  };
  await eachBoard((ctx) => respondToBoardMoves(o, m, ctx));
  writeStatus(o, m);
  await upkeepAll(o, m, ctxs);
  dropRefused();
  await eachBoard((ctx) => settleBoard(o, m, ctx));
  writeStatus(o, m);
  if (o.signal?.aborted) return 'idle';
  if (m.isListingOld) return 'ran';
  dropBuildIfOver(m);
  const notToClaim = new Set(m.notLookedAt);
  if (m.build === null && !(await getReadyToClaim(o, m, eachBoard, notToClaim))) return 'idle';
  const status = m.build === null ? await claimNext(o, m, ctxs, notToClaim) : await tickBuild(o, m, m.build, ctxs);
  dropRefused();
  if (!o.signal?.aborted)
    await eachBoard(async (ctx) => {
      await refresh(ctx);
      await tellWhoWaits(o, m, ctx);
      await tellWhoWaitsNoMore(o, m, ctx);
      await handBackLeftovers(o, ctx);
    });
  writeStatus(o, m);
  if (status === 'idle') sayIdle(o, m, ctxs);
  return status;
}

export async function runCycle(opts: WatchOptions): Promise<CycleStatus> {
  const m = memoOf(opts);
  const o = resolveOptions(opts, m) as PullRequestOptions;
  // Before Kaneo is asked anything: the commits go to GitHub although it may be down.
  await m.build?.backUp();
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
