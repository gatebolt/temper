import type { Board, Card } from '../board.ts';
import type { CycleOptions } from '../watch/types.ts';
import { storyOnParent, storyOnSubTicket, subTicketsBehind, withSubTicket } from './core/ticket/split-story.ts';
import type { CardStory } from './core/ticket/story.ts';
import { reasonOf } from './session-result.ts';
import { isKaneoFailure, refusedForGood, ticketWriter, type TicketWriter } from './ticket-writer.ts';

export type CardTickets = {
  // Gives the story with what is on the sub-tickets now.
  write(story: CardStory): Promise<CardStory>;
  // Null when it is not on the board.
  idOf(subTicket: string): Promise<string | null>;
};

// Writes a card's story on the card, and what belongs to its sub-tickets on those.
export function cardTickets(options: CycleOptions, board: Board, card: Pick<Card, 'id' | 'ticket'>): CardTickets {
  const onCard = ticketWriter(board, card.id, options.secrets);
  const ids = new Map<string, string>();
  const writers = new Map<string, TicketWriter>();

  async function idOf(subTicket: string): Promise<string | null> {
    const listed = async () => (await board.listCards()).find(({ ticket }) => ticket === subTicket)?.id;
    // A listing comes in pages, and a card can fall between two of them.
    const id = ids.get(subTicket) ?? (await listed()) ?? (await listed());
    if (id === undefined) return null;
    ids.set(subTicket, id);
    return id;
  }

  // Never throws for a sub-ticket that Kaneo fails on: its parent goes on, and the next write tries it again.
  async function writeSubTicket(story: CardStory, ticket: string): Promise<CardStory> {
    try {
      const id = await idOf(ticket);
      if (id === null) return withSubTicket(story, ticket, { isOnParent: true });
      const writer = writers.get(ticket) ?? ticketWriter(board, id, options.secrets);
      writers.set(ticket, writer);
      await writer.write(storyOnSubTicket(card.ticket, story, ticket));
      return withSubTicket(story, ticket, { isBehind: false });
    } catch (err) {
      if (refusedForGood(err) || (await isGone(ticket))) return withSubTicket(story, ticket, { isOnParent: true });
      if (!isKaneoFailure(err)) throw err;
      options.noteOnce(`${card.ticket} watch: note — ${ticket} is not up to date: ${reasonOf(err, options)}`);
      return story;
    }
  }

  async function isGone(ticket: string): Promise<boolean> {
    const id = ids.get(ticket);
    if (id === undefined) return false;
    try {
      return (await board.columnOf(id)) === null;
    } catch {
      return false;
    }
  }

  return {
    idOf,
    // The parent last: temper goes on from its PROGRESS, and the sub-tickets then have all that led to it.
    async write(story) {
      let written = story;
      for (const ticket of subTicketsBehind(story)) written = await writeSubTicket(written, ticket);
      await onCard.write(storyOnParent(card.ticket, written));
      return written;
    },
  };
}
