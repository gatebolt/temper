import type { Card } from '../board.ts';
import { COLUMN, epicRollUp, firstStarted } from '../workflow.ts';
import type { Ctx } from './types.ts';

// Land rolls an epic up to Testing after its last story; this catches Spikes and hand moves.
export async function rollUps(ctx: Ctx) {
  for (const epic of ctx.cards.filter((c) => c.type === 'epic')) {
    const children = ctx.cards.filter((c) => c.parentId === epic.id);
    const to = epicRollUp(epic, children);
    if (!to) continue;
    ctx.dirty = true;
    if (to === COLUMN.testing) await ctx.board.moveCard(epic.id, COLUMN.testing, 'Every child card is Done');
    else if (to === COLUMN.done) {
      await ctx.board.moveCard(epic.id, COLUMN.done, 'Every child card is Done; one child, so no whole-flow cycle');
    } else await ctx.board.moveCard(epic.id, to, `Rolled up: #${(firstStarted(children) as Card).number} has started`);
  }
}
