import { atLineStart } from '../parties.ts';
import type { NeedsYou } from '../ticket/needs-you.ts';
import type { Unavailable } from '../why-ended.ts';
import type { CardEvent, Progress, RoundSoFar } from './history.ts';
import { stopped, withDetails } from './stops.ts';

// `waitedFor` is a limit only when Claude said when it resets: a throttle comes without a time, and is not the user's
// usage limit.
export type Wait = { kind: 'wait'; until: number; waitedFor: 'limit' | 'outage' };
export type Trouble = Wait | { kind: 'ask-user'; why: ForTheUser; needs: NeedsYou };
type At = { now: number; triesSoFar: number; errorText: string; branch: string };

const MINUTE = 60_000;
const WAITING_MINUTES = [1, 2, 4, 8, 15];
const AFTER_RESET = MINUTE;
// The longest limit of Claude is that of a week.
const LONGEST_UNTIL_RESET = 8 * 24 * 60 * MINUTE;
export const FOR_THE_USER = {
  login: {
    happened: 'Claude did not accept the sign-in on this machine',
    toPutRight:
      "on the watcher's machine, as the watcher's user, run claude and then /login, or do what the error says",
  },
  billing: {
    happened: "Claude can't be used because of a billing problem",
    toPutRight: 'check the billing of the Claude account',
  },
};
export type ForTheUser = keyof typeof FOR_THE_USER;

// The error is quoted, so it must be redacted already.
export function troubleWith(why: Unavailable, at: At): Trouble {
  switch (why.kind) {
    case 'limit':
      return waitUntil(why.resetsAt, at);
    case 'outage':
      return waitUntil(null, at);
    case 'login':
    case 'billing':
      return { kind: 'ask-user', why: why.kind, needs: askToPutRight(why.kind, at) };
  }
}

function waitUntil(resetsAt: number | null, { now, triesSoFar }: At): Wait {
  const usual = now + (WAITING_MINUTES[triesSoFar] ?? WAITING_MINUTES[WAITING_MINUTES.length - 1]) * MINUTE;
  if (resetsAt === null || resetsAt <= now || resetsAt > now + LONGEST_UNTIL_RESET) {
    return { kind: 'wait', until: usual, waitedFor: 'outage' };
  }
  return { kind: 'wait', until: Math.max(resetsAt + AFTER_RESET, usual), waitedFor: 'limit' };
}

function askToPutRight(kind: ForTheUser, { errorText, branch }: At): NeedsYou {
  const { happened, toPutRight } = FOR_THE_USER[kind];
  const inFull = errorText === '' ? `${happened}.` : withDetails(happened, [errorText]);
  return { ...stopped(inFull, branch, [atLineStart(toPutRight)]), toPutRight };
}

// A long outage would else add a pair to PROGRESS, and a note for the role, at every try.
export function goOnAfterWait({ plan, events }: Progress, soFar: RoundSoFar): Progress {
  const before = hasJustWaited(events, soFar) ? events.slice(0, -2) : events;
  return { plan, events: [...before, { kind: 'stopped', soFar }, { kind: 'claude-back' }] };
}

function hasJustWaited(events: readonly CardEvent[], { startCommit, failedTries }: RoundSoFar): boolean {
  const [stop, back] = events.slice(-2);
  return (
    back?.kind === 'claude-back' &&
    stop.kind === 'stopped' &&
    stop.soFar?.startCommit === startCommit &&
    stop.soFar.failedTries.length === failedTries.length
  );
}
