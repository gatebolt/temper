import type { Card } from '../board.ts';
import { TO_BE_BUILT } from '../workflow.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// A blocker that the list lacks holds its card up, as a list comes in pages and a card can fall between two of them.
// One that was deleted or archived, or is on another board now, holds nothing up.
export async function dropGoneBlockers(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void> {
  const listed = new Set([...ctx.cards, ...ctx.subTickets].map(({ id }) => id));
  for (const id of listed) m.goneBlockers.delete(id);
  for (const card of waitingCards(ctx.cards)) {
    await onCard(o, card.ticket, () =>
      unlessItFails(o, card, async () => {
        for (const id of card.blockedBy.filter((blocker) => !listed.has(blocker))) await lookForBlocker(m, ctx, id);
      }),
    );
    card.blockedBy = card.blockedBy.filter((id) => !m.goneBlockers.has(id));
  }
}

// With their Epics, whose blockers hold them up too.
function waitingCards(cards: Card[]): Card[] {
  const toBeBuilt = cards.filter(({ column }) => TO_BE_BUILT.has(column));
  const parentIds = new Set(toBeBuilt.map(({ parentId }) => parentId));
  return cards.filter((card) => toBeBuilt.includes(card) || (card.type === 'epic' && parentIds.has(card.id)));
}

async function lookForBlocker(m: Memo, { board }: Ctx, id: string): Promise<void> {
  if (!m.goneBlockers.has(id) && (await board.findCard(id)) === null) m.goneBlockers.add(id);
}
