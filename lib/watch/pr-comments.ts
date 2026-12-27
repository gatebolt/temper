import type { Card } from '../board.ts';
import { prStore, type PrRecord } from '../prs.ts';
import { commentsToRead } from '../team/core/decisions/comment-round.ts';
import type { WorkForTeam } from '../team/core/decisions/history.ts';
import {
  isPosted,
  newComments,
  openQuestions,
  promisedComments,
  withWaiting,
} from '../team/core/pull-request/new-comments.ts';
import { placeLostReply, readyReply, restartedReply } from '../team/core/pull-request/replies.ts';
import { markIn, type PrReply } from '../team/core/pull-request/reply-mark.ts';
import type { PrComment } from '../team/core/types.ts';
import { takenComments, type FinishedCard } from '../team/finished-cards.ts';
import { queueReply, redactedComments } from '../team/pull-request-replies.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import { isFollowed, type CardSpeaker } from './card-speaker.ts';
import { firstLine } from './text.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

export type PrComments = {
  // True: the card is on its way to the team.
  takeNewComments(card: Card, rec: PrRecord): Promise<boolean>;
  sayPlaceLost(card: Card, rec: PrRecord): void;
};
type Following = { o: CycleOptions; m: Memo; ctx: Ctx; speaker: CardSpeaker };
type PolledConversation = { isReadAlready: boolean; comments(): PrComment[]; noteAsRead(): void };

export function prComments(o: CycleOptions, m: Memo, ctx: Ctx, speaker: CardSpeaker): PrComments {
  const following = { o, m, ctx, speaker };
  return {
    takeNewComments: (card, rec) => takeNewComments(following, card, rec),
    sayPlaceLost: (card, rec) => sayPlaceLost(following, card, rec),
  };
}

async function takeNewComments(following: Following, card: Card, rec: PrRecord): Promise<boolean> {
  const { o, m, speaker } = following;
  if (rec.kind !== 'ticket' || isWithTeamOrUser(following, card)) return false;
  const finished = m.finishedCards.get(card.id);
  const { unread, taken } = commentsSoFar(finished);
  const conversation = conversationOf(following, rec);
  if (unread.length === 0 && conversation.isReadAlready) return false;
  const all = conversation.comments();
  const fresh = redactedComments(newComments(all, taken), o);
  const work = finished === undefined ? null : workFrom([...unread, ...fresh]);
  if (work !== null) return speaker.sendToTeam(card, work);
  if (fresh.length > 0) queueReply(m, card.id, restartedReply(fresh));
  if (rec.phase === 'review') sayReady(following, card, all);
  conversation.noteAsRead();
  return false;
}

// Its comments wait until the card is finished and back in In Progress or In Review.
function isWithTeamOrUser(following: Following, card: Card): boolean {
  return isKnown(following, card) && !(following.m.finishedCards.has(card.id) && isFollowed(card));
}

// None after a restart.
function commentsSoFar(finished: FinishedCard | undefined): { unread: readonly PrComment[]; taken: string[] } {
  const events = finished?.progress.events ?? [];
  return { unread: commentsToRead(events) ?? [], taken: takenComments(events) };
}

function workFrom([first, ...others]: readonly PrComment[]): WorkForTeam | null {
  return first === undefined ? null : { kind: 'commented', comments: [first, ...others] };
}

function sayReady({ o, m }: Following, card: Card, all: readonly PrComment[]): void {
  const promised = promisedComments(all);
  if (promised !== null) queueReply(m, card.id, readyReply(promised, redactedComments(openQuestions(all), o)));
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

function conversationOf({ m, ctx }: Following, { cardId, number }: PrRecord): PolledConversation {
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
