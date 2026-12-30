import type { Card } from '../board.ts';
import { TO_BE_BUILT } from '../workflow.ts';
import { isForbidden, onCard, unlessItFails } from './forbidden.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// A blocker that the list lacks holds its card up, as a list comes in pages and a card can fall between two of them.
// Only one that was deleted or archived holds nothing up.
export async function dropGoneBlockers(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void> {
  const listed = new Set([...ctx.cards, ...ctx.subTickets].map(({ id }) => id));
  for (const id of listed) m.goneBlockers.delete(id);
  for (const card of waitingCards(ctx.cards)) {
    await onCard(o, card.ticket, () =>
      unlessItFails(o, card, async () => {
        const unlisted = card.blockedBy.filter((id) => !listed.has(id) && !m.goneBlockers.has(id));
        for (const id of unlisted) await lookForBlocker(o, m, ctx, card, id);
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

async function lookForBlocker(o: CycleOptions, m: Memo, { board }: Ctx, card: Card, id: string): Promise<void> {
  const place = await board.whereIs(id).catch((err) => {
    // About this blocker alone: the bot has just read the board.
    if (isForbidden(err)) return 'not-shown' as const;
    throw err;
  });
  if (place === 'gone') m.goneBlockers.add(id);
  if (place === 'other-board') noteThatItWaits(o, card, 'a card that it waits for is on another board');
  if (place === 'not-shown') noteThatItWaits(o, card, 'Kaneo does not show the bot a card that it waits for');
}

function noteThatItWaits(o: CycleOptions, { ticket }: Card, why: string): void {
  o.noteOnce(`${ticket} watch: note — ${why}, so temper does not start this one while it is linked`);
}
