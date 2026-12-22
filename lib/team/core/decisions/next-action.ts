import { itemsOf } from '../handoff-lines.ts';
import { valueOrListLines } from '../line-parts.ts';
import type { About, DoneHandoff, Restart } from '../types.ts';
import { decision, precededBy, wait } from './build-decision.ts';
import {
  blockedFrom,
  blockedText,
  dollars,
  fromWatcher,
  questionOf,
  reviewRecord,
  roleLabelChanges,
} from './display.ts';
import { escalate } from './escalate.ts';
import { decisionsFor, notYetGiven } from './loop-decisions.ts';
import { nextStep, type Obstacle } from './pipeline.ts';
import { aboutSession } from './session-plans.ts';
import { stopRunning } from './stop-session.ts';
import type { Action, Blocked, CardFacts, Counters, Decision, Session, SessionPlan, Waiting } from './types.ts';
import { COMMENT_AN_ANSWER } from './user-moves.ts';
import {
  answersFor,
  firstStartAfterAnswer,
  isKeptFor,
  planAgain,
  withFaultsLast,
  withoutDocsOnlyTeam,
} from './waiting-sessions.ts';

export function start(
  facts: CardFacts,
  counters: Counters,
  plan: SessionPlan,
  actions: readonly Action[] = [],
): Decision {
  const limit = reachedCostLimit(facts);
  if (limit !== null) return precededBy(actions, blockAtCostLimit(facts, counters, plan, limit));
  const session = { ...plan, restarts: restartsFor(plan, counters), sessionId: facts.freshSessionId };
  return decision(
    [...actions, ...roleLabelChanges(facts, plan.role)],
    { kind: 'start', session },
    {
      ...counters,
      running: session,
      unreadAnswers: [],
      answersForLater: counters.answersForLater.filter((answer) => !isKeptFor(answer, plan)),
      looksWithoutProgress: 0,
      lastLook: null,
      taskStarts: taskStartsWith(facts, counters, plan),
    },
  );
}

export function startLook(facts: CardFacts, counters: Counters, lookedAt: Session, plan: SessionPlan): Decision {
  const limit = reachedCostLimit(facts);
  if (limit !== null) return blockAtCostLimit(facts, counters, lookedAt, limit);
  const session = { ...plan, sessionId: facts.freshSessionId };
  return decision([], { kind: 'start', session }, { ...counters, looking: session });
}

function restartsFor(plan: SessionPlan, counters: Counters): Restart[] {
  const kept = counters.answersForLater.filter((answer) => isKeptFor(answer, plan));
  const own = [...plan.restarts, ...answersFor(plan, notYetGiven(kept, plan.restarts))];
  const given = [...own, ...answersFor(plan, notYetGiven(counters.unreadAnswers, own))];
  return withFaultsLast([...answersFor(plan, notYetGiven(decisionsFor(plan, counters), given)), ...given]);
}

export function block(facts: CardFacts, counters: Counters, blocked: Blocked, resume: Waiting | null): Decision {
  const waiting = resume === null ? counters.waiting : [...counters.waiting, resume];
  if (counters.onHold)
    return stayOnHold(facts, { ...counters, waiting, owedToUser: withNote(counters.owedToUser, blocked) });
  const stopped = stopRunning(
    { ...counters, waiting, askedUser: questionOf(blocked), onHold: true },
    { because: 'the card was Blocked', isStuck: false },
  );
  return decision(
    [...stopped.actions, ...roleLabelChanges(facts, null)],
    { kind: 'block', text: blockedText(blocked) },
    stopped.counters,
  );
}

function withNote(owed: readonly Blocked[], blocked: Blocked): readonly Blocked[] {
  const text = blockedText(blocked);
  return owed.some((note) => blockedText(note) === text) ? owed : [...owed, blocked];
}

function stayOnHold(facts: CardFacts, counters: Counters): Decision {
  return precededBy(roleLabelChanges(facts, null), wait(counters, 'The card is on hold for the user.'));
}

