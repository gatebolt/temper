import { COLUMN } from '../../../workflow.ts';
import { RESTART_PREFIXES } from '../restart.ts';
import type { Event } from './types.ts';

export type CardOnBoard = {
  column: string;
  labels: readonly string[];
  blockedAt: string | null;
  comments: readonly { authorId: string; text: string; createdAt: string }[];
};

const ANSWER = RESTART_PREFIXES.answer;
const WATCHDOG = 'watchdog';

export const COMMENT_AN_ANSWER = `comment "${ANSWER} ..."`;

export function userEvent(card: CardOnBoard, userId: string): Event | null {
  const move = moveOf(card);
  if (move?.kind === 'closed') return move;
  const answer = latestAnswer(card, userId);
  return answer === null ? move : { kind: 'answered', answer };
}

function latestAnswer({ labels, blockedAt, comments }: CardOnBoard, userId: string): string | null {
  if (blockedAt === null || labels.includes(WATCHDOG)) return null;
  const blockedSince = Date.parse(blockedAt);
  const [latest] = comments
    .filter(({ authorId }) => authorId === userId)
    .map(({ text, createdAt }) => ({ answer: answerIn(text), at: Date.parse(createdAt) }))
    .filter(({ answer, at }) => answer !== '' && at > blockedSince)
    .sort((one, other) => other.at - one.at);
  return latest?.answer ?? null;
}

function answerIn(text: string): string {
  const comment = text.trim();
  return comment.startsWith(ANSWER) ? comment.slice(ANSWER.length).trim() : '';
}

function moveOf({ column }: CardOnBoard): Event | null {
  switch (column) {
    case COLUMN.ready:
      return { kind: 'moved-to-ready' };
    case COLUMN.backlog:
      return { kind: 'parked' };
    case COLUMN.done:
      return { kind: 'closed' };
    default:
      return null;
  }
}
