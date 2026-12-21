// What the user does on a Blocked card, as events. Pure: no I/O.
import { COLUMN } from '../workflow.ts';
import type { Event } from './types.ts';

export type UserCard = {
  column: string;
  labels: string[];
  comments: { authorId: string; text: string; createdAt: string }[];
};

const ANSWER = 'Answer:';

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
  if (card.column !== COLUMN.blocked) return [];
  const text = latestAnswer(card, botId, since);
  return text === null ? [] : [{ kind: 'answer', text }];
}
