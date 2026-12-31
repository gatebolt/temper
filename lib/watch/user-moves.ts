import type { Card, Comment } from '../board.ts';
import { continueStory } from '../team/card-ticket.ts';
import { cardNames } from '../team/card-worktree.ts';
import type { StoppedCard } from '../team/card-types.ts';
import { isRunOver } from '../team/core/decisions/built-as.ts';
import { askedOn, awaitsUnderstanding } from '../team/core/project/comment-ticket.ts';
import { goesOnSoon, temperStopped, waitsForResume } from '../team/core/ticket/story-changes.ts';
import { noWorkOfTeam, whyNothingIsLeft } from '../team/lost-work.ts';
import { dropRunOfUser } from '../team/one-role-runs.ts';
import { isFreedByMove } from '../team/piece-moves.ts';
import { replyAfterMove } from '../team/pull-request-replies.ts';
import {
  botId,
  endLastBuild,
  holdOrBlock,
  isStopUntold,
  placeOf,
  restoreCard,
  standingWayOn,
  waitsFor,
} from '../team/restored-card.ts';
import { COLUMN, holdsCards } from '../workflow.ts';
import { ANSWER_CANNOT_HELP, answersIn, isAnswerIgnored, type Answers } from './answers.ts';
import { ticketBeingBuilt, USERS_PAUSE } from './building.ts';
import { restoreAndBlock } from './cut-off-cards.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import { isPausedByUser } from './pause.ts';
import { isToTakeUp, isWithLandingOrUpkeep } from './status.ts';
import { parentOf } from './sub-tickets.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// Only moves the cards: each goes on when it is claimed, and In Progress is claimed before Ready.
export async function takeUpStoppedCards(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void> {
  // A card with no type is never picked.
  const cards = ctx.cards.filter(({ id, type }) => type !== null && id !== m.build?.card.id && !m.notLookedAt.has(id));
  const isUnknownInReady = (c: Card) =>
    c.column === COLUMN.ready && !holdsCards(c) && !isHeld(m, c) && !isWithLandingOrUpkeep(o, c);
  for (const card of cards.filter(isUnknownInReady)) {
    m.notLookedAt.add(card.id);
    await onCard(o, card.ticket, () =>
      unlessItFails(o, card, async () => {
        const restored = await restoreCard(o, ctx, card);
        if (restored !== null) await holdOrBlock(o, m, ctx, card, restored);
        m.notLookedAt.delete(card.id);
      }),
    );
  }
  for (const card of cards.filter((one) => isHeld(m, one))) {
    await onCard(o, card.ticket, () => lookAtHeld(o, m, ctx, card));
  }
  await lookAtOneNotHeld(o, m, ctx, cards);
}

async function lookAtHeld(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<void> {
  const isReady = isToTakeUp(o, m, card);
  const isBlocked = card.column === COLUMN.blocked;
  const stopped = m.stoppedCards.get(card.id);
  const answersBefore = stopped?.answersBefore ?? null;
  const isAnswered = (isReady || isBlocked) && (await isAnsweredSince(o, ctx, card, answersBefore));
  if (isReady || isAnswered || (await isFreed(o, m, ctx, card, stopped))) {
    await moveToInProgress(o, m, ctx, card, isAnswered);
    return;
  }
  await takeBackThatItGoesOn(o, m, ctx, card);
  if (isBlocked && answersBefore === null && stopped?.wayOn !== 'user-moved') {
    await replyToIgnoredAnswer(o, ctx, card, await ctx.board.comments(card));
  }
}

async function isAnsweredSince(o: CycleOptions, ctx: Ctx, card: Card, before: Answers | null): Promise<boolean> {
  return before !== null && answersIn(await ctx.board.comments(card), botId(o), before).length > 0;
}

async function isFreed(
  o: CycleOptions,
  m: Memo,
  ctx: Ctx,
  card: Card,
  stopped: StoppedCard | undefined,
): Promise<boolean> {
  return stopped !== undefined && card.column === COLUMN.blocked && isFreedByMove(o, m, ctx, stopped);
}

// Landing and upkeep write their own STATUS.
async function takeBackThatItGoesOn(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<void> {
  if (!m.saidToGoOn.has(card.id)) return;
  if (!isWithLandingOrUpkeep(o, card)) {
    if (card.column === COLUMN.inProgress) return;
    const why =
      card.column === COLUMN.blocked ? 'and the card waits for you' : `as the card was moved to ${card.column}`;
    await continueStory(o, ctx.board, card, temperStopped(why));
    const finished = m.finishedCards.get(card.id);
    if (finished !== undefined) replyAfterMove({ o, m, card }, finished.progress.events, card.column);
    m.seenComments.delete(card.id);
  }
  m.saidToGoOn.delete(card.id);
}

async function moveToInProgress(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, isAnswered: boolean): Promise<void> {
  // Before STATUS is written, as Kaneo may write it without an answer.
  m.saidToGoOn.add(card.id);
  m.toldToWait.delete(card.id);
  const isPaused = isPausedByUser(o);
  const goesOn = goesOnSoon(isAnswered, ticketBeingBuilt(m));
  await continueStory(o, ctx.board, card, isPaused ? { ...goesOn, ...waitsForResume() } : goesOn);
  if (isPaused) m.toldToWait.set(card.id, USERS_PAUSE);
  if (!(await canStillMove(ctx, card))) return;
  await ctx.board.moveCard(card.id, COLUMN.inProgress, whyItMoves(isPaused, isAnswered));
  card.column = COLUMN.inProgress;
}

function whyItMoves(isPaused: boolean, isAnswered: boolean): string {
  if (isPaused) return 'Waits here, as temper is paused';
  return isAnswered ? 'Going on with your answer' : 'Going on where it stopped';
}

// The user may have moved the card since the board was read, and then it stays where they put it.
async function canStillMove(ctx: Ctx, card: Card): Promise<boolean> {
  const column = await ctx.board.columnOf(card.id);
  if (column === card.column || column === COLUMN.ready) return true;
  if (column === null) return false;
  card.column = column;
  return false;
}

// One for each poll, to spare Kaneo's rate limit.
async function lookAtOneNotHeld(o: CycleOptions, m: Memo, ctx: Ctx, cards: readonly Card[]): Promise<void> {
  const notHeld = cards.filter((c) => c.column === COLUMN.blocked && !isHeld(m, c));
  if (notHeld.length === 0) return;
  const cursor = (m.blockedCursor.get(ctx.projectId) ?? 0) % notHeld.length;
  // First, so that a card that Kaneo fails on does not keep the others from their turn.
  m.blockedCursor.set(ctx.projectId, cursor + 1);
  const card = notHeld[cursor];
  await onCard(o, card.ticket, () => unlessItFails(o, card, () => lookAtNotHeld(o, m, ctx, card)));
}

async function lookAtNotHeld(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<void> {
  const comments = await ctx.board.comments(card);
  if (isRunOver(card)) return replyToIgnoredAnswer(o, ctx, card, comments);
  const place = placeOf(o, card, comments);
  if (isStopUntold(o, place, comments)) {
    if (!(await restoreAndBlock(o, m, ctx, card))) await sayNothingIsLeft(o, m, ctx, card, comments);
    return;
  }
  const wayOn = standingWayOn(o, comments);
  if (wayOn === 'other') {
    await replyToIgnoredAnswer(o, ctx, card, comments);
    return;
  }
  // A parent is held at once, as a move of a sub-ticket can bring it on too.
  const mayBeFreed = canSubTicketFree(ctx, card, wayOn);
  const { answersBefore } = waitsFor(o, place, comments);
  if (!mayBeFreed && (answersBefore === null || answersIn(comments, botId(o), answersBefore).length === 0)) return;
  await goOnOrSayWhyNot(o, m, ctx, card, comments);
}

async function goOnOrSayWhyNot(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, comments: readonly Comment[]) {
  const restored = await restoreCard(o, ctx, card);
  if (restored !== null) return holdOrBlock(o, m, ctx, card, restored);
  const place = placeOf(o, card, comments);
  if (place === null && saysWhatToBuild(card)) return dropRunOfUser(o, m, ctx, card);
  const branch = place?.branch ?? cardNames(card).branch;
  const cannot = (await whyNothingIsLeft(o, ctx, card, comments)) ?? (await noWorkOfTeam(o, ctx, card, branch));
  await holdOrBlock(o, m, ctx, card, { cannot });
}

// The user wrote the criteria of a comment that was still to be understood.
const saysWhatToBuild = (card: Card): boolean => askedOn(card.description) !== null && !awaitsUnderstanding(card);

function canSubTicketFree({ subTickets, cards }: Ctx, card: Card, wayOn: ReturnType<typeof standingWayOn>): boolean {
  return wayOn === 'sub-ticket' || subTickets.some((one) => parentOf(one, cards)?.id === card.id);
}

// For a card that stopped and was never told why.
async function sayNothingIsLeft(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, comments: readonly Comment[]) {
  const cannot = await whyNothingIsLeft(o, ctx, card, comments);
  if (cannot === null) return;
  await endLastBuild(o, ctx, card);
  await holdOrBlock(o, m, ctx, card, { cannot });
}

async function replyToIgnoredAnswer(o: CycleOptions, ctx: Ctx, card: Card, comments: readonly Comment[]) {
  if (isAnswerIgnored(comments, botId(o))) await ctx.board.comment(card.id, ANSWER_CANNOT_HELP);
}

const isHeld = (m: Memo, { id }: Card) => m.stoppedCards.has(id) || m.finishedCards.has(id);
