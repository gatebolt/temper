import type { Card } from '../board.ts';
import { prStore, type PrRecord } from '../prs.ts';
import { commentReaderIn, commentsToRead } from '../team/core/decisions/comment-round.ts';
import { pullRequestNotFollowed } from '../team/core/decisions/stops.ts';
import {
  isPosted,
  newComments,
  openQuestions,
  promisedComments,
  withWaiting,
} from '../team/core/pull-request/new-comments.ts';
import { readyReply } from '../team/core/pull-request/replies.ts';
import { markIn, type PrReply } from '../team/core/pull-request/reply-mark.ts';
import type { PrComment } from '../team/core/types.ts';
import { MOST_COMMENTS, roomForComments, takenComments, type FinishedCard } from '../team/finished-cards.ts';
import { queueReply, redactedComments, replyAfterBlock } from '../team/pull-request-replies.ts';
import { COLUMN } from '../workflow.ts';
import { isFollowed, type CardSpeaker, type Commented } from './card-speaker.ts';
import { unlessItFails } from './forbidden.ts';
import { holdAgain } from './held-again.ts';
import { firstLine } from './text.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// 'sent': the card is on its way to the team. 'blocked': temper cannot go on with it.
export type CommentsTaken = 'sent' | 'blocked' | 'none';
export type PrComments = {
  takeNewComments(card: Card, rec: PrRecord): Promise<CommentsTaken>;
  // For a card that waits for its turn to be built.
  takeMoreComments(card: Card, rec: PrRecord): Promise<void>;
  // Read anew: a comment that nobody took, or a question that nobody answered.
  hasOpenComments(card: Card, rec: PrRecord): boolean;
};
type Following = { o: CycleOptions; m: Memo; ctx: Ctx; speaker: CardSpeaker };
type PolledConversation = { isReadAlready: boolean; comments(): PrComment[]; noteAsRead(): void };

const NOT_TAKEN = 'There are new comments on the pull request, and temper could not give them to the team';

export function prComments(o: CycleOptions, m: Memo, ctx: Ctx, speaker: CardSpeaker): PrComments {
  const following = { o, m, ctx, speaker };
  return {
    takeNewComments: (card, rec) => takeNewComments(following, card, rec),
    takeMoreComments: (card, rec) => takeMoreComments(following, card, rec),
    hasOpenComments: (card, rec) => hasOpenComments(following, card, rec),
  };
}

async function takeNewComments(following: Following, card: Card, rec: PrRecord): Promise<CommentsTaken> {
  const { o, m, speaker } = following;
  if (rec.kind === 'project' || isWithTeamOrUser(m, card)) return 'none';
  const conversation = conversationOf(following, rec);
  const hasUnread = commentsSoFar(m.finishedCards.get(card.id)).unread.length > 0;
  if (!hasUnread && conversation.isReadAlready) return 'none';
  const read = conversation.comments();
  const finished = await finishedCardFor(following, card, rec, read);
  if (finished === 'blocked') return 'blocked';
  const { unread, taken } = commentsSoFar(finished);
  const all = withWaiting(read, m.prReplies.get(card.id) ?? []);
  const fresh = redactedComments(newComments(all, taken), o);
  const work = finished === null ? null : workFrom([...unread, ...fresh.slice(0, roomIn(finished))]);
  if (work !== null) return (await speaker.sendToTeam(card, work)).isSent ? 'sent' : 'none';
  if (fresh.length > 0) {
    o.noteOnce(
      `${card.ticket} watch: note — the comments on ${rec.url} are left alone, as no PROGRESS comment by temper on the card says that it is finished`,
    );
  }
  if (rec.phase === 'review') sayReady(following, card, all);
  conversation.noteAsRead();
  return 'none';
}

async function takeMoreComments(following: Following, card: Card, rec: PrRecord): Promise<void> {
  const { o, m, speaker } = following;
  const finished = m.finishedCards.get(card.id);
  const isWaiting = card.column === COLUMN.inProgress && !isWithTeamOrUser(m, card);
  if (rec.kind === 'project' || !isWaiting || !finished?.isToFix) return;
  const room = roomIn(finished);
  if (room === 0) return;
  let fresh: PrComment[] = [];
  await unlessItFails(o, card, async () => {
    const conversation = conversationOf(following, rec);
    if (conversation.isReadAlready) return;
    fresh = redactedComments(newComments(conversation.comments(), commentsSoFar(finished).taken), o);
    // Those that have no room are read again after the round.
    if (fresh.length <= room) conversation.noteAsRead();
  });
  const work = workFrom(fresh.slice(0, room));
  if (work !== null) await speaker.addComments(card, work);
}

function hasOpenComments({ m, ctx }: Following, { id }: Card, { number }: PrRecord): boolean {
  const all = withWaiting(ctx.host.conversation.comments(number), m.prReplies.get(id) ?? []);
  const { taken } = commentsSoFar(m.finishedCards.get(id));
  return newComments(all, taken).length > 0 || openQuestions(all).length > 0;
}

