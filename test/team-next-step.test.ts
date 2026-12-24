import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  nextStep,
  turnAfter,
  type AcceptedRound,
  type Progress,
  type RoleStep,
  type Turn,
} from '../lib/team/core/decisions/next-step.ts';
import type { PlanTask } from '../lib/team/core/plan.ts';
import type { Model } from '../lib/team/core/types.ts';

const NOTHING_DONE: Progress = { plan: null, rounds: [], baseMerged: false, scratchCleared: false };

function planned(n: number, model: Model): PlanTask {
  const file = `lib/part-${n}.ts`;
  return { n, name: `Part ${n}`, model, reason: `why task ${n} gets ${model}`, files: [file], tests: [], criteria: [] };
}

const oneTask = [planned(1, 'Sonnet')];
const twoTasks = [planned(1, 'Haiku'), planned(2, 'Opus')];

function accepted({ role, task }: RoleStep): AcceptedRound {
  return {
    handoff: {
      kind: 'done',
      role,
      task,
      round: 1,
      sessionId: `${role}-${task}`,
      summary: 'Did the job.',
      fields: {},
      proof: [],
      findings: [],
      previous: [],
    },
    startCommit: `before-${role}-${task}`,
    endCommit: `after-${role}-${task}`,
  };
}

function follow(plan: PlanTask[]): { order: string[]; roleSteps: RoleStep[] } {
  const order: string[] = [];
  const roleSteps: RoleStep[] = [];
  let progress = NOTHING_DONE;
  for (let step = nextStep(progress); step.kind !== 'land'; step = nextStep(progress)) {
    assert.ok(order.length < 20, `the card never lands: ${order.join(', ')}`);
    switch (step.kind) {
      case 'merge-base':
        order.push(step.kind);
        progress = { ...progress, baseMerged: true };
        break;
      case 'clear-scratch':
        order.push(step.kind);
        progress = { ...progress, scratchCleared: true };
        break;
      case 'run':
        order.push(`${step.role} ${step.task} ${step.model}`);
        roleSteps.push(step);
        progress = {
          ...progress,
          plan: step.role === 'tech-lead' ? plan : progress.plan,
          rounds: [...progress.rounds, accepted(step)],
        };
    }
  }
  return { order: [...order, 'land'], roleSteps };
}

const walk = (plan: PlanTask[]) => follow(plan).order;

test('a card with two tasks goes through every role in order', () => {
  assert.deepEqual(walk(twoTasks), [
    'architect card Opus',
    'tech-lead card Opus',
    'engineer 1 Haiku',
    'reviewer 1 Sonnet',
    'engineer 2 Opus',
    'reviewer 2 Opus',
    'tech-writer card Sonnet',
    'merge-base',
    'qa card Sonnet',
    'clear-scratch',
    'check card Sonnet',
    'land',
  ]);
});

test('a card with one task has one Engineer and one Reviewer', () => {
  assert.deepEqual(walk(oneTask), [
    'architect card Opus',
    'tech-lead card Opus',
    'engineer 1 Sonnet',
    'reviewer 1 Opus',
    'tech-writer card Sonnet',
    'merge-base',
    'qa card Sonnet',
    'clear-scratch',
    'check card Sonnet',
    'land',
  ]);
});

test("only the Reviewer reviews a round, and it is the same task's Engineer round", () => {
  const reviewed = follow(twoTasks).roleSteps.flatMap(({ role, task, reviewed }) =>
    reviewed === null ? [] : [[role, task, reviewed.startCommit, reviewed.endCommit]],
  );
  assert.deepEqual(reviewed, [
    ['reviewer', 1, 'before-engineer-1', 'after-engineer-1'],
    ['reviewer', 2, 'before-engineer-2', 'after-engineer-2'],
  ]);
});

test('only QA gets a note, with the level to test at', () => {
  const notes = follow(twoTasks).roleSteps.flatMap(({ note }) => (note === null ? [] : [note]));
  assert.deepEqual(notes, [
    { from: 'watcher', to: 'qa', about: { role: null, task: 'card', round: 1 }, reason: 'qa-level', level: 1 },
  ]);
});

test("the Engineer's model has the plan's reason", () => {
  const reasons = follow(twoTasks).roleSteps.flatMap(({ role, reason }) => (role === 'engineer' ? [reason] : []));
  assert.deepEqual(reasons, ['why task 1 gets Haiku', 'why task 2 gets Opus']);
});

test("the Reviewer's reason compares its model with the Engineer's", () => {
  const reasons = follow(twoTasks).roleSteps.flatMap(({ role, reason }) => (role === 'reviewer' ? [reason] : []));
  assert.deepEqual(reasons, [
    'one step stronger than the Engineer, who was on Haiku',
    'the Engineer was on Opus, and no model is stronger',
  ]);
});

test('what follows a step is known before the step is done, except the first task of a plan', () => {
  const during: Progress = {
    ...NOTHING_DONE,
    plan: twoTasks,
    rounds: follow(twoTasks).roleSteps.slice(0, 3).map(accepted),
  };
  const run = (role: RoleStep['role'], task: RoleStep['task']) => ({ kind: 'run', role, task }) as Turn;
  assert.deepEqual(turnAfter(NOTHING_DONE, run('architect', 'card')), run('tech-lead', 'card'));
  assert.equal(turnAfter({ ...NOTHING_DONE, rounds: during.rounds.slice(0, 1) }, run('tech-lead', 'card')), null);
  assert.deepEqual(turnAfter(during, run('reviewer', 1)), run('engineer', 2));
  assert.deepEqual(turnAfter(during, { kind: 'merge-base' }), run('reviewer', 1));
});

test('a finished Tech lead with no plan is a mistake in temper', () => {
  const steps = follow(oneTask).roleSteps.filter(({ role }) => role === 'architect' || role === 'tech-lead');
  assert.throws(() => nextStep({ ...NOTHING_DONE, rounds: steps.map(accepted) }), {
    message: 'the Tech lead has finished, but there is no plan',
  });
});
