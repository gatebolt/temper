import type { Card } from '../board.ts';
import type { CardBuild } from '../team/card-build.ts';
import { cardNames } from '../team/card-worktree.ts';
import { claimCard } from '../team/claim.ts';
import { stopped } from '../team/core/decisions/stops.ts';
import { reasonOf } from '../team/session-result.ts';
import { pickAcross } from '../workflow.ts';
import { onBoard } from './forbidden.ts';
import { asPicked, writeStatus } from './status.ts';
import { refreshTimeAndCost } from './time-entries.ts';
import type { Ctx, CycleOptions, Memo, Options } from './types.ts';

// 'ran': there is more to do at once. 'working': a card is being built, and the next poll looks at it again.
export type CycleStatus = 'ran' | 'working' | 'idle';

// Whether no build is left. One that has finished is held until everything it started is gone: until then no pause is
// acknowledged and no other card is claimed.
export function noBuildHeld(m: Memo): boolean {
  if (m.build?.isOver()) m.build = null;
  return m.build === null;
}

export async function tickBuild(o: CycleOptions, m: Memo, build: CardBuild, ctxs: Ctx[]): Promise<CycleStatus> {
  const ctx = ctxs.find(({ projectId }) => projectId === build.claimedOn.projectId) ?? { ...build.claimedOn };
  const wasFinished = build.isFinished();
  let status: CycleStatus = 'working';
  await onBoard(o, m, ctx, async () => {
    // A board that sits this cycle out, as its clone is not ready, was not read: the card goes on all the same.
    if (!ctxs.includes(ctx)) ctx.cards = await ctx.board.listCards();
    status = statusAfter(o, m, build, await build.tick(ctx));
    if (build.isFinished() && !wasFinished) await showOnInitiative(o, m, ctx, build.card);
  });
  return status;
}

function statusAfter(
  o: CycleOptions,
  m: Memo,
  { card }: CardBuild,
  said: Awaited<ReturnType<CardBuild['tick']>>,
): CycleStatus {
  if (said !== 'finished') return said === 'moved-on' ? 'ran' : 'working';
  if (noBuildHeld(m)) return 'ran';
  o.noteOnce(`${card.ticket} watch: note — what it started is still running; no other card starts until it is gone`);
  return 'working';
}

// The Initiative's table shows what the card cost and which column it is in now.
async function showOnInitiative(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<void> {
  if (!o.signal?.aborted) await refreshTimeAndCost(o, m, ctx, card);
}

export async function claimNext(o: CycleOptions, m: Memo, ctxs: Ctx[]): Promise<CycleStatus> {
  const picked = pickAcross(
    ctxs.map(({ projectId, cards }) => ({ projectId, cards: asPicked(o, cards) })),
    m.lastBoard,
  );
  if (!picked) return 'idle';
  m.lastBoard = picked.projectId;
  const ctx = ctxs.find(({ projectId }) => projectId === picked.projectId) as Ctx;
  await onBoard(o, m, ctx, async () => {
    m.build = await claimCard(o, m, ctx, picked.card);
    if (m.build === null) await showOnInitiative(o, m, ctx, picked.card);
  });
  if (m.build !== null && !o.signal?.aborted) await tickBuild(o, m, m.build, ctxs);
  return 'ran';
}

// For a watcher that ends. When Kaneo cannot be told, the card is still In Progress, and the next start Blocks it.
export async function stopBuild(o: Options, m: Memo, happened: string): Promise<void> {
  const { build } = m;
  if (build === null) return;
  const { card, claimedOn } = build;
  try {
    // No cards: where the card is now is asked of Kaneo.
    await build.stop({ ...claimedOn, cards: [] }, stopped(happened, cardNames(card).branch));
  } catch (err) {
    const reason = reasonOf(err, o);
    o.post(
      `${card.ticket} watch: note — the card does not say that it stopped, and the next start Blocks it: ${reason}`,
    );
  }
  if (!build.isRunning()) m.build = null;
  writeStatus(o, m);
}
