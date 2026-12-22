import { itemsOf } from '../handoff-lines.ts';
import { valueOrListLines } from '../line-parts.ts';
import type { DoneHandoff, Restart } from '../types.ts';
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
import { splitCard, splitToActOn, withSplitTriedAgain } from './split-card.ts';
import { stopRunning } from './stop-session.ts';
import type { Action, Blocked, CardFacts, Counters, Decision, Session, SessionPlan, Waiting } from './types.ts';
import { COMMENT_AN_ANSWER } from './user-moves.ts';
import {
  answersFor,
  firstStartAfterAnswer,
  isKeptFor,
  planAgain,
  withAnswersSetAside,
  withFaultsLast,
  withoutDocsOnlyTeam,
} from './waiting-sessions.ts';
import { ON_HOLD, whyCardWaits } from './why-nothing-starts.ts';

export function start(
  facts: CardFacts,
  counters: Counters,
  plan: SessionPlan,
  actions: readonly Action[] = [],
): Decision {
  const tooCostly = blockedAtCostLimit(facts, counters, plan);
  if (tooCostly !== null) return precededBy(actions, tooCostly);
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
      handledChangeRequests: handledWith(counters, plan),
    },
  );
}

export function startLook(facts: CardFacts, counters: Counters, lookedAt: Session, plan: SessionPlan): Decision {
  const tooCostly = blockedAtCostLimit(facts, counters, lookedAt);
  if (tooCostly !== null) return tooCostly;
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
    return startNothing(facts, { ...counters, waiting, owedToUser: withNote(counters.owedToUser, blocked) }, ON_HOLD);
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

function startNothing(facts: CardFacts, counters: Counters, reason: string): Decision {
  return precededBy(roleLabelChanges(facts, null), wait(counters, reason));
}

export function nextAction(facts: CardFacts, before: Counters, baseMerged = false): Decision {
  const whyItWaits = whyCardWaits(facts, before);
  if (whyItWaits !== null) return startNothing(facts, before, whyItWaits);
  const [owed, ...owedToUser] = before.owedToUser;
  if (owed !== undefined) return block(facts, { ...before, owedToUser }, owed, null);
  const counters = withoutDocsOnlyTeam(facts, before);
  const split = splitToActOn(facts, counters);
  if (split !== null)
    return 'refused' in split
      ? nextAction(facts, withSplitTriedAgain(facts, counters, split))
      : splitCard(facts, counters, split.pieces);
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

function resume(facts: CardFacts, counters: Counters, waiting: Waiting): Decision {
  const { actions, counters: after } = start(facts, counters, planAgain(facts, counters, waiting));
  if (after.running === null) return { actions, counters: after };
  return { actions, counters: { ...after, waiting: after.waiting.slice(0, -1) } };
}

export function blockedAtCostLimit(facts: CardFacts, counters: Counters, session: SessionPlan): Decision | null {
  const { costUsd, costLimitUsd } = facts;
  if (costLimitUsd === null || costUsd < costLimitUsd) return null;
  const why = `The card has cost ${dollars(costUsd)}, and its limit is ${dollars(costLimitUsd)}.`;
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

function handledWith({ handledChangeRequests }: Counters, { changeRequests = [] }: SessionPlan): readonly string[] {
  return [...new Set([...handledChangeRequests, ...changeRequests.map(({ id }) => id)])];
}

function taskStartsWith(
  { headCommit }: CardFacts,
  { taskStarts }: Counters,
  { role, task }: SessionPlan,
): Counters['taskStarts'] {
  const isStarted = taskStarts.some((started) => started.task === task);
  return role !== 'engineer' || isStarted ? taskStarts : [...taskStarts, { task, commit: headCommit }];
}
