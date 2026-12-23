import path from 'node:path';
import type { Board, Card } from '../board.ts';
import { writeJson } from '../watch/json-file.ts';
import type { Options } from '../watch/types.ts';
import { ROLE_LABEL } from '../workflow.ts';
import type { CardStory } from './core/ticket/story.ts';
import type { Role } from './core/types.ts';
import { failureForTheWatcher } from './failures.ts';
import { reasonOf } from './session-result.ts';
import { ticketWriter } from './ticket-writer.ts';

export type CardTicket = {
  story(): CardStory;
  write(changes: Partial<CardStory>): Promise<void>;
  writeLast(now: string): Promise<void>;
  showRole(role: Role): Promise<void>;
  hideRole(): Promise<void>;
};

export const storyFile = ({ paths }: Pick<Options, 'paths'>, ticket: string): string =>
  path.join(paths.cards, `${ticket}.story.json`);

export function cardTicket(options: Options, board: Board, card: Card, begun: CardStory): CardTicket {
  const writer = ticketWriter(board, card.id, options.secrets);
  let story = begun;
  let shownLabel: string | null = null;

  // The story changes only once the ticket has it, so a change that failed can be made again without adding it twice.
  async function write(changes: Partial<CardStory>): Promise<void> {
    const changed = { ...story, ...changes };
    // Before the ticket: after a crash, writing an older story would take away what the ticket has.
    writeJson(storyFile(options, card.ticket), changed);
    await writer.write(changed);
    story = changed;
  }

  return {
    story: () => story,
    write,
    async writeLast(now) {
      try {
        await write({ now, next: null });
      } catch (err) {
        if (failureForTheWatcher(err) !== null) throw err;
        options.post(`${card.ticket} watch: note — its comments are not up to date: ${reasonOf(err, options)}`);
      }
    },
    async showRole(role) {
      shownLabel = `${ROLE_LABEL}${role}`;
      await board.label(card.id, shownLabel);
    },
    async hideRole() {
      if (shownLabel === null) return;
      await board.unlabel(card.id, shownLabel);
      shownLabel = null;
    },
  };
}