const roomIn = ({ progress }: FinishedCard): number => roomForComments(progress.events);

// Its comments wait until the card is finished and back in In Progress or In Review.
function isWithTeamOrUser({ build, stoppedCards }: Memo, card: Card): boolean {
  return !isFollowed(card) || build?.card.id === card.id || stoppedCards.has(card.id);
}

// Read back after a restart only when there is something to do on it, as that opens its worktree.
async function finishedCardFor(
  { o, m, ctx, speaker }: Following,
  card: Card,
  { url }: PrRecord,
  read: readonly PrComment[],
): Promise<FinishedCard | 'blocked' | null> {
  const held = m.finishedCards.get(card.id);
  if (held !== undefined) return held;
  const unanswered = workFrom(redactedComments(newComments(read, []), o).slice(0, MOST_COMMENTS));
  if (unanswered === null && promisedComments(read) === null) return null;
  const again = await holdAgain(o, m, ctx, card);
  if (again === null || !('cannot' in again)) return again;
  const { happened } = again.cannot;
  if (unanswered === null) {
    o.noteOnce(`${card.ticket} watch: note — a reply on ${url} may be missing: ${firstLine(happened)}`);
    return null;
  }
  const needs = pullRequestNotFollowed(`${NOT_TAKEN}.\n${happened}`);
  await speaker.block(card, needs);
  replyAfterBlock({ o, m, card }, [unanswered], needs);
  prStore(o.paths.prs).update(card.id, { phase: 'blocked', noneSeen: 0 });
  return 'blocked';
}

function commentsSoFar(finished: FinishedCard | null | undefined): { unread: readonly PrComment[]; taken: string[] } {
  const events = finished?.progress.events ?? [];
  return { unread: commentsToRead(events) ?? [], taken: takenComments(events) };
}

function workFrom([first, ...others]: readonly PrComment[]): Commented | null {
  return first === undefined ? null : { kind: 'commented', comments: [first, ...others] };
}

function sayReady({ o, m }: Following, card: Card, all: readonly PrComment[]): void {
  const promised = promisedComments(all);
  if (promised === null) return;
  const reader = commentReaderIn(m.finishedCards.get(card.id)?.progress.events ?? []);
  queueReply(m, card.id, readyReply(promised, redactedComments(openQuestions(all), o), reader));
}

// `updatedAt` must be from before the comments are read, so that one that comes in between is found at the next poll.
export function conversationOf(
  { m, ctx }: Pick<Following, 'm' | 'ctx'>,
  { cardId, number }: Pick<PrRecord, 'cardId' | 'number'>,
  updatedAt = ctx.host.conversation.updatedAt(number),
): PolledConversation {
  const { conversation } = ctx.host;
  const before = m.conversationsRead.get(cardId);
  const isSame = before?.updatedAt === updatedAt;
  return {
    isReadAlready: isSame && before.isReadAgain,
    comments: () => conversation.comments(number),
    noteAsRead: () => m.conversationsRead.set(cardId, { updatedAt, isReadAgain: isSame }),
  };
}

// Never holds up a build: what GitHub does not take waits for the next poll.
export function postReplies(o: CycleOptions, m: Memo, ctx: Ctx, { cardId, url }: PrRecord): void {
  try {
    const waiting = m.prReplies.get(cardId) ?? [];
    if (waiting.length > 0) postWaiting(o, m, ctx, cardId, waiting);
  } catch (err) {
    o.noteOnce(`watch: note — the replies on ${url} are not posted yet: ${firstLine(err)}`);
  }
}

function postWaiting(o: CycleOptions, m: Memo, ctx: Ctx, cardId: string, waiting: readonly PrReply[]): void {
  // Upkeep has just changed the record, or dropped it as the pull request has ended.
  const rec = prStore(o.paths.prs).get(cardId);
  if (rec === null) {
    m.prReplies.delete(cardId);
    return;
  }
  if (ctx.cards.some(({ id, column }) => id === cardId && column === COLUMN.done)) return;
  const stillTrue = rec.phase === 'review' ? waiting : waiting.filter((reply) => !saysReady(reply));
  keepWaiting(m, cardId, stillTrue);
  if (stillTrue.length === 0) return;
  const { conversation } = ctx.host;
  const posted = conversation.comments(rec.number);
  for (const [index, reply] of stillTrue.entries()) {
    if (!isPosted(posted, reply)) conversation.post(rec.number, reply.text);
    keepWaiting(m, cardId, stillTrue.slice(index + 1));
  }
}

function keepWaiting({ prReplies }: Memo, cardId: string, waiting: readonly PrReply[]): void {
  if (waiting.length === 0) prReplies.delete(cardId);
  else prReplies.set(cardId, [...waiting]);
}

const saysReady = ({ text }: PrReply): boolean => markIn(text)?.moment === 'ready';
