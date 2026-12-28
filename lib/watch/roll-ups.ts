import type { Card } from '../board.ts';
import { COLUMN, epicRollUp, firstStarted } from '../workflow.ts';
import { onCard } from './forbidden.ts';
import type { Ctx, CycleOptions } from './types.ts';

// Land rolls an epic up to Testing after its last story; this catches Spikes and hand moves.
export async function rollUps(o: CycleOptions, ctx: Ctx) {
  for (const epic of ctx.cards.filter((c) => c.type === 'epic')) {
    const children = ctx.cards.filter((c) => c.parentId === epic.id);
    const to = epicRollUp(epic, children);
    if (!to) continue;
    ctx.dirty = true;
    await onCard(o, epic.ticket, () => ctx.board.moveCard(epic.id, to, whyItRollsUp(to, children)));
  }
}

function whyItRollsUp(to: string, children: Card[]): string {
  if (to === COLUMN.testing) return 'Every child card is Done';
  if (to === COLUMN.done) return 'Every child card is Done; one child, so no whole-flow cycle';
  return `Rolled up: #${(firstStarted(children) as Card).number} has started`;
}
