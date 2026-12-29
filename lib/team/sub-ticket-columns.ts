import type { Card } from '../board.ts';
import { onCard } from '../watch/forbidden.ts';
import { moveSubTicket, onSubTicket, refresh } from '../watch/sub-tickets.ts';
import type { Ctx } from '../watch/types.ts';
import { COLUMN, TO_BE_BUILT } from '../workflow.ts';
import { roundAtWork, type Build } from './build.ts';
import { piecesOf, type Piece } from './core/decisions/pieces.ts';
import { tooLateInWords } from './core/ticket/sub-ticket.ts';
import { alsoTold, isTold } from './core/ticket/story-changes.ts';
import { columnByTemper, columnByUser } from './moved-on.ts';
import { isTooLate } from './piece-moves.ts';

type PieceWithTicket = Piece & { ticket: string };

const COLUMN_OF: Record<Exclude<Piece['state'], 'held' | 'left-out'>, string> = {
  waiting: COLUMN.ready,
  'being-built': COLUMN.inProgress,
  done: COLUMN.done,
};
const IN_ORDER: readonly string[] = [COLUMN.ready, COLUMN.inProgress, COLUMN.done];
// In any other column, the user put it there.
const PUT_THERE_BY_TEMPER: readonly string[] = [COLUMN.backlog, ...IN_ORDER];

// Puts each sub-ticket in the column of its piece, also when an earlier move was lost.
export async function moveSubTickets(build: Build, ctx: Ctx): Promise<void> {
  const { o, progress, phase, ending } = build;
  if (phase.kind === 'finished' || ending !== null) return;
  const pieces = (piecesOf(progress) ?? []).filter((piece): piece is PieceWithTicket => piece.ticket !== null);
  await sayWhichAreGone(build, ctx, pieces);
  await sayWhichAreTooLate(build, ctx, pieces);
  for (const { ticket, state } of pieces) {
    if (state === 'held' || state === 'left-out') continue;
    const to = COLUMN_OF[state];
    const subTicket = ctx.subTickets.find((one) => one.ticket === ticket);
    if (subTicket === undefined || subTicket.column === to) continue;
    await onSubTicket(o, subTicket, async () => {
      if (await mayMove(build, ctx, subTicket, to)) await moveSubTicket(ctx, subTicket, to);
    });
  }
}

// The user's move stands: temper puts a sub-ticket in Done once, and takes it out of Backlog or Done, or back to Ready,
// only when the user did not put it there.
async function mayMove({ o }: Build, { board }: Ctx, { id, column }: Card, to: string): Promise<boolean> {
  if (!PUT_THERE_BY_TEMPER.includes(column)) return false;
  const goesForward = IN_ORDER.includes(column) && IN_ORDER.indexOf(column) < IN_ORDER.indexOf(to);
  if (goesForward) return to !== COLUMN.done || (await columnByTemper(o, board, id)) !== COLUMN.done;
  return (await columnByUser(o, board, id)) !== column;
}

async function sayWhichAreGone(build: Build, ctx: Ctx, pieces: readonly PieceWithTicket[]): Promise<void> {
  const { o, card, ticket } = build;
  const inWords = (one: string) => `${one} is no longer on the board. temper still builds its part`;
  const isListed = (one: string) => [...ctx.subTickets, ...ctx.cards].some((listed) => listed.ticket === one);
  const unfinished = pieces
    .filter(({ state }) => state === 'waiting' || state === 'being-built')
    .map((piece) => piece.ticket);
  const goneAndNotSaid = () => unfinished.filter((one) => !isListed(one) && !isTold(ticket.story(), inWords(one)));
  if (goneAndNotSaid().length === 0) return;
  await onCard(o, card.ticket, async () => {
    // A listing comes in pages, and a card can fall between two of them.
    await refresh(ctx);
    const gone = goneAndNotSaid();
    if (gone.length > 0) await sayOnce(build, gone.map(inWords));
  });
}

async function sayWhichAreTooLate(build: Build, ctx: Ctx, pieces: readonly PieceWithTicket[]): Promise<void> {
  const { o, card, ticket, progress, phase } = build;
  const isWanted = (one: string) =>
    ctx.subTickets.some((listed) => listed.ticket === one && TO_BE_BUILT.has(listed.column));
  const late = pieces
    .filter((piece) => piece.state === 'left-out' && isWanted(piece.ticket))
    .map((piece) => tooLateInWords(piece.ticket))
    .filter((text) => !isTold(ticket.story(), text));
  if (late.length === 0 || !isTooLate(progress, roundAtWork(phase) !== null)) return;
  await onCard(o, card.ticket, () => sayOnce(build, late));
}

// When Kaneo refuses it for good, it goes with the next write, and is not tried by itself at every poll.
async function sayOnce({ o, ticket }: Build, texts: readonly string[]): Promise<void> {
  if (!(await ticket.tryToWrite(alsoTold(ticket.story(), o.now(), texts)))) ticket.keepUnwritten();
}
