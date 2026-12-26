import type { Card } from '../board.ts';
import { prStore, type PrRecord } from '../prs.ts';
import { commentsToRead } from '../team/core/decisions/comment-round.ts';
import { isPosted, newComments, promisedComments, withWaiting } from '../team/core/pull-request/new-comments.ts';
import { placeLostReply, readyReply, restartedReply } from '../team/core/pull-request/replies.ts';
import { markIn, type PrReply } from '../team/core/pull-request/reply-mark.ts';
import type { PrComment } from '../team/core/types.ts';
import { takenComments } from '../team/finished-cards.ts';
import { queueReply, redactedComments } from '../team/pull-request-replies.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import { isFollowed, type CardSpeaker } from './card-speaker.ts';
import { firstLine } from './text.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// What people say on a card's pull request, and what temper says to them.
export type PrComments = {
  // True: the card is on its way to the team.
  takeNew(card: Card, rec: PrRecord): Promise<boolean>;
  sayPlaceLost(card: Card, rec: PrRecord): void;
};
type Following = { o: CycleOptions; m: Memo; ctx: Ctx; speaker: CardSpeaker };
type Conversation = { isReadAlready: boolean; comments(): PrComment[]; noteAsRead(): void };

export function prComments(o: CycleOptions, m: Memo, ctx: Ctx, speaker: CardSpeaker): PrComments {
  const following = { o, m, ctx, speaker };
  return {
    takeNew: (card, rec) => takeNew(following, card, rec),
    sayPlaceLost: (card, rec) => sayPlaceLost(following, card, rec),
  };
}

async function takeNew(following: Following, card: Card, rec: PrRecord): Promise<boolean> {
  const { o, m, speaker } = following;
  if (rec.kind !== 'ticket') return false;
  const finished = m.finishedCards.get(card.id);
  if (isKnown(following, card) && (finished === undefined || !isFollowed(card))) return false;
  const events = finished?.progress.events ?? [];
  const unread = commentsToRead(events) ?? [];
  const conversation = conversationOf(following, rec);
  if (unread.length === 0 && conversation.isReadAlready) return false;
  const all = conversation.comments();
  const fresh = redactedComments(newComments(all, takenComments(events)), o);
  const [first, ...others] = [...unread, ...fresh];
  if (finished !== undefined && first !== undefined) {
    return speaker.sendToTeam(card, { kind: 'commented', comments: [first, ...others] });
  }
  if (fresh.length > 0) queueReply(m, card.id, restartedReply(fresh));
  const promised = promisedComments(all);
  if (rec.phase === 'review' && promised !== null) queueReply(m, card.id, readyReply(promised));
  conversation.noteAsRead();
  return false;
}

// Landing goes on after a restart with a card that waits for it, so that one is not lost.
function sayPlaceLost(following: Following, card: Card, rec: PrRecord): void {
  const { o, m } = following;
  if (rec.kind !== 'ticket' || rec.phase !== 'building' || card.labels.includes(LABEL.readyToLand)) return;
  if (isKnown(following, card)) return;
  const conversation = conversationOf(following, rec);
  if (conversation.isReadAlready) return;
  const all = conversation.comments();
  const promised = promisedComments(all);
  if (promised !== null) queueReply(m, card.id, placeLostReply(promised));
  const fresh = redactedComments(newComments(all, []), o);
  if (fresh.length > 0) queueReply(m, card.id, restartedReply(fresh));
  conversation.noteAsRead();
}

// A card that has a pull request and that temper does not know was lost by a restart.
function isKnown({ m, speaker }: Following, card: Card): boolean {
  return speaker.isHeld(card) || m.build?.card.id === card.id;
}

function conversationOf({ m, ctx }: Following, { cardId, number }: PrRecord): Conversation {
  const { conversation } = ctx.host;
  // Before the comments, so that one that comes in between is found at the next poll.
  const updatedAt = conversation.updatedAt(number);
  const before = m.conversationsRead.get(cardId);
  const isSame = before?.updatedAt === updatedAt;
  return {
    isReadAlready: isSame && before.isReadAgain,
    comments: () => withWaiting(conversation.comments(number), m.prReplies.get(cardId) ?? []),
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
