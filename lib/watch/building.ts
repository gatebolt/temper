import type { Card } from '../board.ts';
import { buildQueue, pickAcross } from '../build-queue.ts';
import { continueStory } from '../team/card-ticket.ts';
import { claimCard } from '../team/claim.ts';
import { isOneRoleCard } from '../team/core/decisions/built-as.ts';
import { nextStep } from '../team/core/decisions/next-step.ts';
import { treeProblems } from '../team/core/project/tree.ts';
import { goesBackToTeam, goesOnSoon, waitsForCard, waitsForResume } from '../team/core/ticket/story-changes.ts';
import type { CardStory } from '../team/core/ticket/story.ts';
import { workToGoOn } from '../team/finished-cards.ts';
import { reasonOf } from '../team/session-result.ts';
import { isKaneoFailure, refusedForGood } from '../team/ticket-writer.ts';
import { mayStartRole } from '../team/waiting-for-claude.ts';
import { readPause } from '../vm/pause.ts';
import { COLUMN } from '../workflow.ts';
import { onBoard, onCard, unlessItFails } from './forbidden.ts';
import { isPausedByUser } from './pause.ts';
import { listMissingParents } from './project-branch.ts';
import { asPicked, writeStatus } from './status.ts';
import { NO_STEPS, stepsOfStop } from './stop-steps.ts';
import { refresh } from './sub-tickets.ts';
import { refreshTimeAndCost } from './time-entries.ts';
import type { CardBuild, Ctx, CycleOptions, Memo, Options } from './types.ts';

// 'ran': there is more to do at once. 'working': a card is being built, and the next poll looks at it again.
export type CycleStatus = 'ran' | 'working' | 'idle';

// Over once its card is no longer in Blocked, wherever the user put it: the next card then tests Claude.
export async function endHoldIfOver(o: CycleOptions, m: Memo, { projectId, board, cards }: Ctx): Promise<void> {
  const { claudeHold } = m;
  if (claudeHold?.projectId !== projectId) return;
  const { cardId, ticket } = claudeHold;
  await onCard(o, ticket, async () => {
    // A listing comes in pages, and a card can fall between two of them.
    const column = cards.find(({ id }) => id === cardId)?.column ?? (await board.columnOf(cardId));
    if (column !== COLUMN.blocked) m.claudeHold = null;
  });
}

// In `toldToWait`, where a hold has the ticket of its card.
export const USERS_PAUSE = 'pause';
export const SAID_BEFORE_START = 'said before the start';

const isToGoOn = ({ saidToGoOn }: Memo, { id, column }: Card) => column === COLUMN.inProgress && saidToGoOn.has(id);

function whyNobodyStarts(o: CycleOptions, { claudeHold }: Memo): { id: string; said: Pick<CardStory, 'now'> } | null {
  if (isPausedByUser(o)) return { id: USERS_PAUSE, said: waitsForResume() };
  return claudeHold === null ? null : { id: claudeHold.ticket, said: waitsForCard(claudeHold.ticket) };
}

// Those whose STATUS says that temper goes on with them learn what keeps them from it.
export async function tellWhoWaits(o: CycleOptions, m: Memo, { board, cards }: Ctx): Promise<void> {
  const why = whyNobodyStarts(o, m);
  if (why === null) return;
  for (const card of cards.filter((one) => isToGoOn(m, one) && m.toldToWait.get(one.id) !== why.id)) {
    await onCard(o, card.ticket, async () => {
      await continueStory(o, board, card, why.said);
      m.toldToWait.set(card.id, why.id);
    });
  }
}

// Once the pause and the hold are over. A card that Kaneo fails on is told at the next poll.
export async function tellWhoWaitsNoMore(o: CycleOptions, m: Memo, { board, cards }: Ctx): Promise<void> {
  if (!mayStartRole(m) || readPause(o.home) !== null) return;
  for (const card of cards.filter(({ id }) => m.toldToWait.has(id))) {
    await onCard(o, card.ticket, async () => {
      if (isToGoOn(m, card)) await continueStory(o, board, card, whatComesFor(m, card));
      m.toldToWait.delete(card.id);
    });
  }
}

export function whatComesFor(m: Memo, { id }: Card): Pick<CardStory, 'now' | 'next'> {
  const finished = m.finishedCards.get(id);
  const work = finished === undefined ? null : workToGoOn(finished);
  if (finished === undefined || work === null) return goesOnSoon(false, ticketBeingBuilt(m));
  return goesBackToTeam(work, nextStep(finished.progress));
}

export function ticketBeingBuilt({ build }: Memo): string | null {
  return build === null || build.isFinished() ? null : build.card.ticket;
}

// A build that has finished is held until everything it started is gone: until then no pause is acknowledged and no
// other card is claimed.
export function dropBuildIfOver(m: Memo): void {
  if (m.build?.isOver()) m.build = null;
}

