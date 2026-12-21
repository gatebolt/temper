// What the user does on a Blocked card, as events. Pure: no I/O.
// Only `answer` and `moved` come from here; `resumed` comes from the shell when the pause is cleared.
import { COLUMN } from '../workflow.ts';
import type { Event } from './types.ts';

export type UserCard = {
  column: string;
  labels: string[];
  comments: { authorId: string; text: string; createdAt: string }[];
  movedTo?: { column: string; byUser: boolean };
};

const ANSWER = 'Answer:';
const MOVES: Record<string, 'ready' | 'backlog' | 'done'> = {
  [COLUMN.ready]: 'ready',
  [COLUMN.backlog]: 'backlog',
  [COLUMN.done]: 'done',
};

// The text of the latest user comment after `since` that starts with `Answer:`, else null.
function latestAnswer(card: UserCard, botId: string, since: string): string | null {
  const found = card.comments
    .filter((c) => c.authorId !== botId && c.createdAt > since && c.text.trimStart().startsWith(ANSWER))
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
    .at(-1);
  return found ? found.text.trimStart().slice(ANSWER.length).trim() : null;
}

export function userEvents(card: UserCard, botId: string, since: string): Event[] {
  if (card.labels.includes('watchdog')) return [];
  const userMove = card.movedTo?.byUser ? card.movedTo.column : null;
  const toReady = userMove === COLUMN.ready;
  if (card.column === COLUMN.blocked || toReady) {
    const text = latestAnswer(card, botId, since);
    if (text !== null) return [{ kind: 'answer', text }];
  }
  const to = userMove === null ? undefined : MOVES[userMove];
  return to ? [{ kind: 'moved', to }] : [];
}
