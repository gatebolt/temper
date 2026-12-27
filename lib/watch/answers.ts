import { createdAtMs, MARKER, MOVE_MARKER, movedTo, sortByCreated, type Comment } from '../board.ts';
import { NEEDS_YOU } from '../team/core/ticket/needs-you.ts';
import { COLUMN } from '../workflow.ts';

export const ANSWER_CANNOT_HELP = "An answer can't bring this card on. Do what its last NEEDS YOU comment says.";

// Each comment's whole text, by its id.
export type Answers = ReadonlyMap<string, string>;
// `text` is what stands after `Answer:`, and `id` is that of its comment.
export type Answer = { id: string; text: string };

const ANSWER = /^\s*answer:\s*(\S[^]*)$/i;
// The board writes the second one when the card is in Blocked already.
const STARTS_OF_NEEDS_YOU = [`${MOVE_MARKER} Moved to ${COLUMN.blocked}\n\n${NEEDS_YOU}`, `${MARKER} ${NEEDS_YOU}`];

const isNeedsYou = ({ content }: Comment) => STARTS_OF_NEEDS_YOU.some((start) => content.startsWith(start));
const isPlainReply = ({ content }: Comment) => content === `${MARKER} ${ANSWER_CANNOT_HELP}`;
const answerOf = ({ content }: Comment) => ANSWER.exec(content)?.[1].trim();

export function answersNow(comments: readonly Comment[], botId: string): Answers {
  return new Map(answerComments(comments, botId).map(({ id, content }) => [id, content]));
}

// Those that are new or changed since `before`, oldest first.
export function answersIn(comments: readonly Comment[], botId: string, before: Answers): Answer[] {
  const added = answerComments(comments, botId).filter(({ id, content }) => before.get(id) !== content);
  return added.flatMap((comment) => {
    const text = answerOf(comment);
    return text === undefined ? [] : [{ id: comment.id, text }];
  });
}

// Null too when temper has moved the card since.
export function standingNeedsYou(comments: readonly Comment[], botId: string): string | null {
  return standing(comments, botId)?.content ?? null;
}

export function needsYouStandsSince(comments: readonly Comment[], botId: string): number | null {
  const needsYou = standing(comments, botId);
  return needsYou === null ? null : createdAtMs(needsYou);
}

function standing(comments: readonly Comment[], botId: string): Comment | null {
  const saidOrMoved = newestOfBot(comments, botId, (c) => isNeedsYou(c) || movedTo(c.content) !== null);
  return saidOrMoved !== undefined && isNeedsYou(saidOrMoved) ? saidOrMoved : null;
}

// At equal times the answer counts as later.
export function answersBeforeNeedsYou(comments: readonly Comment[], botId: string): Answers {
  const asked = newestOfBot(comments, botId, isNeedsYou);
  const older = asked === undefined ? [] : comments.filter((comment) => createdAtMs(comment) < createdAtMs(asked));
  return answersNow(older, botId);
}

export function isAnswerIgnored(comments: readonly Comment[], botId: string): boolean {
  if (standingNeedsYou(comments, botId) === null) return false;
  const lastSaid = newestOfBot(comments, botId, (c) => isNeedsYou(c) || isPlainReply(c));
  if (lastSaid === undefined) return false;
  // At equal times the answer counts as later: better one reply too many than none.
  return answerComments(comments, botId).some((answer) => createdAtMs(answer) >= createdAtMs(lastSaid));
}

function answerComments(comments: readonly Comment[], botId: string): Comment[] {
  return sortByCreated(comments).filter((c) => c.userId !== botId && answerOf(c) !== undefined);
}

function newestOfBot(
  comments: readonly Comment[],
  botId: string,
  isWanted: (comment: Comment) => boolean,
): Comment | undefined {
  return sortByCreated(comments).findLast((c) => c.userId === botId && isWanted(c));
}
