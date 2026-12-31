import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Board, Card } from '../board.ts';
import { readJson, writeJson } from '../watch/json-file.ts';
import type { CycleOptions, Options } from '../watch/types.ts';
import { subTicketsBehind, withEveryDetail } from './core/ticket/split-story.ts';
import { runsTheGates } from './core/ticket/pull-request-story.ts';
import { newStory, type CardStory } from './core/ticket/story.ts';
import { cardTickets } from './card-tickets.ts';
import { failureForTheWatcher } from './failures.ts';
import { roleLabels, type RoleLabels } from './role-labels.ts';
import { reasonOf } from './session-result.ts';
import { redactedStory } from './ticket-writer.ts';

export type CardTicket = RoleLabels & {
  story(): CardStory;
  write(changes: Partial<CardStory>): Promise<void>;
  // For a write that is not made again: the next one also makes its changes.
  keepUnwritten(): void;
  // For a write that Kaneo refused for good: no later one makes its changes.
  dropUnwritten(): void;
  // For what only keeps the ticket up to date: Kaneo refusing it for good is a note. Gives whether it was written.
  tryToWrite(changes: Partial<CardStory>): Promise<boolean>;
  // Leaves the story as it is: a failed write may still have to put its changes on the ticket.
  sayMeanwhile(now: string): Promise<void>;
};

export const storyFile = ({ paths }: Pick<Options, 'paths'>, ticket: string): string =>
  path.join(paths.cards, `${ticket}.story.json`);

export function cardTicket(options: CycleOptions, board: Board, card: Card, begun: CardStory): CardTicket {
  const tickets = cardTickets(options, board, card);
  let story = begun;
  let lastTried = begun;
  let isOnTicket = false;
  // What a write starts from. PROGRESS never goes back to an older step, as a failed write may have put it on the ticket.
  const storyToChange = (): CardStory => ({ ...story, progress: lastTried.progress });

  // The story changes only once the ticket has it, so a change that failed can be made again without adding it twice.
  async function write(changes: Partial<CardStory>): Promise<void> {
    const changed = { ...storyToChange(), ...changes };
    if (isOnTicket && isDeepStrictEqual(changed, story)) return;
    isOnTicket = false;
    lastTried = changed;
    // Before the ticket: after a crash, writing an older story would take away what the ticket has.
    saveStory(options, card.ticket, changed);
    const written = await tickets.write(changed);
    if (written !== changed) saveStory(options, card.ticket, written);
    isOnTicket = subTicketsBehind(written).length === 0;
    story = written;
    lastTried = written;
  }

  return {
    story: () => story,
    write,
    keepUnwritten() {
      story = lastTried;
    },
    dropUnwritten() {
      lastTried = storyToChange();
      saveStory(options, card.ticket, lastTried);
    },
    async tryToWrite(changes) {
      return (await whyRefused(options, card, () => write(changes))) === null;
    },
    async sayMeanwhile(now) {
      isOnTicket = false;
      // After a crash, the claim corrects the ticket from this file.
      saveStory(options, card.ticket, lastTried);
      await tickets.write({ ...storyToChange(), now });
    },
    ...roleLabels(options, board, card, tickets),
  };
}

// Why Kaneo refused the write for good, which is also noted. Null when it was written.
async function whyRefused(options: CycleOptions, card: Card, write: () => Promise<void>): Promise<string | null> {
  try {
    await write();
    return null;
  } catch (err) {
    if (failureForTheWatcher(err) !== null) throw err;
    const reason = reasonOf(err, options);
    options.noteOnce(`${card.ticket} watch: note — its comments are not up to date: ${reason}`);
    return reason;
  }
}

// A story from before temper had one of its parts has nothing in that part.
export function savedStory(options: Options, ticket: string): CardStory | null {
  const saved = readJson<Partial<CardStory> | null>(options, storyFile(options, ticket), null);
  if (saved === null) return null;
  const { subTickets } = saved;
  const ofSubTickets = subTickets === undefined ? {} : { subTickets: withEveryDetail(subTickets) };
  return { ...newStory(options.now()), ...saved, ...ofSubTickets };
}

// Redacted as on the ticket: the watcher that reads the file after a restart may not know the same secrets.
function saveStory(options: Options, ticket: string, story: CardStory): void {
  writeJson(storyFile(options, ticket), redactedStory(story, options.secrets()));
}

// For a finished card on a computer that has no story of it: the first thing that temper says makes new comments.
export function beginStoryAgain(
  options: Options,
  { ticket }: Card,
  base: string,
  known: Pick<CardStory, 'prUrl' | 'progress'>,
): void {
  if (savedStory(options, ticket) !== null) return;
  saveStory(options, ticket, { ...newStory(options.now()), ...runsTheGates(base), ...known });
}

// For a card that no build holds. The ticket goes first: when it fails, the older story puts it back as it was, and all
// of it can be done again. When Kaneo refuses it for good, only the story has it, and this gives why.
export async function writeStopped(
  options: CycleOptions,
  board: Board,
  card: Card,
  changes: Partial<CardStory>,
): Promise<string | null> {
  const story = { ...(savedStory(options, card.ticket) ?? newStory(options.now())), ...changes };
  const refused = await whyRefused(options, card, async () => {
    await cardTickets(options, board, card).write(story);
  });
  saveStory(options, card.ticket, story);
  return refused;
}

// For a card that no build holds. One that the team never built has no story to go on with. Gives whether the ticket
// has all of the story.
export async function continueStory(
  options: CycleOptions,
  board: Board,
  card: Card,
  changes: Partial<CardStory>,
): Promise<boolean> {
  const story = savedStory(options, card.ticket);
  return story === null || (await cardTicket(options, board, card, story).tryToWrite(changes));
}
