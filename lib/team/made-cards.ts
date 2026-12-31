import type { Activity, Board, Card } from '../board.ts';
import { COLUMN } from '../workflow.ts';

// It ends in Ready.
export type WantedCard = {
  // Finds the card again, by what temper wrote on it and nobody changes.
  isIt: (card: Card) => boolean;
  type: string;
  labels?: readonly string[];
  title: string;
  description: string;
  parent: Pick<Card, 'id'> | null;
  // Waits for the new card.
  blocks: Card | null;
  // When the card that waits is Done, it has its turn again, and says so with this link of the new card. Null: it stays
  // Done.
  reopensDone: ((made: Card) => string) | null;
};

// Kaneo may have failed while the card was made. One that the user changed can look the same: see `isInPlace`.
export const mayBeHalfMade = ({ type, parentId, column }: Card): boolean =>
  type === null || parentId === null || column === COLUMN.backlog;

// Once temper has moved it, all of it is there, and what the user changes from then on stays.
export async function isInPlace(board: Board, { id }: Card): Promise<boolean> {
  return isMovedByItsMaker(await board.history(id));
}

// Each step looks before it writes, so that after a failure or a lost answer the next call does only the rest.
export async function makeCardOnce(board: Board, wanted: WantedCard): Promise<Card> {
  const { labels = [], type, parent, blocks, reopensDone } = wanted;
  const { card, blockedBy } = await foundOrMade(board, wanted);
  const history = await board.history(card.id);
  if (isMovedByItsMaker(history)) return card;
  if (card.type === null) {
    for (const label of [...labels, `type:${type}`]) await board.label(card.id, label);
  }
  if (parent !== null && card.parentId === null) await board.link(parent.id, card.id, 'subtask');
  if (blocks !== null && !blockedBy.includes(card.id)) await board.link(card.id, blocks.id, 'blocks');
  // By the user, while it was half made.
  if (history.some(isMove)) return card;
  if (blocks !== null && reopensDone !== null) await reopenIfDone(board, blocks, reopensDone(card));
  // Last, so that it never starts without its links.
  await board.moveCard(card.id, COLUMN.ready);
  return card;
}

async function reopenIfDone(board: Board, blocked: Card, link: string): Promise<void> {
  if ((await board.columnOf(blocked.id)) !== COLUMN.done) return;
  const why = `${link} changes the project, so its tests run again after it`;
  await board.moveCard(blocked.id, COLUMN.ready, why);
}

const isMove = ({ type }: Activity): boolean => type === 'status_changed';

function isMovedByItsMaker(history: readonly Activity[]): boolean {
  const maker = history.find(({ type }) => type === 'created')?.userId;
  return history.some((entry) => isMove(entry) && entry.userId === maker);
}

// `blockedBy`: what the card that is to wait for it waits for already.
async function foundOrMade(
  board: Board,
  { isIt, title, description, blocks }: WantedCard,
): Promise<{ card: Card; blockedBy: readonly string[] }> {
  let cards = await board.listCards();
  // A listing comes in pages, and a card can fall between two of them.
  if (!cards.some(isIt)) cards = await board.listCards();
  let card = cards.find(isIt);
  if (card === undefined) {
    const { id } = await board.createTask({ title, description, column: COLUMN.backlog });
    card = await board.getCard(id);
  }
  return { card, blockedBy: cards.find(({ id }) => id === blocks?.id)?.blockedBy ?? [] };
}
