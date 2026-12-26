import { createdAtMs, MARKER, MOVE_MARKER, movedTo, sortByCreated, type Comment } from '../board.ts';
import { NEEDS_YOU } from '../team/core/ticket/needs-you.ts';
import { COLUMN } from '../workflow.ts';

export const ANSWER_CANNOT_HELP = "An answer can't bring this card on. Do what its last NEEDS YOU comment says.";

const ANSWER = /^\s*answer:\s*(\S[^]*)$/i;
// The board writes the second one when the card is in Blocked already.
const STARTS_OF_NEEDS_YOU = [`${MOVE_MARKER} Moved to ${COLUMN.blocked}\n\n${NEEDS_YOU}`, `${MARKER} ${NEEDS_YOU}`];

const isNeedsYou = ({ content }: Comment) => STARTS_OF_NEEDS_YOU.some((start) => content.startsWith(start));
const isPlainReply = ({ content }: Comment) => content === `${MARKER} ${ANSWER_CANNOT_HELP}`;
const answerOf = ({ content }: Comment) => ANSWER.exec(content)?.[1].trim();

// Those since the last NEEDS YOU, oldest first.
export function answersIn(comments: readonly Comment[], botId: string): string[] {
  const needsYou = newestOfBot(comments, botId, isNeedsYou);
  if (needsYou === undefined) return [];
  return answersNotBefore(needsYou, comments, botId).flatMap((comment) => answerOf(comment) ?? []);
}

// Null too when temper has moved the card since.
export function standingNeedsYou(comments: readonly Comment[], botId: string): string | null {
  const saidOrMoved = newestOfBot(comments, botId, (c) => isNeedsYou(c) || movedTo(c.content) !== null);
  return saidOrMoved !== undefined && isNeedsYou(saidOrMoved) ? saidOrMoved.content : null;
}

export function isAnswerIgnored(comments: readonly Comment[], botId: string): boolean {
  if (standingNeedsYou(comments, botId) === null) return false;
  const lastSaid = newestOfBot(comments, botId, (c) => isNeedsYou(c) || isPlainReply(c));
  return lastSaid !== undefined && answersNotBefore(lastSaid, comments, botId).length > 0;
}

function newestOfBot(
  comments: readonly Comment[],
  botId: string,
  isWanted: (comment: Comment) => boolean,
): Comment | undefined {
  return sortByCreated(comments).findLast((comment) => comment.userId === botId && isWanted(comment));
}

// At equal times the answer counts as later: better to take one early than to lose it.
function answersNotBefore(said: Comment, comments: readonly Comment[], botId: string): Comment[] {
  const since = sortByCreated(comments).filter((comment) => createdAtMs(comment) >= createdAtMs(said));
  return since.filter((comment) => comment.userId !== botId && answerOf(comment) !== undefined);
}
