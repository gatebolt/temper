import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardFacts } from '../lib/team/core/decisions/types.ts';
import { done, fixed, PLANNED, R1, still, TASK_3 } from './helpers/team-cards.ts';
import { sessionOf } from './helpers/team-decision.ts';
import { asks, change, finds, finish, openScene, workerIn, writes, type Scene } from './helpers/team-scene.ts';

const DROPPED = { ...PLANNED[1].fields, answer: 'no, task 2 covers it: take the commits back' };
const FIRST_BUILD = [...PLANNED, done('engineer', 1, 1)];
const SECOND_BUILD = [...FIRST_BUILD, done('reviewer', 1, 1, undefined, [R1]), done('engineer', 1, 2)];

function withoutTask1({ plan }: CardFacts): Partial<CardFacts> {
  return { plan: (plan ?? []).filter(({ n }) => n !== 1) };
}

function dropTask1(scene: Scene): Scene {
  return finish(change(scene, withoutTask1(scene.facts)), writes(DROPPED));
}

const askedAboutTask1 = (scene: Scene): Scene => finish(scene, asks('tech-lead', 'Is this task still needed?'));

test('an Engineer whose task is dropped by the answer to its question is reviewed, and then the plan goes on', () => {
  const engineer = dropTask1(askedAboutTask1(openScene({ handoffs: PLANNED })));
  assert.equal(workerIn(engineer), 'engineer 1 r1');
  const review = finish(engineer, writes());
  assert.equal(workerIn(review), 'reviewer 1 r1');
  assert.equal(sessionOf(review.last).reviewRange, 'start1..head999');
  assert.equal(workerIn(finish(review, finds([]))), 'engineer 2 r1');
});

test('a task dropped by a decision has its fix reviewed too', () => {
  const engineer = dropTask1(finish(openScene({ handoffs: SECOND_BUILD }), finds([R1], [still(R1)])));
  assert.equal(workerIn(engineer), 'engineer 1 r3');
  const review = finish(engineer, writes());
  assert.equal(workerIn(review), 'reviewer 1 r3');
  assert.equal(workerIn(finish(review, finds([], [fixed(R1)]))), 'engineer 2 r1');
});

test('a Reviewer whose task is dropped by the answer to its question can still send it back', () => {
  const reviewer = dropTask1(askedAboutTask1(openScene({ handoffs: FIRST_BUILD })));
  assert.equal(workerIn(reviewer), 'reviewer 1 r1');
  const fix = finish(reviewer, finds([R1]));
  assert.equal(workerIn(fix), 'engineer 1 r2');
  assert.equal(workerIn(finish(finish(fix, writes()), finds([], [fixed(R1)]))), 'engineer 2 r1');
});

test('a dropped task runs on the models of a fix on the whole card', () => {
  const engineer = openScene({ handoffs: SECOND_BUILD.slice(0, -1), ...withoutTask1(openScene({}).facts) });
  assert.partialDeepStrictEqual(sessionOf(engineer.last), { role: 'engineer', task: 1, round: 2, model: 'Opus' });
  assert.equal(sessionOf(engineer.last).reason, 'The review of task 1, round 1 is blocking.');
  const reviewer = openScene({ handoffs: FIRST_BUILD, ...withoutTask1(openScene({}).facts) });
  assert.partialDeepStrictEqual(sessionOf(reviewer.last), { role: 'reviewer', task: 1, round: 1, model: 'Opus' });
});

test('a dropped task that was never built, or was reviewed clean, is gone', () => {
  const facts = withoutTask1(openScene({}).facts);
  assert.equal(workerIn(openScene({ handoffs: PLANNED, ...facts })), 'engineer 2 r1');
  assert.equal(workerIn(openScene({ handoffs: [...FIRST_BUILD, done('reviewer', 1, 1)], ...facts })), 'engineer 2 r1');
});

test('a second dropped task is reviewed when the first was already clean', () => {
  const handoffs = [...FIRST_BUILD, done('reviewer', 1, 1), done('engineer', 2, 1)];
  const review = openScene({ handoffs, plan: [TASK_3] });
  assert.equal(workerIn(review), 'reviewer 2 r1');
  assert.equal(workerIn(finish(review, finds([]))), 'engineer 3 r1');
});
