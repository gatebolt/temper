import type { Card } from '../board.ts';
import { epicRollUp, firstStarted } from '../team/core/project/roll-up.ts';
import { COLUMN } from '../workflow.ts';
import { onCard } from './forbidden.ts';
import { cardsOn } from './sub-tickets.ts';
import type { Ctx, CycleOptions } from './types.ts';

export async function rollUps(o: CycleOptions, ctx: Ctx) {
  for (const epic of ctx.cards.filter((c) => c.type === 'epic')) {
    const to = epicRollUp(epic, ctx.cards);
    if (to === null) continue;
    ctx.dirty = true;
    await onCard(o, epic.ticket, async () => {
      if (to === COLUMN.done && !(await isDoneInNewList(ctx, epic))) return;
      await ctx.board.moveCard(epic.id, to, whyItRollsUp(to, epic, ctx.cards));
    });
  }
}

// One list can lack the only card that isn't Done, and nothing opens a Done Epic again.
async function isDoneInNewList({ board }: Ctx, { id }: Card): Promise<boolean> {
  const { cards } = await cardsOn(board);
  const epic = cards.find((card) => card.id === id);
  return epic !== undefined && epicRollUp(epic, cards) === COLUMN.done;
}

function whyItRollsUp(to: string, epic: Card, cards: Card[]): string {
  if (to === COLUMN.done) return 'Every card in it is Done';
  const children = cards.filter(({ parentId }) => parentId === epic.id);
  return `Rolled up: #${(firstStarted(children) as Card).number} has started`;
}