export async function tickBuild(o: CycleOptions, m: Memo, build: CardBuild, ctxs: Ctx[]): Promise<CycleStatus> {
  const ctx = ctxs.find(({ projectId }) => projectId === build.claimedOn.projectId) ?? { ...build.claimedOn };
  const wasFinished = build.isFinished();
  let status: CycleStatus = 'working';
  await onBoard(o, m, ctx, async () => {
    // A board that sits this cycle out, as its clone is not ready, was not read: the card goes on all the same.
    if (!ctxs.includes(ctx)) await refresh(ctx);
    status = statusAfter(o, m, build, await build.tick(ctx));
    await build.moveSubTickets(ctx);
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
  dropBuildIfOver(m);
  if (m.build === null) return 'ran';
  o.noteOnce(`${card.ticket} watch: note — what it started is still running; no other card starts until it is gone`);
  return 'working';
}

// The Initiative's table shows what the card cost and which column it is in now.
export async function showOnInitiative(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<void> {
  if (!o.signal?.aborted) await refreshTimeAndCost(o, m, ctx, card);
}

export async function claimNext(
  o: CycleOptions,
  m: Memo,
  ctxs: Ctx[],
  notToClaim: ReadonlySet<string>,
): Promise<CycleStatus> {
  const failed = new Set(notToClaim);
  for (;;) {
    const picked = pickAcross(
      ctxs.map(({ projectId, cards }) => ({ projectId, cards: withFailedInReview(failed, asPicked(o, m, cards)) })),
      m.lastBoard,
    );
    if (!picked) return 'idle';
    const ctx = ctxs.find(({ projectId }) => projectId === picked.projectId) as Ctx;
    if (await claim(o, m, ctx, picked.card)) {
      m.lastBoard = picked.projectId;
      break;
    }
    failed.add(picked.card.id);
  }
  if (m.build !== null && !o.signal?.aborted) await tickBuild(o, m, m.build, ctxs);
  return 'ran';
}

const withFailedInReview = (failed: ReadonlySet<string>, cards: Card[]) =>
  cards.map((card) => (failed.has(card.id) ? { ...card, column: COLUMN.inReview } : card));

// False when the card is held up after all, or something failed on it.
async function claim(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<boolean> {
  let isClaimed = true;
  await onBoard(o, m, ctx, async () => {
    isClaimed = await isFreeWithItsParents(o, m, ctx, card);
    if (!isClaimed) return;
    isClaimed = await onCard(o, card.ticket, async () => {
      m.build = await claimCard(o, m, ctx, card);
    });
    if (isClaimed && m.build === null) await showOnInitiative(o, m, ctx, card);
  });
  return isClaimed;
}

// The list that the card was picked from can lack a parent of it that is Paused, Blocked or waits for another card.
async function isFreeWithItsParents(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<boolean> {
  let isFree = false;
  await onCard(o, card.ticket, () =>
    unlessItFails(o, card, async () => {
      await listMissingParents(ctx, card);
      isFree = buildQueue(ctx.cards).some(({ id }) => id === card.id) && !isHeldByMistake(m, ctx.cards, card);
    }),
  );
  return isFree;
}

// The queue has an Initiative all the same, as a run of it that was cut off is found there.
function isHeldByMistake(m: Memo, cards: Card[], card: Card): boolean {
  const { id } = card;
  const isToStart = isOneRoleCard(card) && !m.stoppedCards.has(id);
  return isToStart && treeProblems(cards).some(({ holdsId }) => holdsId === id);
}

// For a watcher that ends. When Kaneo cannot be told, the card is still In Progress, and the next start Blocks it.
export async function stopBuild(o: Options, m: Memo, why: string | null): Promise<void> {
  const { build } = m;
  if (build === null) return;
  const { card, claimedOn } = build;
  const steps = build.isFinished() ? null : stepsOfStop(o, build.current());
  try {
    // No cards: where the card is now is asked of Kaneo.
    await build.stop({ ...claimedOn, cards: [], subTickets: [] }, why, steps ?? NO_STEPS);
    steps?.returned();
  } catch (err) {
    steps?.notTold(whyNotTold(err, o), {
      isBegun: build.hasWorktree(),
      isProgressTold: build.hasToldProgress(),
      isMoveTried: build.hasTriedToBlock(),
      lastSeenIn: build.lastSeenOutsideInProgress(),
    });
    const reason = reasonOf(err, o);
    o.post(
      `${card.ticket} watch: note — the card does not say that it stopped, and the next start Blocks it: ${reason}`,
    );
  }
  if (!build.isRunning()) m.build = null;
  writeStatus(o, m);
}

const NO_RIGHTS: readonly number[] = [401, 403];

function whyNotTold(err: unknown, o: Options): string {
  const isOutOfReach = isKaneoFailure(err) && !refusedForGood(err) && !NO_RIGHTS.includes(err.status);
  return `because ${isOutOfReach ? "Kaneo can't be reached" : reasonOf(err, o)}`;
}
