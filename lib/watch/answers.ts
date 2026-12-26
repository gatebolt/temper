import { createdAtMs, MARKER, MOVE_MARKER, movedTo, sortByCreated, type Comment } from '../board.ts';
import { offersAnAnswer } from '../team/core/decisions/ways-on.ts';
import { NEEDS_YOU, optionsIn } from '../team/core/ticket/needs-you.ts';
import { COLUMN } from '../workflow.ts';

export const ANSWER_CANNOT_HELP = "An answer can't bring this card on. Do what its last NEEDS YOU comment says.";

const ANSWER = /^\s*answer:\s*(\S[^]*)$/i;
// The board writes the second one when the card is in Blocked already.
const STARTS_OF_NEEDS_YOU = [`${MOVE_MARKER} Moved to ${COLUMN.blocked}\n\n${NEEDS_YOU}`, `${MARKER} ${NEEDS_YOU}`];

const isNeedsYou = ({ content }: Comment) => STARTS_OF_NEEDS_YOU.some((start) => content.startsWith(start));
const isPlainReply = ({ content }: Comment) => content === `${MARKER} ${ANSWER_CANNOT_HELP}`;
const answerOf = ({ content }: Comment) => ANSWER.exec(content)?.[1].trim();

// Those since the last stop that offers an answer, oldest first.
export function answersIn(comments: readonly Comment[], botId: string): string[] {
  const asked = ofBot(comments, botId).filter((c) => isNeedsYou(c) && offersAnAnswer(optionsIn(c.content)));
  const lastStop = asked.findLast((needsYou, index) => !isToldAgain(needsYou, asked[index - 1]));
  if (lastStop === undefined) return [];
  return answersNotBefore(lastStop, comments, botId).flatMap((comment) => answerOf(comment) ?? []);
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

// When Kaneo loses the reply to a NEEDS YOU, the same stop is told again, without a move.
function isToldAgain({ content }: Comment, before: Comment | undefined): boolean {
  return content.startsWith(MARKER) && before !== undefined && textOf(content) === textOf(before.content);
}

const textOf = (needsYou: string) => needsYou.slice(needsYou.indexOf(NEEDS_YOU));

const ofBot = (comments: readonly Comment[], botId: string) =>
  sortByCreated(comments).filter(({ userId }) => userId === botId);

function newestOfBot(
  comments: readonly Comment[],
  botId: string,
  isWanted: (comment: Comment) => boolean,
): Comment | undefined {
  return ofBot(comments, botId).findLast(isWanted);
}

// At equal times the answer counts as later: better to take one early than to lose it.
function answersNotBefore(said: Comment, comments: readonly Comment[], botId: string): Comment[] {
  const since = sortByCreated(comments).filter((comment) => createdAtMs(comment) >= createdAtMs(said));
  return since.filter((comment) => comment.userId !== botId && answerOf(comment) !== undefined);
}
