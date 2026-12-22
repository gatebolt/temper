import { COLUMN } from '../../../workflow.ts';
import { RESTART_PREFIXES } from '../restart.ts';
import type { Event, EventOf } from './types.ts';

export type CardOnBoard = {
  column: string;
  labels: readonly string[];
  blockedAt: string | null;
  comments: readonly { authorId: string; text: string; createdAt: string }[];
};

type Answer = Pick<EventOf<'answered'>, 'answer' | 'createdAt'>;

const ANSWER = RESTART_PREFIXES.answer;
const WATCHDOG = 'watchdog';

export const COMMENT_AN_ANSWER = `comment "${ANSWER} ..."`;

export function userEvent(card: CardOnBoard, userId: string, lastAnswerAt: string | null): Event | null {
  const move = moveOf(card);
  if (move?.kind === 'closed') return move;
  const answer = latestAnswer(card, userId);
  return answer === null || isAlreadyTaken(answer, lastAnswerAt) ? move : { kind: 'answered', ...answer };
}

function latestAnswer({ labels, blockedAt, comments }: CardOnBoard, userId: string): Answer | null {
  if (blockedAt === null || labels.includes(WATCHDOG)) return null;
  const [latest] = comments
    .filter(({ authorId }) => authorId === userId)
    .map(({ text, createdAt }) => ({ answer: answerIn(text), createdAt }))
    .filter(({ answer, createdAt }) => answer !== '' && isLater(createdAt, blockedAt))
    .sort((one, other) => Date.parse(other.createdAt) - Date.parse(one.createdAt));
  return latest ?? null;
}

export function isAlreadyTaken({ createdAt }: Answer, lastAnswerAt: string | null): boolean {
  return lastAnswerAt !== null && !isLater(createdAt, lastAnswerAt);
}

function isLater(time: string, than: string): boolean {
  return Date.parse(time) > Date.parse(than);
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
