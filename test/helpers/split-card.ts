import assert from 'node:assert/strict';
import type { CardEvent, Progress } from '../../lib/team/core/decisions/history.ts';
import { nextStep } from '../../lib/team/core/decisions/next-step.ts';
import type { RoleStep } from '../../lib/team/core/decisions/role-step.ts';
import type { PlanTask } from '../../lib/team/core/plan.ts';
import type { Fields, Party } from '../../lib/team/core/types.ts';
import { accepted, ANSWER, asksFor, follow, planned, planWith, type Script, type Walk } from './follow-card.ts';

export function taskFor(n: number, ...criteria: string[]): PlanTask {
  return { ...planned(n, 'Sonnet'), criteria };
}

export const splitInto = (...pieces: string[]): Fields => ({ points: '8', split: pieces, plan: 'plan.md' });

export const EXPORT = { points: 2, name: 'Export', criteria: ['C1', 'C2'] };
export const IMPORT = { points: 3, name: 'Import', criteria: ['C3'] };
export const SPLIT_IN_TWO = splitInto('2 points — Export — C1, C2', '3 points — Import — C3');
export const FIRST_PIECE = [taskFor(1, 'C1'), taskFor(2, 'C2')];
export const BOTH_PIECES = [...FIRST_PIECE, taskFor(3, 'C3')];

// A card that the first plan splits in two. Without its own plan in the script, the next piece gets task 3.
export function followSplit({ rounds, newPlans }: Script = {}): Walk {
  return follow(FIRST_PIECE, {
    rounds: { 'tech-lead card r1': { fields: SPLIT_IN_TWO }, ...rounds },
    newPlans: newPlans ?? { 'tech-lead card r2': BOTH_PIECES },
  });
}

export function eventsBefore(name: string, { order, events }: Walk): CardEvent[] {
  assert.ok(order.includes(name), `${name} is not in ${order.join(', ')}`);
  return events.slice(0, order.indexOf(name));
}

export function roleAfter(progress: Progress): RoleStep {
  const step = nextStep(progress);
  assert.ok(step.kind === 'run', step.kind);
  return step;
}

export function asks({ role, task, round, model, reason }: RoleStep, to: Party): CardEvent {
  const name = { role, task, round, sessionId: 's1' };
  const startCommit = `before ${role} ${task} r${round}`;
  return {
    kind: 'asked',
    handoff: { ...name, kind: 'question', summary: 'Asked.', to, questions: ['Which?'] },
    soFar: { startCommit, sessions: ['s1'], failedTries: [], model, reason },
    endCommit: 'the question',
  };
}

export function answers(step: RoleStep, more: Fields = {}): CardEvent {
  return { kind: 'answered', ...accepted(step, { fields: { answer: ANSWER, ...more } }) };
}

// The Engineer of task 2 asks, once task 1 is finished, and the answer splits what is left.
export const PLAN_OF_THREE = [taskFor(1, 'C1'), taskFor(2, 'C2'), taskFor(3, 'C3')];
export const SPLIT_REST = splitInto('2 points — Quoting — C2', '3 points — Import — C3');
export const TASK_1_FINISHED = eventsBefore('engineer 2 r1', follow(PLAN_OF_THREE));
const ENGINEER_ASKED = [
  ...TASK_1_FINISHED,
  asks(roleAfter({ plan: planWith(PLAN_OF_THREE), events: TASK_1_FINISHED }), 'tech-lead'),
];
export const SPLIT_IN_ANSWER: Progress = {
  plan: planWith(PLAN_OF_THREE.slice(0, 2)),
  events: [
    ...ENGINEER_ASKED,
    answers(roleAfter({ plan: planWith(PLAN_OF_THREE), events: ENGINEER_ASKED }), SPLIT_REST),
  ],
};

// The Check fails twice on a finished task, the decision adds tasks 2 and 3, and the answer to the Engineer of task 2
// splits them.
const ADDED_BY_DECISION = [taskFor(1, 'C1', 'C2'), taskFor(2, 'C1'), taskFor(3, 'C2')];
const DECIDED = eventsBefore(
  'engineer 2 r1',
  follow(ADDED_BY_DECISION.slice(0, 1), {
    rounds: {
      'check card r1': asksFor('tech-lead', 'K1'),
      'check card r2': asksFor('tech-lead', 'K1'),
      'tech-lead card r2': { fields: { answer: ANSWER, plan: 'plan.md' } },
    },
    newPlans: { 'tech-lead card r2': ADDED_BY_DECISION },
  }),
);
const DECIDED_AND_ASKED = [
  ...DECIDED,
  asks(roleAfter({ plan: planWith(ADDED_BY_DECISION), events: DECIDED }), 'tech-lead'),
];
const SPLIT_ADDED = splitInto('2 points — Export — C1', '3 points — Import — C2');
export const SPLIT_AFTER_DOCS = {
  plan: planWith(ADDED_BY_DECISION.slice(0, 2)),
  events: [
    ...DECIDED_AND_ASKED,
    answers(roleAfter({ plan: planWith(ADDED_BY_DECISION), events: DECIDED_AND_ASKED }), SPLIT_ADDED),
  ],
};
