import type { Board, Card } from '../board.ts';
import { savedStory } from '../team/card-ticket.ts';
import type { PieceState } from '../team/core/decisions/pieces.ts';
import { qaCardOf } from '../team/core/project/tree.ts';
import { isPieceOf, isTextOfSubTicket } from '../team/core/ticket/sub-ticket.ts';
import { columnByUser, columnInBetween } from '../team/moved-on.ts';
import { tryToUnlabel } from '../team/role-labels.ts';
import { COLUMN, KEPT_BY_USER, ROLE_LABEL, separateSubTickets, TO_BE_BUILT } from '../workflow.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// The only way that the watcher reads a board, so that no sweep, claim or Block sees a sub-ticket.
export async function cardsOn(board: Board): Promise<Pick<Ctx, 'cards' | 'subTickets'>> {
  return separateSubTickets(await board.listCards());
}

export async function refresh(ctx: Ctx): Promise<void> {
  Object.assign(ctx, await cardsOn(ctx.board));
}

// Two lists together: each comes in pages, and a card can fall between two of them.
export async function listAgain(ctx: Ctx): Promise<void> {
  const { cards } = ctx;
  await refresh(ctx);
  const listed = new Set(ctx.cards.map(({ id }) => id));
  ctx.cards = [...ctx.cards, ...cards.filter(({ id }) => !listed.has(id))];
}

// One list can lack a card, and a new card that doesn't block the last QA card would leave its tests as they were.
export async function lastQaCardOf(ctx: Ctx, initiative: Card): Promise<Card | null> {
  if (qaCardOf(initiative, ctx.cards) === null) await refresh(ctx);
  return qaCardOf(initiative, ctx.cards);
}

// Its text says it. The link counts when the user changed that line, as they can link it under another card too.
export function parentOf({ description, parentId }: Card, cards: readonly Card[]): Card | undefined {
  return isTextOfSubTicket(description)
    ? cards.find((card) => isPieceOf(card, description))
    : cards.find(({ id }) => id === parentId);
}

// Those that are not finished go where the user put their parent. A build brings them back with it.
export async function followParents(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void> {
  for (const subTicket of ctx.subTickets.filter(({ column }) => TO_BE_BUILT.has(column))) {
    const parent = parentOf(subTicket, ctx.cards);
    if (parent === undefined || !KEPT_BY_USER.has(parent.column)) continue;
    const pieces = savedStory(o, parent.ticket)?.pieces ?? [];
    const state = pieces.find(({ ticket }) => ticket === subTicket.ticket)?.state ?? null;
    await onSubTicket(o, subTicket, async () => {
      if (state === 'done') return followWhenFinished(o, m, ctx, { subTicket, parent });
      m.takenOutByUser.delete(subTicket.id);
      await moveSubTicket(ctx, subTicket, parent.column, whyUnfinishedFollows(parent, state));
    });
  }
}

export type WithParent = { subTicket: Card; parent: Card };

// Unless the user put it there.
async function followWhenFinished(
  o: CycleOptions,
  m: Memo,
  ctx: Ctx,
  { subTicket, parent }: WithParent,
): Promise<void> {
  const asItIs = `${subTicket.id} in ${subTicket.column}, below ${parent.column}`;
  if (m.putThereByUser.has(asItIs)) return;
  if ((await columnByUser(o, ctx.board, subTicket.id)) === subTicket.column) m.putThereByUser.add(asItIs);
  else await moveSubTicket(ctx, subTicket, parent.column, whyItFollows(parent));
}

const whyItFollows = ({ ticket, column }: Card): string =>
  `${ticket} is in ${column}, and this sub-ticket goes with it`;

// `state`: null when temper has no story of the parent.
function whyUnfinishedFollows(parent: Card, state: PieceState | null): string {
  if (state === null || parent.column !== COLUMN.done) return whyItFollows(parent);
  const ifMerged = `If ${parent.ticket} is merged, it needs a card of its own`;
  return `${whyItFollows(parent)}. It was not built, or only in part. ${ifMerged}`;
}

// Those that a role left when temper was killed, or that Kaneo did not take off then.
export async function takeOldRolesOff(o: CycleOptions, m: Memo, { board, subTickets }: Ctx): Promise<void> {
  for (const subTicket of subTickets) {
    const labels = subTicket.labels.filter((label) => label.startsWith(ROLE_LABEL));
    const isBeingBuilt = m.build !== null && parentOf(subTicket, [m.build.card]) !== undefined;
    if (labels.length === 0 || isBeingBuilt) continue;
    await onSubTicket(o, subTicket, async () => {
      for (const label of labels) await tryToUnlabel(o, board, subTicket, label);
    });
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
  const byUser = await columnInBetween(board, subTicket.id, { from: subTicket.column, to });
  if (byUser !== null) await board.moveCard(subTicket.id, byUser, 'You moved it here in the same moment as temper');
  subTicket.column = byUser ?? to;
}
