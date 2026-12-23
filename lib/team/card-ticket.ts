import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Board, Card } from '../board.ts';
import { writeJson } from '../watch/json-file.ts';
import type { CycleOptions, Options } from '../watch/types.ts';
import { ROLE_LABEL } from '../workflow.ts';
import type { CardStory } from './core/ticket/story.ts';
import type { Role } from './core/types.ts';
import { failureForTheWatcher } from './failures.ts';
import { reasonOf } from './session-result.ts';
import { ticketWriter } from './ticket-writer.ts';

export type CardTicket = {
  story(): CardStory;
  write(changes: Partial<CardStory>): Promise<void>;
  // For a write that is not made again: the next one also makes its changes.
  keepUnwritten(): void;
  // For what only keeps the ticket up to date: Kaneo refusing it for good is a note. Gives whether it was written.
  tryToWrite(changes: Partial<CardStory>): Promise<boolean>;
  // On the ticket alone: the story's file may hold what a failed write still has to put there.
  sayMeanwhile(now: string): Promise<void>;
  showRole(role: Role): Promise<void>;
  hideRole(): Promise<void>;
};

export const storyFile = ({ paths }: Pick<Options, 'paths'>, ticket: string): string =>
  path.join(paths.cards, `${ticket}.story.json`);

export function cardTicket(options: CycleOptions, board: Board, card: Card, begun: CardStory): CardTicket {
  const writer = ticketWriter(board, card.id, options.secrets);
  let story = begun;
  let lastTried = begun;
  let isOnTicket = false;
  // Set before the label is made, as Kaneo may make it without an answer.
  let labelToRemove: string | null = null;
  let shownRole: Role | null = null;

  // The story changes only once the ticket has it, so a change that failed can be made again without adding it twice.
  async function write(changes: Partial<CardStory>): Promise<void> {
    const changed = { ...story, ...changes };
    if (isOnTicket && isDeepStrictEqual(changed, story)) return;
    isOnTicket = false;
    lastTried = changed;
    // Before the ticket: after a crash, writing an older story would take away what the ticket has.
    writeJson(storyFile(options, card.ticket), changed);
    await writer.write(changed);
    isOnTicket = true;
    story = changed;
  }

  return {
    story: () => story,
    write,
    keepUnwritten() {
      story = lastTried;
    },
    async tryToWrite(changes) {
      try {
        await write(changes);
        return true;
      } catch (err) {
        if (failureForTheWatcher(err) !== null) throw err;
        options.noteOnce(`${card.ticket} watch: note — its comments are not up to date: ${reasonOf(err, options)}`);
        return false;
      }
    },
    async sayMeanwhile(now) {
      isOnTicket = false;
      await writer.write({ ...story, now });
    },
    async showRole(role) {
      if (shownRole === role) return;
      labelToRemove = `${ROLE_LABEL}${role}`;
      await board.label(card.id, labelToRemove);
      shownRole = role;
    },
    async hideRole() {
      if (labelToRemove === null) return;
      shownRole = null;
      try {
        await board.unlabel(card.id, labelToRemove);
        labelToRemove = null;
      } catch (err) {
        if (failureForTheWatcher(err) !== null) throw err;
        const reason = reasonOf(err, options);
        options.noteOnce(`${card.ticket} watch: note — the label ${labelToRemove} is still on the card: ${reason}`);
      }
    },
  };
}