export function nextAction(facts: CardFacts, before: Counters, baseMerged = false): Decision {
  if (before.onHold) return stayOnHold(facts, before);
  const [owed, ...owedToUser] = before.owedToUser;
  if (owed !== undefined) return block(facts, { ...before, owedToUser }, owed, null);
  const counters = withoutDocsOnlyTeam(facts, before);
  const lastToWait = counters.waiting.at(-1);
  if (lastToWait !== undefined) return resume(facts, counters, lastToWait);
  const step = nextStep(facts, counters, baseMerged);
  switch (step.kind) {
    case 'run':
      return escalateOrStart(facts, counters, step.plan);
    case 'merge-base':
      return decision(roleLabelChanges(facts, null), { kind: 'merge-base' }, counters);
    case 'land':
      return withAnswersSetAside(counters, (after) =>
        decision(
          roleLabelChanges(facts, null),
          { kind: 'ready-to-land', reviewRecord: reviewRecord(facts.handoffs) },
          after,
        ),
      );
    case 'ask-spike':
      return withAnswersSetAside(counters, (after) => askSpike(facts, after, step.handoff));
    case 'impossible':
      return blockAsImpossible(facts, counters, step, step.resume);
  }
}

function escalateOrStart(facts: CardFacts, counters: Counters, plan: SessionPlan): Decision {
  const escalation = escalate(facts, counters, plan);
  switch (escalation.to) {
    case 'nobody':
      return start(facts, counters, plan);
    case 'user':
      return block(facts, escalation.counters, escalation.blocked, escalation.fix);
    case 'expert':
      return precededBy([escalation.comment], nextAction(facts, escalation.counters));
  }
}

export function blockAsImpossible(
  facts: CardFacts,
  counters: Counters,
  { reason, options }: Obstacle,
  resume: SessionPlan | null = null,
): Decision {
  const blocked = fromWatcher(null, [reason], options);
  const waiting = resume && firstStartAfterAnswer(resume, reason, questionOf(blocked));
  return withAnswersSetAside(counters, (after) => block(facts, after, blocked, waiting));
}

export function blockWithNoRule(
  facts: CardFacts,
  counters: Counters,
  { event, why, about }: { event: string; why: string; about: About | null },
): Decision {
  const reason = `decide has no rule for ${event}: ${why}`;
  const blocked = fromWatcher(about, [reason], ['look at what happened, then move the card to Ready']);
  return block(facts, counters, blocked, null);
}

function resume(facts: CardFacts, counters: Counters, waiting: Waiting): Decision {
  const { actions, counters: after } = start(facts, counters, planAgain(facts, counters, waiting));
  const hasStarted = after.running !== null;
  return { actions, counters: hasStarted ? { ...after, waiting: after.waiting.slice(0, -1) } : after };
}

function withAnswersSetAside(counters: Counters, decide: (counters: Counters) => Decision): Decision {
  const { waiting, unreadAnswers } = counters;
  if (waiting.length > 0) return decide(counters);
  const comments = unreadAnswers.map(({ from, answer }): Action => {
    return { kind: 'comment', text: `No role was waiting for the ${from}'s answer: ${answer}` };
  });
  return precededBy(comments, decide({ ...counters, unreadAnswers: [] }));
}

function reachedCostLimit({ costUsd, costLimitUsd }: CardFacts): number | null {
  return costLimitUsd !== null && costUsd >= costLimitUsd ? costLimitUsd : null;
}

function blockAtCostLimit(facts: CardFacts, counters: Counters, session: SessionPlan, limit: number): Decision {
  const why = `The card has cost ${dollars(facts.costUsd)}, and its limit is ${dollars(limit)}.`;
  const blocked = fromWatcher(aboutSession(session), [why], ['raise the cost limit, then move the card to Ready']);
  return block(facts, counters, blocked, null);
}

function askSpike(facts: CardFacts, counters: Counters, research: DoneHandoff): Decision {
  return block(facts, counters, spikeQuestion(research), null);
}

export function spikeQuestion({ role, task, round, summary, fields }: DoneHandoff): Blocked {
  const why = [
    summary,
    ...valueOrListLines('options', itemsOf(fields.options)),
    ...valueOrListLines('recommendation', itemsOf(fields.recommendation)),
  ];
  const options = [`${COMMENT_AN_ANSWER} with the option you choose`];
  return blockedFrom(role, { role: null, task, round }, why, options);
}

function taskStartsWith(
  { headCommit }: CardFacts,
  { taskStarts }: Counters,
  { role, task }: SessionPlan,
): Counters['taskStarts'] {
  return role === 'engineer' ? { [task]: headCommit, ...taskStarts } : taskStarts;
}
