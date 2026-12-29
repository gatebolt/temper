import { DASH } from './line-format.ts';
import type { Refusal, TextFormat } from './types.ts';

export const MOST_POINTS = 5; // of a card or a piece

export type SplitPiece = { points: number; name: string; criteria: string[] };

const POINTS = '([1-9]\\d*) points?';
// A name may hold a dash itself; a list of criteria cannot, so the last dash ends the name.
const NAME = '(\\S(?:.*\\S)?)';
const CRITERIA = '(C\\d+(?: *, *C\\d+)*)';

export const SPLIT_PIECE: TextFormat = {
  shape: '<points> points — <name> — C1, C2',
  pattern: new RegExp(`^${POINTS} +${DASH} +${NAME} +${DASH} +${CRITERIA}$`),
};

export function readSplit(items: readonly string[]): SplitPiece[] | Refusal {
  const pieces: SplitPiece[] = [];
  for (const item of items) {
    const match = SPLIT_PIECE.pattern.exec(item);
    if (match === null) return { refused: `a split piece is "${SPLIT_PIECE.shape}": ${item}` };
    const [, points, name, criteria] = match;
    pieces.push({ points: Number(points), name, criteria: criteria.split(',').map((id) => id.trim()) });
  }
  return pieces;
}
