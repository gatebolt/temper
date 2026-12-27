import type { Card } from '../board.ts';
import { blockCutOffCard } from '../team/cut-off-card.ts';
import { holdOrBlock, isToldOfStop, placeOf, restoreCard } from '../team/restored-card.ts';
import { buildQueue, COLUMN } from '../workflow.ts';
import { showOnInitiative } from './building.ts';
import { onCard, unlessGithubFails } from './forbidden.ts';
import { asPicked } from './status.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// For the claim, which must not start any of `notToClaim`: they were cut off, or Kaneo or GitHub failed on them and the
// next poll looks again.
export async function blockCutOffCards(o: CycleOptions, m: Memo, ctx: Ctx, notToClaim: Set<string>): Promise<void> {
  const isUnknown = ({ id, column }: Card) =>
    column === COLUMN.inProgress && !m.stoppedCards.has(id) && !m.finishedCards.has(id);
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
  return !(await isDragged(o, ctx, card)) && restoreAndBlock(o, m, ctx, card);
}

// False when the team has nothing to go on from.
export async function restoreAndBlock(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<boolean> {
  const restored = await restoreCard(o, ctx, card);
  if (restored === null) return false;
  if ('stopped' in restored) await blockCutOffCard(o, m, ctx, card, restored);
  else await holdOrBlock(o, m, ctx, card, restored);
  return true;
}

async function isDragged(o: CycleOptions, ctx: Ctx, card: Card): Promise<boolean> {
  const comments = await ctx.board.comments(card);
  return isToldOfStop(o, comments) && placeOf(o, card, comments)?.now.kind === 'stopped';
}
