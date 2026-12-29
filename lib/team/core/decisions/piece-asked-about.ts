import type { Progress } from './history.ts';
import { nextStepIfKnown } from './next-step.ts';
import { subTicketOfWork } from './piece-steps.ts';
import { piecesOf, type Piece } from './pieces.ts';

// The piece that the role which asked last was at work on, so where its report is too. Null when it was on the whole card.
export function pieceAskedAbout(progress: Progress): Piece | null {
  const { plan, events } = progress;
  const askedAt = events.findLastIndex(({ kind }) => kind === 'asked');
  if (askedAt === -1) return null;
  const asker = nextStepIfKnown({ plan, events: events.slice(0, askedAt) });
  if (asker?.kind !== 'run') return null;
  const subTicket = subTicketOfWork(progress, asker);
  return piecesOf(progress)?.find(({ ticket }) => ticket !== null && ticket === subTicket) ?? null;
}
