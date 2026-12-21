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

// The text of the latest user comment after `since` that starts with `Answer:` and says something.
// Times are compared as instants; an unparseable time is not after anything.
function latestAnswer(card: UserCard, botId: string, since: string): string | null {
  const blockedAt = Date.parse(since);
  const answers = card.comments
    .filter((c) => c.authorId !== botId && Date.parse(c.createdAt) > blockedAt)
    .map((c) => ({ at: Date.parse(c.createdAt), text: c.text.trimStart() }))
    .filter((c) => c.text.startsWith(ANSWER) && c.text.slice(ANSWER.length).trim() !== '')
    .sort((a, b) => a.at - b.at);
  return answers.at(-1)?.text.slice(ANSWER.length).trim() ?? null;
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
