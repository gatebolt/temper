import { needsAnswer } from '../roles/answer.ts';
import { isInvestigation } from '../roles/investigator.ts';
import { SPLIT } from '../roles/tech-lead.ts';
import type { DoneHandoff, Handoff } from '../types.ts';
import { precededBy, wait } from './build-decision.ts';
import { isBlocking } from './card-history.ts';
import { progressLabels, roleAtWork, roleComment } from './display.ts';
import { countFailedTry } from './failed-try.ts';
import { actOnReport, investigate, withoutInvestigation } from './failures.ts';
import { endingOf, isHandoff, waitingAfter, wasStopped, type Ending, type SessionEnded } from './how-session-ended.ts';
import { withoutSettledLoop } from './loop-decisions.ts';
import { blockWithNoRule } from './next-action.ts';
import { pauseOrTakeNextAction, pausedBefore } from './pause-or-next-action.ts';
import { ask, bringAnswer } from './questions.ts';
import { actOnLook } from './quiet-sessions.ts';
import { aboutSession } from './session-plans.ts';
import { stopLook } from './stop-session.ts';
import type { Action, CardFacts, Counters, Decision, EventSituation, Session, TeamSettings } from './types.ts';

export function endSession({ facts, counters, event, settings }: EventSituation<SessionEnded>): Decision {
  const { running, looking, stopping } = counters;
  const { sessionId } = event;
  if (running?.sessionId === sessionId)
    return endRunning(facts, withoutSession(counters, sessionId), endingOf(running, event, stopping), settings);
  if (looking?.sessionId === sessionId)
    return actOnLook(facts, withoutSession(counters, sessionId), endingOf(looking, event, null));
  return wait(counters, `Session ${sessionId} is not at work on this card, so its end changes nothing.`);
}

export function withoutSession(counters: Counters, sessionId: string): Counters {
  const { running, looking } = counters;
  if (running?.sessionId === sessionId) return { ...counters, running: null, stopping: null };
  return looking?.sessionId === sessionId ? { ...counters, looking: null } : counters;
}

function endRunning(facts: CardFacts, before: Counters, ending: Ending, settings: TeamSettings): Decision {
  const { result } = ending.event;
  const { actions, counters } = stopLook(before);
  const after = { ...counters, limitSaid: ending.pauseCause !== null };
  const decided =
    isHandoff(result) && (result.kind === 'done' || !wasStopped(ending))
      ? afterHandoff(facts, { ...after, failures: [] }, ending, result, settings)
      : afterNoHandoff(facts, after, ending);
  return precededBy([...actions, ...commentOn(facts, ending, counters.limitSaid)], decided);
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

function afterHandoff(
  facts: CardFacts,
  counters: Counters,
  ending: Ending,
  handoff: Handoff,
  settings: TeamSettings,
): Decision {
  if (handoff.kind === 'question') return ask(facts, counters, { ending, handoff }, settings);
  if (handoff.kind === 'stuck') return investigate(facts, counters, { ending, handoff });
  if (handoff.fields[SPLIT.key] !== undefined)
    return pausedBefore(ending, blockAsSplit(facts, counters, ending.session));
  return afterDone({ ...facts, handoffs: handoffsWith(facts, handoff) }, counters, ending, handoff);
}

function afterDone(facts: CardFacts, before: Counters, ending: Ending, handoff: DoneHandoff): Decision {
  const reviewed = withoutReviewedCardFix(withoutInvestigation(before, ending.session), handoff);
  const counters = withoutSettledLoop(reviewed, handoff);
  return precededBy(progressLabels(facts), actOnDone(facts, counters, ending, handoff));
}

function actOnDone(facts: CardFacts, counters: Counters, ending: Ending, handoff: DoneHandoff): Decision {
  const { note } = ending.session;
  if (needsAnswer(note)) return bringAnswer(facts, counters, { ending, note, handoff });
  if (isInvestigation(note)) return actOnReport(facts, counters, { ending, note, handoff });
  return pauseOrTakeNextAction(facts, counters, ending);
}

function afterNoHandoff(facts: CardFacts, counters: Counters, ending: Ending): Decision {
  const { stopping, pauseCause } = ending;
  const wasStuck = stopping?.isStuck ?? false;
  const wasInterrupted = pauseCause !== null || (wasStopped(ending) && !wasStuck);
  if (!wasInterrupted) return countFailedTry(facts, counters, ending);
  return pauseOrTakeNextAction(
    facts,
    { ...counters, waiting: [...counters.waiting, waitingAfter(ending, counters.failures)] },
    ending,
  );
}

// Main may be merged in before the next card fix, so that fix needs a start of its own.
function withoutReviewedCardFix(counters: Counters, result: DoneHandoff): Counters {
  const isFixReviewed = result.role === 'reviewer' && result.task === 'card' && !isBlocking(result);
  if (!isFixReviewed) return counters;
  const openStarts = Object.entries(counters.taskStarts).filter(([task]) => task !== result.task);
  return { ...counters, taskStarts: Object.fromEntries(openStarts) };
}

function blockAsSplit(facts: CardFacts, counters: Counters, session: Session): Decision {
  const why = `${roleAtWork(session)} split the card`;
  return blockWithNoRule(facts, counters, { event: 'session-ended', why, about: aboutSession(session) });
}

function handoffsWith({ handoffs }: CardFacts, result: DoneHandoff): CardFacts['handoffs'] {
  const isAdded = handoffs.some(({ sessionId }) => sessionId === result.sessionId);
  return isAdded ? handoffs : [...handoffs, result];
}
