import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockingRun, finishedTasks, lastOf } from '../lib/team/core/decisions/card-history.ts';
import type { DoneHandoff } from '../lib/team/core/types.ts';
import { card, done, R1 } from './helpers/team-cards.ts';

const blockingReview = (round: number): DoneHandoff => done('reviewer', 1, round, undefined, [R1]);
const FAILED_QA = {
  level: '1',
  result: 'fail',
  criteria: ['C1 fail — no file'],
  docs: 'pass — right',
  screenshots: ['c1-no-file.png'],
};

function finished(...handoffs: DoneHandoff[]): number[] {
  return finishedTasks(card({ handoffs })).map(({ n }) => n);
}

test('lastOf: gives the last handoff of that role on that task, with its place in the list', () => {
  const second = done('engineer', 1, 2);
  const handoffs = [done('engineer', 1, 1), second, done('reviewer', 1, 2), done('engineer', 2, 1)];
  assert.deepEqual(lastOf(handoffs, 'engineer', 1), { at: 1, handoff: second });
});

test('lastOf: is null when the role has not worked on that task', () => {
  assert.equal(lastOf([done('engineer', 1, 1)], 'engineer', 'card'), null);
});

test('finishedTasks: a task is finished when a clean review follows its last build', () => {
  assert.deepEqual(finished(done('engineer', 1, 1), done('reviewer', 1, 1), done('engineer', 2, 1)), [1]);
});

test('finishedTasks: a blocking review finishes nothing', () => {
  assert.deepEqual(finished(done('engineer', 1, 1), blockingReview(1)), []);
});

test('finishedTasks: a clean review from before the last build finishes nothing', () => {
  assert.deepEqual(finished(done('engineer', 1, 1), done('reviewer', 1, 1), done('engineer', 1, 2)), []);
});

test('finishedTasks: is empty when the card has no plan', () => {
  assert.deepEqual(finishedTasks(card({ plan: null })), []);
});

test('blockingRun: gives the blocking results since the last clean one, whoever worked in between', () => {
  const [second, third] = [blockingReview(3), blockingReview(4)];
  const handoffs = [blockingReview(1), done('reviewer', 1, 2), second, done('engineer', 1, 4), third];
  assert.deepEqual(blockingRun(handoffs, 'reviewer', 1, 0), [second, third]);
});

test('blockingRun: is empty after a clean result', () => {
  assert.deepEqual(blockingRun([blockingReview(1), done('reviewer', 1, 2)], 'reviewer', 1, 0), []);
});

test('blockingRun: leaves out results from before the given place', () => {
  const second = blockingReview(2);
  assert.deepEqual(blockingRun([blockingReview(1), second], 'reviewer', 1, 1), [second]);
});

test('blockingRun: a failed QA counts as blocking', () => {
  const failed = done('qa', 'card', 1, FAILED_QA);
  assert.deepEqual(blockingRun([failed], 'qa', 'card', 0), [failed]);
});
