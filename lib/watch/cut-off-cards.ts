import type { Card } from '../board.ts';
import { buildQueue } from '../build-queue.ts';
import { continueStory } from '../team/card-ticket.ts';
import type { RecordedPlace } from '../team/core/ticket/read-progress.ts';
import { goesOnSoon } from '../team/core/ticket/story-changes.ts';
import { blockCutOffCard } from '../team/cut-off-card.ts';
import { workAtEnd } from '../team/finished-cards.ts';
import { wasMovedOn } from '../team/moved-on.ts';
import { holdOrBlock, isToldOfStop, placeOf, restoreCard } from '../team/restored-card.ts';
import { COLUMN } from '../workflow.ts';
import { SAID_BEFORE_START, showOnInitiative, ticketBeingBuilt, whatComesFor } from './building.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import { holdAgain } from './held-again.ts';
import { asPicked } from './status.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// For the claim, which must not start any of `notToClaim`: they were cut off, or Kaneo or GitHub failed on them, before
// this too, and the next poll looks again.
export async function blockCutOffCards(o: CycleOptions, m: Memo, ctx: Ctx, notToClaim: Set<string>): Promise<void> {
  const isUnknown = ({ id, column }: Card) =>
    column === COLUMN.inProgress && !m.stoppedCards.has(id) && !m.finishedCards.has(id) && !notToClaim.has(id);
  for (const card of buildQueue(asPicked(o, m, ctx.cards)).filter(isUnknown)) {
    if (o.signal?.aborted) return;
    notToClaim.add(card.id);
    await onCard(o, card.ticket, () =>
      unlessItFails(o, card, async () => {
        if (await blockIfCutOff(o, m, ctx, card)) await showOnInitiative(o, m, ctx, card);
        else notToClaim.delete(card.id);
      }),
    );
  }
}

// Gives whether it was. Only the user brings such a card on.
export async function blockIfCutOff(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<boolean> {
  const comments = await ctx.board.comments(card);
  const place = placeOf(o, card, comments);
  const now = place?.now.kind;
  const isDragged = now === 'stopped' && isToldOfStop(o, comments);
  if (isDragged) return false;
  if (place !== null && isUnderstood(place)) return blockUnlessHeldToGoOn(o, m, ctx, card);
  if (now === 'stopped' && (await wasMovedOn(o, ctx, card, comments))) return blockUnlessHeldToGoOn(o, m, ctx, card);
  return now === 'done' ? blockUnlessHeldAgain(o, m, ctx, card) : restoreAndBlock(o, m, ctx, card);
}

// The Tech lead has said what the comment of this card asks for, and only temper's own steps are left.
const isUnderstood = ({ events }: RecordedPlace): boolean =>
  events.some((event) => event.kind === 'built-as' && event.type === 'comment') &&
  events.some(({ kind }) => kind === 'round');

// Nothing of the card was cut off: it had not started yet, or its roles were done.
async function blockUnlessHeldToGoOn(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<boolean> {
  const restored = await restoreCard(o, ctx, card);
  if (restored === null) return false;
  if ('stopped' in restored) {
    m.saidToGoOn.add(card.id);
    await continueStory(o, ctx.board, card, goesOnSoon(false, ticketBeingBuilt(m)));
  }
  await holdOrBlock(o, m, ctx, card, restored);
  return 'cannot' in restored;
}

// No role was at work on a finished card, so it goes on by itself.
async function blockUnlessHeldAgain(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<boolean> {
  const finished = await holdAgain(o, m, ctx, card);
  if (finished === null) return restoreAndBlock(o, m, ctx, card);
  if ('cannot' in finished) {
    await holdOrBlock(o, m, ctx, card, finished);
    return true;
  }
  finished.isToFix = workAtEnd(finished.progress.events) !== null;
  m.saidToGoOn.add(card.id);
  // The card is held already, so when Kaneo fails here, tellWhoWaitsNoMore puts STATUS right.
  m.toldToWait.set(card.id, SAID_BEFORE_START);
  await continueStory(o, ctx.board, card, whatComesFor(m, card));
  m.toldToWait.delete(card.id);
  return false;
}

// False when the team has nothing to go on from.
export async function restoreAndBlock(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<boolean> {
  const restored = await restoreCard(o, ctx, card);
  if (restored === null) return false;
  if ('stopped' in restored) await blockCutOffCard(o, m, ctx, card, restored);
  else await holdOrBlock(o, m, ctx, card, restored);
  return true;
}
