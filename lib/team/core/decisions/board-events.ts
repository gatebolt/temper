import { ATTEMPTS } from '../types.ts';
import { decision, precededBy, wait } from './build-decision.ts';
import { answeredComment, questionOf, roleLabelChanges } from './display.ts';
import { withDecisionKept } from './loop-decisions.ts';
import { blockAsImpossible, nextAction, spikeQuestion } from './next-action.ts';
import { lacksQaFile, nextStep, NO_QA_FILE } from './pipeline.ts';
import { stopRunning } from './stop-session.ts';
import {
  NEW_CARD,
  type CardFacts,
  type Counters,
  type Decision,
  type EventOf,
  type EventSituation,
  type UnreadAnswer,
} from './types.ts';
import { isAlreadyTaken } from './user-moves.ts';
import { asksTheSame } from './waiting-sessions.ts';

const SESSION_IS_RUNNING = 'A session is still running on this card.';
const FAILURES_THAT_LEAVE_ONE_TRY = ATTEMPTS.length - 1;

export function takeUpCard({ facts, counters }: EventSituation<EventOf<'claimed' | 'moved-to-ready'>>): Decision {
  return carryOn(facts, { ...counters, failures: counters.failures.slice(-FAILURES_THAT_LEAVE_ONE_TRY) });
}

export function continueAfterMerge({ facts, counters }: EventSituation<EventOf<'base-merged'>>): Decision {
  return counters.running === null ? nextAction(facts, counters, true) : wait(counters, SESSION_IS_RUNNING);
}

export function takeAnswer({ facts, counters, event }: EventSituation<EventOf<'answered'>>): Decision {
  const { answer, createdAt } = event;
  if (isAlreadyTaken(event, counters.lastAnswerAt)) return wait(counters, 'This answer is already taken.');
  if (isSpikeWaitingForAnswer(facts, counters)) return finishSpike(facts, counters, event);
  const { failures, questions, decidedLoops, faults, landingFailures, investigated } = NEW_CARD;
  const unread: UnreadAnswer = { from: 'user', questions: [...counters.askedUser], answer };
  return carryOn(facts, {
    ...withDecisionKept(counters, unread),
    failures,
    questions,
    decidedLoops,
    faults,
    landingFailures,
    investigated,
    freshFrom: facts.handoffs.length,
    lastAnswerAt: createdAt,
    askedUser: NEW_CARD.askedUser,
    unreadAnswers: [...counters.unreadAnswers, unread],
  });
}

export function parkCard({ facts, counters }: EventSituation<EventOf<'parked'>>): Decision {
  return stopForUser(facts, { ...counters, onHold: true }, 'the user moved the card to Backlog');
}

export function closeCard({ facts, counters }: EventSituation<EventOf<'closed'>>): Decision {
  return stopForUser(facts, { ...counters, closed: true }, 'the user moved the card to Done');
}

function carryOn(facts: CardFacts, before: Counters): Decision {
  if (facts.dependsOnBlocked) return wait(before, 'A card that this one depends on is Blocked.');
  const counters = { ...before, onHold: false };
  if (counters.running !== null) return wait(counters, SESSION_IS_RUNNING);
  return lacksQaFile(facts) ? blockAsImpossible(facts, counters, NO_QA_FILE) : nextAction(facts, counters);
}

function stopForUser(facts: CardFacts, counters: Counters, because: string): Decision {
  const stopped = stopRunning(counters, { because, isStuck: false });
  const before = [...stopped.actions, ...roleLabelChanges(facts, null)];
  return precededBy(before, wait(stopped.counters, `Nothing starts, because ${because}.`));
}

function isSpikeWaitingForAnswer(facts: CardFacts, counters: Counters): boolean {
  const step = nextStep(facts, counters);
  return (
    counters.running === null &&
    step.kind === 'ask-spike' &&
    asksTheSame(counters.askedUser, questionOf(spikeQuestion(step.handoff)))
  );
}

function finishSpike(facts: CardFacts, counters: Counters, { answer, createdAt }: EventOf<'answered'>): Decision {
  const before = [answeredComment('user', 'researcher', answer), ...roleLabelChanges(facts, null)];
  return decision(before, { kind: 'done' }, { ...counters, lastAnswerAt: createdAt, closed: true });
}
