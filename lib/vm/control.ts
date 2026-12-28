import { parseArgs } from 'node:util';
import type { CurrentCard } from '../watch/types.ts';
import type { Vm } from './context.ts';
import { finishing } from './finishing.ts';
import { readMark, writeMark } from './install-mark.ts';
import { lockHolder, runningText } from './lock.ts';
import type { Command } from './main.ts';
import { clearPause, readPause, takePause } from './pause.ts';
import { Cancelled } from './terminal.ts';
import {
  activity,
  disable,
  enable,
  isWatcherUp,
  otherCopy,
  readStatus,
  renewUnit,
  serviceState,
  stateOf,
  unfit,
} from './service.ts';
import type { ServiceState } from './service.ts';
import { leftByEndedWatcher, reportedCard, showStop } from './show-stop.ts';
import { waitingCards } from './waiting-cards.ts';

export const NOT_INSTALLED = 'No watcher is installed on this VM: run temper install.';
export const NOT_RENEWED = "The service file couldn't be renewed";
export const STOPPED = 'The watcher is stopped: temper start switches it back on.';
export const UNTIL_RESUME = 'no new card starts until temper resume';

const takesNothing = (args: string[]) => void parseArgs({ args, options: {} });

// The local time, with its date when that isn't today.
export function localTime(vm: Vm, iso: string) {
  const two = (n: number) => String(n).padStart(2, '0');
  const day = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const time = `${two(at.getHours())}:${two(at.getMinutes())}`;
  return day(at) === day(new Date(vm.now())) ? time : `${day(at)} ${time}`;
}

// A report outlives its watcher, so it names a card at work only while the service runs.
export const currentCard = (vm: Vm, state: ServiceState) =>
  state === 'running' ? (readStatus(vm)?.current ?? null) : null;

// Says which command is at work, if any: it may be replacing what the watcher runs on.
function isBusy(vm: Vm) {
  const holder = lockHolder(vm.home);
  if (holder) vm.err(runningText(holder));
  return holder !== null;
}

// What comes of a card that is cut off, as a sentence without its full stop.
export const afterCutOff = ({ ticket, phase }: CurrentCard) =>
  phase === 'land'
    ? `${ticket}'s pull request is opened once the watcher runs again`
    : `${ticket} goes to Blocked in Kaneo, and is not built again until you act on its NEEDS YOU comment`;

export function pausedNote(vm: Vm): string | null {
  const paused = readPause(vm.home);
  return paused && `Still paused since ${localTime(vm, paused.since)}: ${UNTIL_RESUME}.`;
}

export const pause: Command = {
  name: 'pause',
  summary: 'Finish the current card, then start no new ones. Open PRs are still followed.',
  help: `Usage: temper pause

Finish the current card, then start no new ones. Open PRs are still followed.

The pause lasts until temper resume, also after a reboot. To switch the
watcher off at once, use temper stop.`,
  async run(args, vm) {
    takesNothing(args);
    const state = await serviceState(vm);
    const before = readPause(vm.home);
    if (before?.by === 'user') {
      vm.out(`Already paused since ${localTime(vm, before.since)}: ${UNTIL_RESUME}.`);
    } else {
      takePause(vm.home, 'user', vm.now);
      vm.out(`Paused: ${UNTIL_RESUME}, not even after a reboot.`);
    }
    if (state === 'missing') vm.out(NOT_INSTALLED);
    else if (state === 'stopped') vm.out(STOPPED);
    else {
      const card = currentCard(vm, state);
      vm.out(`${card ? `${card.ticket} is still finishing. ` : ''}Open PRs are still followed.`);
    }
    return 0;
  },
};

export const resume: Command = {
  name: 'resume',
  summary: 'Undo pause: start taking cards again.',
  help: `Usage: temper resume

Undo pause: start taking cards again.

It doesn't switch temper on when it is off: temper start does, and resume says so.`,
  async run(args, vm) {
    takesNothing(args);
    if (isBusy(vm)) return 1;
    const state = await serviceState(vm);
    const wasPaused = readPause(vm.home) !== null;
    if (wasPaused) clearPause(vm.home);
    if (state === 'stopped') vm.out('temper is off. Type: temper start');
    else if (!wasPaused) vm.out('Not paused, so there is nothing to resume.');
    else if (state === 'running') vm.out('Resumed: the watcher takes cards again.');
    else vm.out(`Resumed. ${NOT_INSTALLED}`);
    return 0;
  },
};

