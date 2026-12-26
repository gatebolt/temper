import type { Card } from '../board.ts';
import type { PrRecord } from '../prs.ts';
import { commentsToRead } from '../team/core/decisions/comment-round.ts';
import { newComments } from '../team/core/pull-request/new-comments.ts';
import type { PrComment } from '../team/core/types.ts';
import { takenComments } from '../team/finished-cards.ts';
import { redactedComments } from '../team/pull-request-replies.ts';
import { isFollowed, type CardSpeaker } from './card-speaker.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// What people say on a card's pull request, and what temper says to them.
export type PrComments = {
  // True: the card is on its way to the team.
  takeNew(card: Card, rec: PrRecord): Promise<boolean>;
};
type Following = { o: CycleOptions; m: Memo; ctx: Ctx; speaker: CardSpeaker };
type Conversation = { isReadAlready: boolean; comments(): PrComment[]; noteAsRead(): void };

export function prComments(o: CycleOptions, m: Memo, ctx: Ctx, speaker: CardSpeaker): PrComments {
  const following = { o, m, ctx, speaker };
  return { takeNew: (card, rec) => takeNew(following, card, rec) };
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
  const fresh = redactedComments(newComments(conversation.comments(), takenComments(events)), o);
  const [first, ...others] = [...unread, ...fresh];
  if (finished !== undefined && first !== undefined) {
    return speaker.sendToTeam(card, { kind: 'commented', comments: [first, ...others] });
  }
  conversation.noteAsRead();
  return false;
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
    comments: () => conversation.comments(number),
    noteAsRead: () => m.conversationsRead.set(cardId, { updatedAt, isReadAgain: isSame }),
  };
}
