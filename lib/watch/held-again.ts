import type { Card } from '../board.ts';
import { isOwed } from '../team/core/pull-request/new-comments.ts';
import { finishedAgain, type FinishedAgain } from '../team/finished-again.ts';
import { takenSinceRound, workAtEnd, type FinishedCard } from '../team/finished-cards.ts';
import type { Cannot } from '../team/proven-branch.ts';
import { queueReply, replyOfRound } from '../team/pull-request-replies.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// The finished card that temper holds, read back from the card and its branch when temper has ended since. Null when
// there is none to read back.
export async function holdAgain(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<FinishedCard | Cannot | null> {
  const held = m.finishedCards.get(card.id);
  if (held !== undefined) return held;
  const again = await finishedAgain(o, ctx, card);
  if (again === null || 'cannot' in again) return again;
  m.finishedCards.set(card.id, again.finished);
  queueOwedReplies(o, m, card, again);
  keepSeenComments(m, card, again.finished);
  return again.finished;
}

// What waited for GitHub when temper ended was in its memory only.
function queueOwedReplies(o: CycleOptions, m: Memo, card: Card, { finished, said }: FinishedAgain): void {
  const { events } = finished.progress;
  for (const [index, { kind }] of events.entries()) {
    const reply = kind === 'round' ? replyOfRound(o, events.slice(0, index + 1)) : null;
    if (reply !== null && isOwed(said, reply)) queueReply(m, card.id, reply);
  }
}

// Those that the pull request says are read are left out once temper answers them.
function keepSeenComments({ seenComments }: Memo, { id }: Card, { progress: { events } }: FinishedCard): void {
  if (workAtEnd(events)?.kind === 'commented') seenComments.set(id, takenSinceRound(events));
}
