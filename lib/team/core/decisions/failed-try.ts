import { ATTEMPTS, ROLE_NAMES } from '../types.ts';
import { fromWatcher } from './display.ts';
import { isRefusal, waitingAfter, wasStopped, type Ending } from './how-session-ended.ts';
import { block } from './next-action.ts';
import { pauseOrTakeNextAction, pausedBefore } from './pause-or-next-action.ts';
import { aboutSession } from './session-plans.ts';
import { withSplitRefusedFor } from './split-card.ts';
import type { Blocked, CardFacts, Counters, Decision, Waiting } from './types.ts';
import { COMMENT_AN_ANSWER } from './user-moves.ts';

const MAKE_IT_SMALLER = 'make the card smaller, then move it to Ready';

export function countFailedTry(facts: CardFacts, counters: Counters, ending: Ending): Decision {
  const { result } = ending.event;
  const waiting = waitingAfter(ending);
  const failures = [...counters.failures, waiting.because];
  if (failures.length >= ATTEMPTS.length)
    return pausedBefore(ending, block(facts, { ...counters, failures }, noTriesLeft(ending, failures), waiting));
  const secondTry: Waiting =
    isRefusal(result) && !wasStopped(ending)
      ? { ...waiting, because: result.refused, restartAs: 'handoff-refused' }
      : waiting;
  return pauseOrTakeNextAction(facts, { ...counters, failures, waiting: [...counters.waiting, secondTry] }, ending);
}

export function refuseSplit(facts: CardFacts, before: Counters, ending: Ending): Decision {
  const counters = withSplitRefusedFor(before, ending.session.sessionId);
  return facts.isSplitPiece ? askAboutPiece(facts, counters, ending) : countFailedTry(facts, counters, ending);
}

function askAboutPiece(facts: CardFacts, counters: Counters, ending: Ending): Decision {
  const why =
    'This card is already a piece of a bigger card, so it is not split again, but the Tech lead says it is over 5 points.';
  const options = [MAKE_IT_SMALLER, `${COMMENT_AN_ANSWER} to tell the Tech lead how to plan it in 5 points or less`];
  const waiting: Waiting = { ...waitingAfter(ending), because: why, restartAs: 'handoff-refused' };
  const blocked = fromWatcher(aboutSession(ending.session), [why], options);
  return pausedBefore(ending, block(facts, counters, blocked, waiting));
}

function noTriesLeft({ session, isRefusedSplit }: Ending, failures: readonly string[]): Blocked {
  const name = ROLE_NAMES[session.role];
  const tries = failures.map((cause, at) => `Try ${at + 1}: ${cause === failures[at - 1] ? 'the same' : cause}`);
  return fromWatcher(
    aboutSession(session),
    [`The last ${failures.length} tries of the ${name} failed.`, ...tries],
    isRefusedSplit
      ? [MAKE_IT_SMALLER, `${COMMENT_AN_ANSWER} to say how to split it`]
      : [
          'fix what made it fail, then move the card to Ready',
          `${COMMENT_AN_ANSWER} to tell the ${name} what to do instead`,
        ],
  );
}
