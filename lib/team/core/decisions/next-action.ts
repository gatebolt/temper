import { itemsOf } from '../handoff-lines.ts';
import { valueOrListLines } from '../line-parts.ts';
import type { About, DoneHandoff } from '../types.ts';
import { decision, precededBy } from './build-decision.ts';
import { isReviewedClean, lastOf } from './card-history.ts';
import { blockedText, dollars, reviewRecord, roleLabelChanges, type Blocked } from './display.ts';
import { nextStep } from './pipeline.ts';
import type { Action, CardFacts, Counters, Decision, SessionPlan, Waiting } from './types.ts';

const LEAVE_FOR_LATER = 'move the card to Backlog to leave it for later';

export function start(
  facts: CardFacts,
  counters: Counters,
  plan: SessionPlan,
  actions: readonly Action[] = [],
): Decision {
  const limit = reachedCostLimit(facts);
  if (limit !== null) return precededBy(actions, blockAtCostLimit(facts, counters, plan, limit));
  const session = { ...plan, sessionId: facts.freshSessionId };
  return decision(
    [...actions, ...roleLabelChanges(facts, plan.role)],
    { kind: 'start', session },
    { ...counters, running: session, taskStarts: taskStartsWith(facts, counters, plan) },
  );
}

export function block(facts: CardFacts, counters: Counters, blocked: Blocked, resume: Waiting | null): Decision {
  const waiting = resume === null ? counters.waiting : [...counters.waiting, resume];
  return decision(
    roleLabelChanges(facts, null),
    { kind: 'block', text: blockedText(blocked) },
    { ...counters, waiting },
  );
}

export function nextAction(facts: CardFacts, counters: Counters, baseMerged = false): Decision {
  const lastToWait = counters.waiting.at(-1);
  if (lastToWait !== undefined) return resume(facts, counters, lastToWait);
  const step = nextStep(facts, counters, baseMerged);
  switch (step.kind) {
    case 'run':
      return start(facts, counters, step.plan);
    case 'merge-base':
      return decision([], { kind: 'merge-base' }, counters);
    case 'land':
      return decision(
        roleLabelChanges(facts, null),
        { kind: 'ready-to-land', reviewRecord: reviewRecord(facts.handoffs) },
        counters,
      );
    case 'ask-spike':
      return askSpike(facts, counters, step.handoff);
    case 'impossible':
      return blockAsImpossible(facts, counters, step.reason);
  }
}

export function blockAsImpossible(facts: CardFacts, counters: Counters, reason: string): Decision {
  const blocked = fromWatcher(null, reason, 'put this right, then move the card to Ready');
  return block(facts, counters, blocked, null);
}

export function blockWithNoRule(
  facts: CardFacts,
  counters: Counters,
  { event, why, about }: { event: string; why: string; about: About | null },
): Decision {
  const reason = `decide has no rule for ${event}: ${why}`;
  const blocked = fromWatcher(about, reason, 'look at what happened, then move the card to Ready');
  return block(facts, counters, blocked, null);
}

function resume(facts: CardFacts, counters: Counters, { session }: Waiting): Decision {
  const waiting = reachedCostLimit(facts) === null ? counters.waiting.slice(0, -1) : counters.waiting;
  return start(facts, { ...counters, waiting }, session);
}

function reachedCostLimit({ costUsd, costLimitUsd }: CardFacts): number | null {
  return costLimitUsd !== null && costUsd >= costLimitUsd ? costLimitUsd : null;
}

function blockAtCostLimit(
  facts: CardFacts,
  counters: Counters,
  { role, task, round }: SessionPlan,
  limit: number,
): Decision {
  const why = `The card has cost ${dollars(facts.costUsd)}, and its limit is ${dollars(limit)}.`;
  const blocked = fromWatcher({ role, task, round }, why, 'raise the cost limit, then move the card to Ready');
  return block(facts, counters, blocked, null);
}

function askSpike(facts: CardFacts, counters: Counters, { role, task, round, summary, fields }: DoneHandoff): Decision {
  const why = [
    summary,
    ...valueOrListLines('options', itemsOf(fields.options)),
    ...valueOrListLines('recommendation', itemsOf(fields.recommendation)),
  ];
  const options = ['comment "Answer: ..." with the option you choose', LEAVE_FOR_LATER];
  const blocked: Blocked = { from: role, about: { role: null, task, round }, why, options, recommended: 0 };
  return block(facts, counters, blocked, null);
}

function fromWatcher(about: About | null, why: string, bestOption: string): Blocked {
  return { from: 'watcher', about, why: [why], options: [bestOption, LEAVE_FOR_LATER], recommended: 0 };
}

function taskStartsWith(
  facts: CardFacts,
  { taskStarts }: Counters,
  { role, task, restarts }: SessionPlan,
): Counters['taskStarts'] {
  if (role !== 'engineer') return taskStarts;
  const isNewCardFix = task === 'card' && restarts.length === 0 && !isCardFixOpen(facts);
  const keepsStart = taskStarts[task] !== undefined && !isNewCardFix;
  return keepsStart ? taskStarts : { ...taskStarts, [task]: facts.headCommit };
}

function isCardFixOpen({ handoffs }: CardFacts): boolean {
  return lastOf(handoffs, 'engineer', 'card') !== null && !isReviewedClean(handoffs, 'card');
}
