import { sameColumn, type Activity, type Board, type Card, type Comment } from '../board.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import { progressChangedAt } from './ticket-writer.ts';

// For a card whose PROGRESS says that it stopped: whether somebody, temper too, has moved it to In Progress since then. A
// role writes PROGRESS before it starts, so none was at work after that move.
export async function wasMovedOn(
  o: CycleOptions,
  { board }: Ctx,
  card: Card,
  comments: readonly Comment[],
): Promise<boolean> {
  const stoppedAt = progressChangedAt(comments, o.keys.botUser()!.id);
  if (stoppedAt === null) return false;
  const inProgress = (await board.columns()).find(({ name }) => sameColumn(name, COLUMN.inProgress))?.slug;
  const lastMove = await lastMoveOf(board, card.id);
  if (lastMove === undefined || inProgress === undefined) return false;
  return lastMove.eventData?.newStatus === inProgress && Date.parse(lastMove.createdAt) > stoppedAt;
}

export async function wasLastMovedByTemper({ keys }: CycleOptions, board: Board, cardId: string): Promise<boolean> {
  return (await lastMoveOf(board, cardId))?.userId === keys.botUser()!.id;
}

async function lastMoveOf(board: Board, cardId: string): Promise<Activity | undefined> {
  return (await board.history(cardId))
    .filter(({ type }) => type === 'status_changed')
    .toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .at(-1);
}
