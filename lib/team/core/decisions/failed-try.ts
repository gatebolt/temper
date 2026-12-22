import { ATTEMPTS, ROLE_NAMES } from '../types.ts';
import { fromWatcher, type Blocked } from './display.ts';
import { isRefusal, waitingAfter, wasStopped, type Ending } from './how-session-ended.ts';
import { block, nextAction } from './next-action.ts';
import type { CardFacts, Counters, Decision, Waiting } from './types.ts';
import { COMMENT_AN_ANSWER } from './user-moves.ts';

export function countFailedTry(facts: CardFacts, counters: Counters, ending: Ending): Decision {
  const { result } = ending.event;
  const waiting = waitingAfter(ending);
  const failures = [...counters.failures, waiting.because];
  if (failures.length >= ATTEMPTS.length)
    return block(facts, { ...counters, failures }, noTriesLeft(waiting, failures), waiting);
  const secondTry: Waiting =
    isRefusal(result) && !wasStopped(ending)
      ? { ...waiting, because: result.refused, restartAs: 'handoff-refused' }
      : waiting;
  return nextAction(facts, { ...counters, failures, waiting: [...counters.waiting, secondTry] });
}

function noTriesLeft({ session: { role, task, round } }: Waiting, failures: readonly string[]): Blocked {
  const name = ROLE_NAMES[role];
  const tries = failures.map((cause, at) => `Try ${at + 1}: ${cause === failures[at - 1] ? 'the same' : cause}`);
  return fromWatcher(
    { role, task, round },
    [`The last ${failures.length} tries of the ${name} failed.`, ...tries],
    [
      'fix what made it fail, then move the card to Ready',
      `${COMMENT_AN_ANSWER} to tell the ${name} what to do instead`,
    ],
  );
}
