import type { About } from '../types.ts';
import type { Progress } from './history.ts';
import { nextStepIfKnown } from './next-step.ts';
import { pieceOfTask, type Piece } from './pieces.ts';
import type { RoleStep } from './role-step.ts';

type Work = Pick<RoleStep, 'task' | 'note'>;
type PieceOfWork = Pick<Piece, 'ticket' | 'name'>;

// The piece that this step's notes, reports and cost belong to. Null: the card itself. Whoever decides or answers
// something about a piece works on it too, however often the question was passed on.
export function pieceOfWork(progress: Progress, { task, note }: Work): PieceOfWork | null {
  if (note?.reason === 'plan-piece') return note;
  if (task === 'card' && note?.reason === 'question') return pieceOfAsker(progress, note.about);
  return pieceOfTask(progress, task === 'card' && note !== null ? note.about.task : task);
}

// Goes back to the step that asked, each time with only the events before it, so this always ends.
export function pieceOfAsker(progress: Progress, { role, task, round }: About): PieceOfWork | null {
  if (task !== 'card') return pieceOfTask(progress, task);
  const { plan, events } = progress;
  const askedAt = events.findLastIndex(
    (event) =>
      event.kind === 'asked' &&
      event.handoff.role === role &&
      event.handoff.task === task &&
      event.handoff.round === round,
  );
  if (askedAt === -1) return null;
  const before = { plan, events: events.slice(0, askedAt) };
  const asker = nextStepIfKnown(before);
  return asker?.kind === 'run' ? pieceOfWork(before, asker) : null;
}
