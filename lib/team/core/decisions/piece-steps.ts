import { COLUMN } from '../../../workflow.ts';
import type { NeedsYou } from '../ticket/needs-you.ts';
import type { Note, TaskRef } from '../types.ts';
import type { Progress } from './history.ts';
import {
  criteriaThatCount,
  pieceOfTask,
  pieceToDrop,
  piecesInTheWay,
  piecesOf,
  type Piece,
  type PieceToDrop,
} from './pieces.ts';
import { WAY_ON } from './ways-on.ts';

export type PieceStep =
  | ({ kind: 'drop-piece' } & PieceToDrop)
  // `held` is empty when every piece was taken out, and nothing is left to build.
  | { kind: 'wait-for-sub-ticket'; held: readonly Piece[] };

const GOES_ON_BY_ITSELF = 'temper then goes on with this card by itself';

// What the user's moves of sub-tickets bring first. Null when the card goes on as any other.
export function pieceStepFirst(progress: Progress): PieceStep | null {
  const toDrop = pieceToDrop(progress);
  if (toDrop !== null) return { kind: 'drop-piece', ...toDrop };
  const held = piecesInTheWay(progress);
  return held.length > 0 || isNothingLeft(progress) ? { kind: 'wait-for-sub-ticket', held } : null;
}

// QA and the Check need a criterion to go by.
function isNothingLeft(progress: Progress): boolean {
  return piecesOf(progress) !== null && criteriaThatCount(progress, []).length === 0;
}

// `held` is shown on the card, so it must be redacted already.
export function subTicketNeeded(held: readonly Piece[]): NeedsYou {
  const leaveForLater = `move this card to ${COLUMN.backlog} to leave it for later.`;
  if (held.length === 0) {
    return {
      happened: 'You took out every sub-ticket that was not finished, so this card has nothing left to build.',
      wayOn: WAY_ON.subTicket,
      options: [`move a sub-ticket back to ${COLUMN.ready}: ${GOES_ON_BY_ITSELF}.`, leaveForLater],
    };
  }
  const names = held.map(pieceName).join(', ');
  return {
    happened: `This card waits for ${names}, as you moved it to a column where temper builds nothing.`,
    wayOn: WAY_ON.subTicket,
    options: [
      `move ${ticketsOf(held)} to ${COLUMN.ready}: ${GOES_ON_BY_ITSELF}.`,
      `move ${ticketsOf(held)} to ${COLUMN.backlog} or ${COLUMN.done}: this card is then built without it.`,
      leaveForLater,
    ],
  };
}

// Where the notes and reports of this step go. Null: to the card itself. Whoever decides or answers something about a
// task works on the piece of that task.
export function subTicketOfWork(
  progress: Progress,
  { task, note }: { task: TaskRef; note: Note | null },
): string | null {
  if (note?.reason === 'plan-piece') return note.ticket;
  const about = task === 'card' && note !== null ? note.about.task : task;
  return pieceOfTask(progress, about)?.ticket ?? null;
}

export function asksForSubTicket(options: string): boolean {
  return options.includes(GOES_ON_BY_ITSELF);
}

export function pieceName({ ticket, name }: Pick<Piece, 'ticket' | 'name'>): string {
  return ticket === null ? name : `${ticket} (${name})`;
}

const ticketsOf = (pieces: readonly Piece[]): string => pieces.map(({ ticket, name }) => ticket ?? name).join(', ');
