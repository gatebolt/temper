import { unknownCriterionProblem } from './card-criteria.ts';
import { DASH, eitherOf } from './line-parts.ts';
import type { Refusal, TextFormat } from './types.ts';

export const PIECE_POINTS = [1, 2, 3, 5] as const;
export type SplitPiece = { points: (typeof PIECE_POINTS)[number]; name: string; criteria: string[] };

export const FEWEST_PIECES = 2;
export const SPLIT_PIECE_LINE = '<points> points — <name> — C1, C2';
const PIECE = new RegExp(`^(\\d+) points? +${DASH} +(\\S.*?) +${DASH} +([^\\s,]+(?:, *[^\\s,]+)*)$`);
export const SPLIT_PIECE: TextFormat = { shape: SPLIT_PIECE_LINE, pattern: PIECE };

export function readSplit(items: readonly string[], criteria: readonly string[]): SplitPiece[] | Refusal {
  if (items.length < FEWEST_PIECES) return { refused: `give at least ${FEWEST_PIECES} pieces` };
  const pieces: SplitPiece[] = [];
  for (const item of items) {
    const piece = readPiece(item);
    if ('refused' in piece) return piece;
    pieces.push(piece);
  }
  const problem = criteriaProblem(
    pieces.flatMap((piece) => piece.criteria),
    criteria,
  );
  return problem === null ? pieces : { refused: problem };
}

function readPiece(item: string): SplitPiece | Refusal {
  const match = PIECE.exec(item);
  if (!match) return { refused: `a piece is "${SPLIT_PIECE_LINE}": ${item}` };
  const [, written, name, criteria] = match;
  const points = PIECE_POINTS.find((allowed) => String(allowed) === written);
  if (points === undefined) return { refused: `a piece has ${eitherOf(PIECE_POINTS)} points: ${written}` };
  return { points, name, criteria: criteria.split(/, */) };
}

function criteriaProblem(given: readonly string[], onCard: readonly string[]): string | null {
  const unknown = unknownCriterionProblem(given, onCard);
  if (unknown !== null) return unknown;
  const repeated = given.find((id, index) => given.indexOf(id) !== index);
  return repeated === undefined ? null : `${repeated} is given twice: put each criterion in exactly one piece`;
}
