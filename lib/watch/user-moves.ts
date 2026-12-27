import type { Card, Comment } from '../board.ts';
import { HostError } from '../githost/github.ts';
import { continueStory } from '../team/card-ticket.ts';
import { cardNames } from '../team/card-worktree.ts';
import { leftToUser } from '../team/core/decisions/stops.ts';
import { asksForAnswer } from '../team/core/decisions/ways-on.ts';
import { optionsIn } from '../team/core/ticket/needs-you.ts';
import { goesOnSoon, temperStopped } from '../team/core/ticket/story-changes.ts';
import { blockCutOffCard } from '../team/cut-off-card.ts';
import { holdOrBlock, isStopUntold, lostBranch, placeOf, restoreCard, waitsFor } from '../team/restored-card.ts';
import { COLUMN } from '../workflow.ts';
import { ANSWER_CANNOT_HELP, answersIn, isAnswerIgnored, standingNeedsYou } from './answers.ts';
import { onCard } from './forbidden.ts';
import { isToTakeUp, isWithLandingOrUpkeep } from './status.ts';
import { firstLine } from './text.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// Only moves the cards: each goes on when it is claimed, and In Progress is claimed before Ready.
export async function takeUpStoppedCards(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void> {
  // A card with no type is never picked.
  const cards = ctx.cards.filter(({ id, type }) => type !== null && id !== m.build?.card.id);
  const isUnknownInReady = (c: Card) => c.column === COLUMN.ready && !isHeld(m, c) && !isWithLandingOrUpkeep(o, c);
  for (const card of cards.filter(isUnknownInReady)) {
    await onCard(o, card.ticket, () =>
      unlessGithubFails(o, card, async () => {
        const restored = await restoreCard(o, ctx, card);
        if (restored !== null) await holdOrBlock(o, m, ctx, card, restored);
      }),
    );
  }
  for (const card of cards.filter((one) => isHeld(m, one))) {
    await onCard(o, card.ticket, () => lookAtHeld(o, m, ctx, card));
  }
  await lookAtOneNotHeld(o, m, ctx, cards);
}

// The next poll tries again.
async function unlessGithubFails(o: CycleOptions, card: Card, restore: () => Promise<void>): Promise<void> {
  try {
    await restore();
  } catch (err) {
    if (!(err instanceof HostError)) throw err;
    const what = 'GitHub fails on this card, so temper goes on with the others';
    o.noteOnce(`${card.ticket} watch: note — ${what}: ${firstLine(err)}`);
  }
}

async function lookAtHeld(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<void> {
  const isReady = isToTakeUp(o, m, card);
  const isBlocked = card.column === COLUMN.blocked;
  const stopped = m.stoppedCards.get(card.id);
  const answersBefore = stopped?.answersBefore ?? null;
  const isAnswered =
    (isReady || isBlocked) &&
    answersBefore !== null &&
    answersIn(await ctx.board.comments(card), botId(o), answersBefore).length > 0;
  if (isReady || isAnswered) {
    await moveToInProgress(o, m, ctx, card, isAnswered);
    return;
  }
  await takeBackThatItGoesOn(o, m, ctx, card);
  if (isBlocked && answersBefore === null && stopped?.wayOn !== 'user-moved') {
    await replyToIgnoredAnswer(o, ctx, card, await ctx.board.comments(card));
  }
}

// Landing and upkeep write their own STATUS.
async function takeBackThatItGoesOn(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<void> {
  if (!m.saidToGoOn.has(card.id)) return;
  if (!isWithLandingOrUpkeep(o, card)) {
    if (card.column === COLUMN.inProgress) return;
    const why =
      card.column === COLUMN.blocked ? 'and the card waits for you' : `as the card was moved to ${card.column}`;
    await continueStory(o, ctx.board, card, temperStopped(why));
  }
  m.saidToGoOn.delete(card.id);
}

async function moveToInProgress(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, isAnswered: boolean): Promise<void> {
  const { build } = m;
  const beingBuilt = build === null || build.isFinished() ? null : build.card.ticket;
  // Before STATUS is written, as Kaneo may write it without an answer.
  m.saidToGoOn.add(card.id);
  await continueStory(o, ctx.board, card, goesOnSoon(isAnswered, beingBuilt));
  const why = isAnswered ? 'Going on with your answer' : 'Going on where it stopped';
  if (!(await canStillMove(ctx, card))) return;
  await ctx.board.moveCard(card.id, COLUMN.inProgress, why);
  card.column = COLUMN.inProgress;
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
  const notHeld = cards.filter((c) => c.column === COLUMN.blocked && c.type !== 'initiative' && !isHeld(m, c));
  if (notHeld.length === 0) return;
  const cursor = (m.blockedCursor.get(ctx.projectId) ?? 0) % notHeld.length;
  // First, so that a card that Kaneo fails on does not keep the others from their turn.
  m.blockedCursor.set(ctx.projectId, cursor + 1);
  const card = notHeld[cursor];
  await onCard(o, card.ticket, () => unlessGithubFails(o, card, () => lookAtNotHeld(o, m, ctx, card)));
}

async function lookAtNotHeld(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<void> {
  const comments = await ctx.board.comments(card);
  const place = placeOf(o, card, comments);
  if (isStopUntold(o, place, comments)) {
    const cutOff = await restoreCard(o, ctx, card);
    if (cutOff === null) return;
    return 'stopped' in cutOff ? blockCutOffCard(o, m, ctx, card, cutOff) : holdOrBlock(o, m, ctx, card, cutOff);
  }
  const needsYou = standingNeedsYou(comments, botId(o));
  if (needsYou === null || !asksForAnswer(optionsIn(needsYou))) {
    await replyToIgnoredAnswer(o, ctx, card, comments);
    return;
  }
  const { answersBefore } = waitsFor(o, place, comments);
  if (answersBefore === null || answersIn(comments, botId(o), answersBefore).length === 0) return;
  const restored = await restoreCard(o, ctx, card);
  if (restored !== null) return holdOrBlock(o, m, ctx, card, restored);
  const branch = place?.branch ?? cardNames(card).branch;
  const cannot =
    lostBranch(o, ctx, card, comments) ?? leftToUser('temper has no work of the team to go on from.', branch);
  await holdOrBlock(o, m, ctx, card, { cannot });
}

async function replyToIgnoredAnswer(o: CycleOptions, ctx: Ctx, card: Card, comments: readonly Comment[]) {
  if (isAnswerIgnored(comments, botId(o))) await ctx.board.comment(card.id, ANSWER_CANNOT_HELP);
}

const isHeld = (m: Memo, { id }: Card) => m.stoppedCards.has(id) || m.finishedCards.has(id);

const botId = ({ keys }: CycleOptions): string => keys.botUser()!.id;