export const stop: Command = {
  name: 'stop',
  summary: 'Switch the watcher off now. A card being built is cut off and goes to Blocked.',
  help: `Usage: temper stop

Switch the watcher off now. A card being built is cut off and goes to
Blocked, and is not built again until you act on its NEEDS YOU comment. A pull
request being opened is opened after temper start.

It shows each step once it is done, such as saving the unfinished work, and then
where the card is and how to go on with it. The watcher stays off until temper
start, also after a reboot, and open PRs aren't followed meanwhile. To let the
card finish, use temper pause.`,
  async run(args, vm) {
    takesNothing(args);
    const active = await activity(vm);
    if (active === null) {
      vm.out('No watcher is installed on this VM, so there is nothing to stop.');
      return 0;
    }
    // An install that is cut off has the service off from now on too.
    const mark = readMark(vm.home);
    if (mark) writeMark(vm.home, { ...mark, on: false });
    const aboutCards = await stopsAllTheSame(vm, () => switchOffForGood(finishing(vm), active));
    vm.out('temper is off. It stays off until you type: temper start');
    aboutCards.forEach(vm.out);
    return 0;
  },
};

// Gives what became of the cards. Also when nothing runs, the service is disabled: one that failed is still switched on,
// and would be back after a reboot.
async function switchOffForGood(vm: Vm, active: string): Promise<string[]> {
  if (active === 'activating') {
    const card = reportedCard(vm);
    await disable(vm);
    return leftByEndedWatcher(card, { startsAgain: false });
  }
  const isRunning = isWatcherUp(active);
  if (!isRunning) vm.out(active === 'deactivating' ? 'temper is stopping already.' : 'Already off.');
  return showStop(vm, () => disable(vm), { isRunning, startsAgain: false });
}

// systemd goes on with a stop that it was asked for, whatever becomes of this command.
async function stopsAllTheSame<T>(vm: Vm, stopIt: () => Promise<T>): Promise<T> {
  const say = () => vm.err('temper stops all the same. Ctrl-C once more leaves this command.');
  vm.signal.addEventListener('abort', say);
  try {
    return await stopIt();
  } finally {
    vm.signal.removeEventListener('abort', say);
  }
}

export const start: Command = {
  name: 'start',
  summary: 'Undo stop: switch the watcher back on.',
  help: `Usage: temper start

Undo stop: switch the watcher back on.

It comes back after a reboot too. A paused watcher stays paused: temper resume
ends that. It also puts this version's service file in place, unless the
service runs another copy of temper.

It ends with the cards that wait for you and what each one needs, and names each
board that it couldn't read. It waits up to 30 seconds until the watcher has read
the boards.`,
  async run(args, vm) {
    takesNothing(args);
    if (isBusy(vm)) return 1;
    const active = await activity(vm);
    if (active === null) {
      vm.err(NOT_INSTALLED);
      return 1;
    }
    const problem = unfit(vm.home);
    if (problem) {
      vm.err(problem);
      return 1;
    }
    const other = otherCopy(vm);
    let renewed = false;
    try {
      // The one there can be another version's, as after going back to an older temper.
      if (!other) renewed = await renewUnit(vm);
    } catch (err) {
      if (err instanceof Cancelled) throw err;
      vm.err(`${NOT_RENEWED}: ${(err as Error).message}`);
    }
    await enable(vm);
    if (active === 'activating') {
      vm.out('The watcher ended by itself and systemd is starting it again: temper logs shows why it ended.');
    } else if (stateOf(active) === 'running') {
      vm.out('Already running.');
      if (renewed) vm.out('Its service file was renewed, and counts from its next start.');
    } else vm.out('Started: the watcher is on, and comes back after a reboot.');
    if (other) vm.out(`The service runs another copy of temper: ${other}. temper install moves it to this one.`);
    const paused = pausedNote(vm);
    if (paused) vm.out(paused);
    (await waitingUnlessCancelled(vm)).forEach(vm.out);
    return 0;
  },
};

// Ctrl-C ends only the wait for the boards: the start itself is done.
async function waitingUnlessCancelled(vm: Vm): Promise<string[]> {
  try {
    return await waitingCards(vm);
  } catch (err) {
    if (!(err instanceof Cancelled)) throw err;
    return ['temper is on. temper status shows which cards wait for you.'];
  }
}
