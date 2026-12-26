import type { Card, Comment } from '../board.ts';
import { continueStory } from '../team/card-ticket.ts';
import { placeLostByRestart } from '../team/core/decisions/stops.ts';
import { promisesToGoOn } from '../team/core/decisions/ways-on.ts';
import { optionsIn } from '../team/core/ticket/needs-you.ts';
import { goesOnSoon } from '../team/core/ticket/story-changes.ts';
import type { StoppedCard } from '../team/stopped-cards.ts';
import { COLUMN } from '../workflow.ts';
import { ANSWER_CANNOT_HELP, answersIn, isAnswerIgnored, standingNeedsYou } from './answers.ts';
import { block } from './block.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// Only moves the cards: each goes on when it is claimed, and In Progress is claimed before Ready.
export async function takeUpStoppedCards(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void> {
  // A card with no type is never picked.
  const cards = ctx.cards.filter(({ id, type }) => type !== null && id !== m.build?.card.id);
  for (const card of cards) {
    const stopped = m.stoppedCards.get(card.id);
    if (stopped !== undefined) await takeUp(o, m, ctx, card, stopped);
    else if (m.finishedCards.has(card.id) && card.column === COLUMN.blocked) {
      await replyToIgnoredAnswer(o, ctx, card, await ctx.board.comments(card));
    }
  }
  await lookAtOneNotHeld(o, m, ctx, cards);
}

async function takeUp(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, { wayOn }: StoppedCard): Promise<void> {
  const isReady = card.column === COLUMN.ready;
  if (!isReady && card.column !== COLUMN.blocked) return;
  if (wayOn === 'answer') {
    const isAnswered = answersIn(await ctx.board.comments(card), botId(o)).length > 0;
    if (isAnswered || isReady) await moveToInProgress(o, m, ctx, card, isAnswered);
  } else if (isReady) await moveToInProgress(o, m, ctx, card, false);
  else await replyToIgnoredAnswer(o, ctx, card, await ctx.board.comments(card));
}

async function moveToInProgress(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, isAnswered: boolean): Promise<void> {
  const { build } = m;
  const beingBuilt = build === null || build.isFinished() ? null : build.card.ticket;
  await continueStory(o, ctx.board, card, goesOnSoon(isAnswered, beingBuilt));
  const why = isAnswered ? 'Going on with your answer' : 'Going on where it stopped';
  await ctx.board.moveCard(card.id, COLUMN.inProgress, why);
  card.column = COLUMN.inProgress;
}

// One for each poll, to spare Kaneo's rate limit.
async function lookAtOneNotHeld(o: CycleOptions, m: Memo, ctx: Ctx, cards: readonly Card[]): Promise<void> {
  const isHeld = ({ id }: Card) => m.stoppedCards.has(id) || m.finishedCards.has(id);
  const notHeld = cards.filter((c) => c.column === COLUMN.blocked && c.type !== 'initiative' && !isHeld(c));
  if (notHeld.length === 0) return;
  const cursor = (m.blockedCursor.get(ctx.projectId) ?? 0) % notHeld.length;
  // First, so that a card that Kaneo fails on does not keep the others from their turn.
  m.blockedCursor.set(ctx.projectId, cursor + 1);
  const card = notHeld[cursor];
  const comments = await ctx.board.comments(card);
  const needsYou = standingNeedsYou(comments, botId(o));
  if (needsYou !== null && promisesToGoOn(optionsIn(needsYou))) await block(o, ctx, card, placeLostByRestart());
  else await replyToIgnoredAnswer(o, ctx, card, comments);
}

async function replyToIgnoredAnswer(o: CycleOptions, ctx: Ctx, card: Card, comments: readonly Comment[]) {
  if (isAnswerIgnored(comments, botId(o))) await ctx.board.comment(card.id, ANSWER_CANNOT_HELP);
}

const botId = ({ keys }: CycleOptions): string => keys.botUser()!.id;
