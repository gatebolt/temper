import { COLUMN } from '../../../workflow.ts';
import { asPlainText } from '../markdown.ts';
import { GOES_ON_BY_ITSELF, type NeedsYou } from '../ticket/needs-you.ts';
import { FOR_LATER } from './choices.ts';
import type { Progress } from './history.ts';
import { criteriaThatCount, pieceToDrop, piecesInTheWay, piecesOf, type Piece, type PieceToDrop } from './pieces.ts';
import { WAY_ON } from './ways-on.ts';

export type PieceStep =
  | ({ kind: 'drop-piece' } & PieceToDrop)
  // `held` is empty when every piece was taken out, and nothing is left to build.
  | { kind: 'wait-for-sub-ticket'; held: readonly Piece[] };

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
  if (held.length === 0) {
    return {
      happened: 'You took out every sub-ticket that was not finished, so this card has nothing left to build.',
      wayOn: WAY_ON.subTicket,
      choices: [
        {
          want: 'Build a part after all',
          steps: [`Move a sub-ticket back to ${COLUMN.ready}`],
          then: GOES_ON_BY_ITSELF,
        },
        FOR_LATER,
      ],
    };
  }
  const names = held.map((piece) => asPlainText(pieceName(piece))).join(', ');
  return {
    happened: `This card waits for ${held.map(pieceName).join(', ')}, as you moved it to a column where temper builds nothing.`,
    wayOn: WAY_ON.subTicket,
    choices: [
      { want: 'Build that too', steps: [`Move ${names} to ${COLUMN.ready}`], then: GOES_ON_BY_ITSELF },
      {
        want: 'Build this card without it',
        steps: [`Move ${names} to ${COLUMN.backlog} or ${COLUMN.done}`],
        then: 'temper builds this card without it.',
      },
      FOR_LATER,
    ],
  };
}

export function pieceName({ ticket, name }: Pick<Piece, 'ticket' | 'name'>): string {
  return ticket === null ? name : `${ticket} (${name})`;
}
