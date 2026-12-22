import { ROLE_NAMES } from '../types.ts';
import { decision, wait } from './build-decision.ts';
import { roleLabelChanges } from './display.ts';
import { blockAsImpossible, blockWithNoRule, nextAction } from './next-action.ts';
import { lacksQaFile, nextStep, NO_QA_FILE } from './pipeline.ts';
import type { CardFacts, Counters, Decision, EventOf, EventSituation } from './types.ts';

const SESSION_IS_RUNNING = 'A session is still running on this card.';

export function takeUpCard({ facts, counters }: EventSituation<EventOf<'claimed' | 'moved-to-ready'>>): Decision {
  if (counters.running !== null) return wait(counters, SESSION_IS_RUNNING);
  if (facts.dependsOnBlocked) return wait(counters, 'A card that this one depends on is Blocked.');
  return lacksQaFile(facts) ? blockAsImpossible(facts, counters, NO_QA_FILE) : nextAction(facts, counters);
}

export function continueAfterMerge({ facts, counters }: EventSituation<EventOf<'base-merged'>>): Decision {
  return counters.running === null ? nextAction(facts, counters, true) : wait(counters, SESSION_IS_RUNNING);
}

export function takeAnswer({ facts, counters, event }: EventSituation<EventOf<'answered'>>): Decision {
  if (isSpikeWaitingForAnswer(facts, counters)) return finishSpike(facts, counters, event.answer);
  return blockWithNoRule(facts, counters, { event: event.kind, why: 'no session waits for an answer', about: null });
}

function isSpikeWaitingForAnswer(facts: CardFacts, counters: Counters): boolean {
  return counters.running === null && nextStep(facts, counters).kind === 'ask-spike';
}

function finishSpike(facts: CardFacts, counters: Counters, answer: string): Decision {
  const text = `User answered the ${ROLE_NAMES.researcher}: ${answer}`;
  const before = [{ kind: 'comment', text } as const, ...roleLabelChanges(facts, null)];
  return decision(before, { kind: 'done' }, { ...counters, closed: true });
}
