import type { Card } from '../board.ts';
import { blockCutOffCard } from '../team/cut-off-card.ts';
import { workAtEnd } from '../team/finished-cards.ts';
import { holdOrBlock, isToldOfStop, placeOf, restoreCard } from '../team/restored-card.ts';
import { buildQueue, COLUMN } from '../workflow.ts';
import { showOnInitiative } from './building.ts';
import { onCard, unlessGithubFails } from './forbidden.ts';
import { holdAgain } from './held-again.ts';
import { asPicked } from './status.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// For the claim, which must not start any of `notToClaim`: they were cut off, or Kaneo or GitHub failed on them and the
// next poll looks again.
export async function blockCutOffCards(o: CycleOptions, m: Memo, ctx: Ctx, notToClaim: Set<string>): Promise<void> {
  const isUnknown = ({ id, column }: Card) =>
    column === COLUMN.inProgress && !m.stoppedCards.has(id) && !m.finishedCards.has(id) && !m.notLookedAt.has(id);
  for (const card of buildQueue(asPicked(o, m, ctx.cards)).filter(isUnknown)) {
    if (o.signal?.aborted) return;
    notToClaim.add(card.id);
    await onCard(o, card.ticket, () =>
      unlessGithubFails(o, card, async () => {
        if (await blockIfCutOff(o, m, ctx, card)) await showOnInitiative(o, m, ctx, card);
        else notToClaim.delete(card.id);
      }),
    );
  }
}

// Gives whether it was. Only the user brings such a card on.
export async function blockIfCutOff(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<boolean> {
  const comments = await ctx.board.comments(card);
  const now = placeOf(o, card, comments)?.now.kind;
  const isDragged = now === 'stopped' && isToldOfStop(o, comments);
  if (isDragged) return false;
  return now === 'done' ? blockUnlessHeldAgain(o, m, ctx, card) : restoreAndBlock(o, m, ctx, card);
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
