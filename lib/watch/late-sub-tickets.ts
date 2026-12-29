import { continueStory, savedStory } from '../team/card-ticket.ts';
import type { Recorded } from '../team/core/ticket/read-progress.ts';
import { alsoTold, isTold } from '../team/core/ticket/story-changes.ts';
import { tooLateInWords } from '../team/core/ticket/sub-ticket.ts';
import { placeInStory } from '../team/restored-card.ts';
import { KEPT_BY_USER, TO_BE_BUILT } from '../workflow.ts';
import { onCard } from './forbidden.ts';
import { parentOf } from './sub-tickets.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// For a parent that waits for its pull request, as no build is there to say it. Its own files say enough, so Kaneo is
// asked nothing.
export async function sayTooLateForFinished(
  o: CycleOptions,
  m: Memo,
  { board, cards, subTickets }: Ctx,
): Promise<void> {
  for (const subTicket of subTickets.filter(({ column }) => TO_BE_BUILT.has(column))) {
    const parent = parentOf(subTicket, cards);
    if (parent === undefined || KEPT_BY_USER.has(parent.column) || parent.id === m.build?.card.id) continue;
    const story = savedStory(o, parent.ticket);
    const place = placeInStory(o, parent);
    const text = tooLateInWords(subTicket.ticket);
    if (story === null || place?.now.kind !== 'done' || isTold(story, text)) continue;
    if (!isLeftOut(place.events, subTicket.ticket)) continue;
    await onCard(o, parent.ticket, async () => {
      await continueStory(o, board, parent, alsoTold(story, o.now(), [text]));
    });
  }
}

function isLeftOut(events: readonly Recorded[], ticket: string): boolean {
  const moves = events.filter((event) => event.kind === 'piece-moved');
  return moves.findLast((move) => move.ticket === ticket)?.to === 'left-out';
}
