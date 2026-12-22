import { SPLIT } from '../roles/tech-lead.ts';
import type { DoneHandoff, Handoff } from '../types.ts';
import { precededBy, wait } from './build-decision.ts';
import { isBlocking } from './card-history.ts';
import { progressLabels, roleAtWork, roleComment } from './display.ts';
import { countFailedTry } from './failed-try.ts';
import { endingOf, isHandoff, waitingAfter, type Ending, type SessionEnded } from './how-session-ended.ts';
import { blockWithNoRule, nextAction } from './next-action.ts';
import { pauseAfter, pauseWatcher } from './pause-watcher.ts';
import type { Action, CardFacts, Counters, Decision, EventSituation, Session } from './types.ts';

export function endSession({ facts, counters, event }: EventSituation<SessionEnded>): Decision {
  const { running, looking, stopping } = counters;
  const { sessionId } = event;
  if (running?.sessionId === sessionId)
    return endRunning(facts, withoutSession(counters, sessionId), endingOf(running, event, stopping));
  if (looking?.sessionId === sessionId)
    return blockUnknownEnd(facts, withoutSession(counters, sessionId), looking, 'ended a look at a quiet session');
  return wait(counters, `Session ${sessionId} is not at work on this card, so its end changes nothing.`);
}

export function withoutSession(counters: Counters, sessionId: string): Counters {
  const { running, looking } = counters;
  if (running?.sessionId === sessionId) return { ...counters, running: null, stopping: null };
  return looking?.sessionId === sessionId ? { ...counters, looking: null } : counters;
}

function endRunning(facts: CardFacts, counters: Counters, ending: Ending): Decision {
  const { result } = ending.event;
  const after = { ...counters, limitSaid: ending.pauseCause !== null };
  const decided = isHandoff(result)
    ? afterHandoff(facts, { ...after, failures: [] }, ending, result)
    : afterNoHandoff(facts, after, ending);
  return precededBy(commentOn(facts, ending, counters.limitSaid), decided);
}

function commentOn(facts: CardFacts, ending: Ending, limitSaid: boolean): Action[] {
  const { result, costUsd } = ending.event;
  const how = howToShow(ending, limitSaid);
  if (how === null) return [];
  const summary = isHandoff(result) ? result.summary : null;
  return [{ kind: 'comment', text: roleComment(ending.session, { costUsd, summary, how }, facts.costUsd) }];
}

function howToShow({ event, how, pauseCause }: Ending, limitSaid: boolean): string | null {
  if (pauseCause === null) return how;
  if (!isHandoff(event.result)) return limitSaid ? null : how;
  return limitSaid ? how : `${how}, then ${pauseCause}`;
}

function afterHandoff(facts: CardFacts, counters: Counters, ending: Ending, handoff: Handoff): Decision {
  const { session, how } = ending;
  if (handoff.kind !== 'done' && ending.stopping !== null) return setAsideThenGoOn(facts, counters, ending);
  if (handoff.kind !== 'done') return pausedBefore(ending, blockUnknownEnd(facts, counters, session, how));
  if (handoff.fields[SPLIT.key] !== undefined)
    return pausedBefore(ending, blockUnknownEnd(facts, counters, session, 'split the card'));
  const withResult = { ...facts, handoffs: handoffsWith(facts, handoff) };
  const reviewed = withoutReviewedCardFix(counters, handoff);
  return precededBy(progressLabels(withResult), goOn(withResult, reviewed, ending));
}

function afterNoHandoff(facts: CardFacts, counters: Counters, ending: Ending): Decision {
  const { event, stopping, pauseCause } = ending;
  const wasInterrupted = pauseCause !== null || stopping !== null || event.end.kind === 'stopped';
  if (!wasInterrupted) return countFailedTry(facts, counters, ending);
  return setAsideThenGoOn(facts, counters, ending);
}

function setAsideThenGoOn(facts: CardFacts, counters: Counters, ending: Ending): Decision {
  return goOn(facts, { ...counters, waiting: [...counters.waiting, waitingAfter(ending, counters.failures)] }, ending);
}

function goOn(facts: CardFacts, counters: Counters, ending: Ending): Decision {
  const pause = pauseAfter(ending);
  return pause === null ? nextAction(facts, counters) : pauseWatcher(facts, counters, pause, ending);
}

function pausedBefore(ending: Ending, decided: Decision): Decision {
  const pause = pauseAfter(ending);
  return pause === null ? decided : precededBy([pause], decided);
}

// Main may be merged in before the next card fix, so that fix needs a start of its own.
function withoutReviewedCardFix(counters: Counters, result: DoneHandoff): Counters {
  const isFixReviewed = result.role === 'reviewer' && result.task === 'card' && !isBlocking(result);
  if (!isFixReviewed) return counters;
  const openStarts = Object.entries(counters.taskStarts).filter(([task]) => task !== result.task);
  return { ...counters, taskStarts: Object.fromEntries(openStarts) };
}

function blockUnknownEnd(facts: CardFacts, counters: Counters, session: Session, how: string): Decision {
  const { role, task, round } = session;
  const why = `${roleAtWork(session)} ${how}`;
  return blockWithNoRule(facts, counters, { event: 'session-ended', why, about: { role, task, round } });
}

function handoffsWith({ handoffs }: CardFacts, result: DoneHandoff): CardFacts['handoffs'] {
  const isAdded = handoffs.some(({ sessionId }) => sessionId === result.sessionId);
  return isAdded ? handoffs : [...handoffs, result];
}
