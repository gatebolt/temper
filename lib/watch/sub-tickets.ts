import type { Board, Card } from '../board.ts';
import { isPieceOf } from '../team/core/ticket/sub-ticket.ts';
import { COLUMN, KEPT_BY_USER, separateSubTickets } from '../workflow.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import type { Ctx, CycleOptions } from './types.ts';

const NOT_FINISHED_IN: readonly string[] = [COLUMN.ready, COLUMN.inProgress];

// The only way that the watcher reads a board, so that no sweep, claim or Block sees a sub-ticket.
export async function cardsOn(board: Board): Promise<Pick<Ctx, 'cards' | 'subTickets'>> {
  return separateSubTickets(await board.listCards());
}

export async function refresh(ctx: Ctx): Promise<void> {
  Object.assign(ctx, await cardsOn(ctx.board));
}

// Those that are not finished go where the user put their parent. A build brings them back with it.
export async function followParents(o: CycleOptions, ctx: Ctx): Promise<void> {
  for (const subTicket of ctx.subTickets.filter(({ column }) => NOT_FINISHED_IN.includes(column))) {
    const parent = ctx.cards.find((card) => isPieceOf(card, subTicket.description));
    if (parent === undefined || !KEPT_BY_USER.has(parent.column)) continue;
    const why = `${parent.ticket} is in ${parent.column}, and this sub-ticket goes with it`;
    await onSubTicket(o, subTicket, () => moveSubTicket(ctx, subTicket, parent.column, why));
  }
}

// What fails is a note, and the next poll tries again: neither the parent nor another card waits for it.
export async function onSubTicket(o: CycleOptions, subTicket: Card, work: () => Promise<void>): Promise<void> {
  await onCard(o, subTicket.ticket, () => unlessItFails(o, subTicket, work));
}

// The user may have moved it since the board was read, and then it stays where they put it.
export async function moveSubTicket({ board }: Ctx, subTicket: Card, to: string, why?: string): Promise<void> {
  if ((await board.columnOf(subTicket.id)) !== subTicket.column) return;
  await board.moveCard(subTicket.id, to, why);
  subTicket.column = to;
}
