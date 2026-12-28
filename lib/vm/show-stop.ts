import { readFileSync, statSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { statePaths } from '../paths.ts';
import type { WayOn } from '../team/core/decisions/ways-on.ts';
import { readStopSteps, type CardAtStop, type StopRecord } from '../watch/stop-steps.ts';
import type { CurrentCard } from '../watch/types.ts';
import type { Vm } from './context.ts';
import { readStatus } from './service.ts';

// Real time, as systemd takes real time to stop a service.
const LOOK_MS = 250;

// `startsAgain`: temper itself starts the watcher again, so the user need not.
type Next = { startsAgain: boolean };
type Watcher = { pid: number; since: number };
type SeenCard = { ticket: string; how: CardAtStop | null };

// What the watcher is doing with the card, as a sentence without its full stop.
export const atWork = ({ ticket, phase }: CurrentCard) =>
  phase === 'land' ? `${ticket}'s pull request is being opened` : `${ticket} is being built`;

// Runs `stop`, and prints each step of the watcher that ends once the watcher has done it. Gives what became of the
// cards, for the caller to print after its own line.
export async function showStop(
  vm: Vm,
  stop: () => Promise<void>,
  { isRunning, startsAgain }: Next & { isRunning: boolean },
): Promise<string[]> {
  if (!isRunning) {
    await stop();
    return [];
  }
  const watcher = runningWatcher(vm.home);
  const reported = reportedCard(vm);
  const card = reported !== null && watcher !== null && !isOlder(vm, watcher) ? reported : null;
  const printNew = stepPrinter(vm, card);
  if (card !== null) orNothing(() => vm.out(inBuild(card)));
  let records: StopRecord[] = [];
  const show = () => {
    const [first, ...since] = readStopSteps(vm.home);
    // Else an older watcher wrote it, or one that somebody has started meanwhile.
    if (first?.kind === 'watcher' && first.pid === watcher?.pid) records = since;
    printNew(records);
  };
  const stopping = stop();
  for (let hasEnded = false; !hasEnded;) {
    hasEnded = await Promise.race([stopping.then(() => true), wait(LOOK_MS, false)]);
    orNothing(show);
  }
  if (card === null && reported !== null) return leftByEndedWatcher(reported, { startsAgain });
  return orNothing(() => aboutCards(card, records, { startsAgain })) ?? [];
}

// For the card in a report whose watcher ended before the stop, and could not finish.
export function leftByEndedWatcher(card: CurrentCard | null, { startsAgain }: Next): string[] {
  if (card === null) return [];
  if (card.phase === 'land') return [openedLater(card)];
  return [`temper had ended by itself while ${card.ticket} was being built. ${putsItRight(startsAgain)}`];
}

// What fails in showing the stop must not keep temper from being stopped.
function orNothing<T>(show: () => T): T | null {
  try {
    return show();
  } catch {
    return null;
  }
}

export function reportedCard(vm: Vm): CurrentCard | null {
  const current: Partial<CurrentCard> | null = readStatus(vm)?.current ?? null;
  return current?.ticket ? (current as CurrentCard) : null;
}

function runningWatcher(home: string): Watcher | null {
  const { pid: file } = statePaths(home);
  return orNothing(() => ({ pid: Number(readFileSync(file, 'utf8')), since: statSync(file).mtimeMs }));
}

// A watcher that has just started has not written a report of its own yet.
const isOlder = (vm: Vm, { since }: Watcher) => Date.parse(readStatus(vm)?.updatedAt ?? '') < since;

const inBuild = (card: CurrentCard) => `${atWork(card)}${card.doing ? `: ${card.doing}` : ''}.`;

// A second try to stop the same card repeats lines.
function stepPrinter(vm: Vm, named: CurrentCard | null) {
  const printed = new Set<string>();
  let ticket = named?.ticket ?? '';
  const isNew = (line: string) => !printed.has(line) && printed.add(line);
  if (named !== null && named.phase !== 'land') isNew(`${ticket}:`);
  return (records: readonly StopRecord[]) => {
    for (const record of records) {
      if (record.kind === 'card') {
        ticket = record.ticket;
        if (isNew(`${ticket}:`)) vm.out(`${ticket} is being built: ${record.doing}.`);
      }
      if (record.kind === 'step' && isNew(`${ticket}: ${record.text}`)) vm.out(record.text);
    }
  };
}

function aboutCards(named: CurrentCard | null, records: readonly StopRecord[], { startsAgain }: Next): string[] {
  const cards = cardsIn(records);
  const isOver = records.some(({ kind }) => kind === 'over');
  const landing = named?.phase === 'land' ? [openedLater(named)] : [];
  const left = cards.flatMap(({ ticket, how }) => (how === null ? [] : [leftInWords(ticket, how, startsAgain)]));
  const isNamedLeftOut = named !== null && landing.length === 0 && !cards.some(({ ticket }) => ticket === named.ticket);
  const finished =
    isNamedLeftOut && isOver ? [`temper had finished with ${named.ticket} by then. Its card says how it ended.`] : [];
  const isUnconfirmed = cards.some(({ how }) => how === null) || (isNamedLeftOut && !isOver && cards.length === 0);
  const unconfirmed = isUnconfirmed
    ? [`temper ended before it could confirm the rest. ${putsItRight(startsAgain)}`]
    : [];
  return [...landing, ...finished, ...left, ...unconfirmed];
}

// Of two tries to stop a card, the last one counts.
function cardsIn(records: readonly StopRecord[]): SeenCard[] {
  const cards = new Map<string, CardAtStop | null>();
  for (const record of records) {
    if (record.kind === 'card') cards.set(record.ticket, cards.get(record.ticket) ?? null);
    if (record.kind === 'card-left') cards.set(record.ticket, record.how);
  }
  return [...cards].map(([ticket, how]) => ({ ticket, how }));
}

const openedLater = ({ ticket }: CurrentCard) => `${ticket}'s pull request is opened once temper runs again.`;

const putsItRight = (startsAgain: boolean) =>
  startsAgain ? 'temper puts it right when it runs again.' : 'temper start puts it right.';

const temperThen = (does: string, startsAgain: boolean) =>
  startsAgain ? `temper ${does} when it runs again` : `Type temper start, and temper ${does}`;

const WAYS_ON: Record<WayOn, string> = {
  ready: 'move the card to Ready',
  answer: 'answer its question on the card',
  none: 'do what its NEEDS YOU says',
};

function leftInWords(ticket: string, how: CardAtStop, startsAgain: boolean): string {
  switch (how.kind) {
    case 'blocked': {
      const first = startsAgain ? '' : 'type temper start, then ';
      return `${ticket} is in Blocked. To go on: ${first}${WAYS_ON[how.wayOn]}.`;
    }
    case 'left':
      return `${ticket} is in ${how.column}, where you moved it.`;
    case 'pull-request-ended':
      return `${ticket}'s pull request has ended. ${ticket} is in ${how.column}.`;
    case 'deleted':
      return `${ticket} was deleted from the board.`;
    case 'not-started':
      return `temper had not started ${ticket} yet.`;
    case 'not-told':
      return notToldInWords(ticket, how, startsAgain);
  }
}

function notToldInWords(
  ticket: string,
  { isBegun, isMoveTried, lastSeenIn }: Extract<CardAtStop, { kind: 'not-told' }>,
  startsAgain: boolean,
): string {
  if (lastSeenIn !== null) {
    return `${ticket} was in ${lastSeenIn} when temper last read the board. ${temperThen('looks again', startsAgain)}.`;
  }
  if (!isBegun) {
    const start = temperThen('starts it', startsAgain);
    return `${ticket} still shows In Progress, and nothing was done on it yet. ${start}.`;
  }
  const shows = isMoveTried ? 'may still show' : 'still shows';
  const move = temperThen('moves it to Blocked', startsAgain);
  return `${ticket} ${shows} In Progress. ${move}${startsAgain ? ',' : ''} once it reaches Kaneo.`;
}
