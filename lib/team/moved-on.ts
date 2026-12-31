import { columnName, sameColumn, type Activity, type Board, type Card, type Comment } from '../board.ts';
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

// Where a person last put it, whatever temper did since then. Null when nobody has moved it.
export async function columnByUser({ keys }: CycleOptions, board: Board, cardId: string): Promise<string | null> {
  const botId = keys.botUser()!.id;
  // A move that Kaneo made by itself names no user.
  return columnOfLastMove(board, cardId, ({ userId }) => Boolean(userId) && userId !== botId);
}

// Where temper last put it, wherever a person has moved it since. Null when temper has not moved it.
export async function columnByTemper({ keys }: CycleOptions, board: Board, cardId: string): Promise<string | null> {
  const botId = keys.botUser()!.id;
  return columnOfLastMove(board, cardId, ({ userId }) => userId === botId);
}

// Where the card was before temper moved it, when nobody has moved it since. Null otherwise.
export async function columnBeforeTemper({ keys }: CycleOptions, board: Board, cardId: string): Promise<string | null> {
  const lastMove = await lastMoveOf(board, cardId);
  const oldStatus = lastMove?.eventData?.oldStatus;
  if (oldStatus === undefined || lastMove?.userId !== keys.botUser()!.id) return null;
  return (await namesOfSlugs(board))(oldStatus);
}

async function columnOfLastMove(
  board: Board,
  cardId: string,
  isMover: (move: Activity) => boolean,
): Promise<string | null> {
  const slug = (await movesOf(board, cardId)).findLast(isMover)?.eventData?.newStatus;
  return slug === undefined ? null : (await namesOfSlugs(board))(slug);
}

// The column that the card really came from, when that is not `from`: somebody moved it while temper did.
export async function columnInBetween(
  board: Board,
  cardId: string,
  { from, to }: { from: string; to: string },
): Promise<string | null> {
  const { oldStatus, newStatus } = (await lastMoveOf(board, cardId))?.eventData ?? {};
  if (oldStatus === undefined || newStatus === undefined) return null;
  const nameOf = await namesOfSlugs(board);
  return nameOf(newStatus) === to && nameOf(oldStatus) !== from ? nameOf(oldStatus) : null;
}

async function namesOfSlugs(board: Board): Promise<(slug: string) => string> {
  const columns = await board.columns();
  return (slug) => columnName(columns.find((column) => column.slug === slug)?.name ?? slug);
}

// By Kaneo's clock, as the times of comments are.
export async function lastMoveAt(board: Board, cardId: string): Promise<number> {
  return Date.parse((await lastMoveOf(board, cardId))?.createdAt ?? '') || 0;
}

async function lastMoveOf(board: Board, cardId: string): Promise<Activity | undefined> {
  return (await movesOf(board, cardId)).at(-1);
}

async function movesOf(board: Board, cardId: string): Promise<Activity[]> {
  return (await board.history(cardId))
    .filter(({ type }) => type === 'status_changed')
    .toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}
