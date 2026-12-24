import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checksOf, compareWithMain, type Check, type Job, type WorkflowRun } from '../lib/githost/checks.ts';

const ended = (name: string, conclusion: string): Job => ({ name, status: 'completed', conclusion });
const GOING_ON = { status: 'in_progress', conclusion: null };

function runOf(changes: Partial<WorkflowRun>): WorkflowRun {
  return { id: 1, workflow_id: 1, name: 'CI', event: 'push', status: 'completed', conclusion: 'failure', ...changes };
}

const namesAndBuckets = (checks: Check[]) => checks.map(({ name, bucket }) => [name, bucket]);

test('a failed run gives each of its jobs, named as GitHub shows them', () => {
  const jobs = [ended('test', 'failure'), ended('build', 'success'), ended('other', 'cancelled')];
  assert.deepEqual(namesAndBuckets(checksOf([{ run: runOf({}), jobs }], [])), [
    ['CI / test', 'fail'],
    ['CI / build', 'pass'],
    ['CI / other', 'skipping'],
  ]);
});

test('a run that failed with no failed job, as one that could not start, is a check itself', () => {
  const run = runOf({ conclusion: 'startup_failure' });
  assert.deepEqual(namesAndBuckets(checksOf([{ run, jobs: [] }], [])), [['CI', 'fail']]);
});

test('a run that goes on is a check too, as GitHub may not list all of its jobs yet', () => {
  const checks = checksOf([{ run: runOf(GOING_ON), jobs: [ended('test', 'failure')] }], []);
  assert.deepEqual(namesAndBuckets(checks), [
    ['CI / test', 'fail'],
    ['CI', 'pending'],
  ]);
});

test('a commit status is a check by its context', () => {
  const statuses = [
    { context: 'ci/ext', state: 'error' },
    { context: 'ci/slow', state: 'pending' },
  ];
  assert.deepEqual(namesAndBuckets(checksOf([], statuses)), [
    ['ci/ext', 'fail'],
    ['ci/slow', 'pending'],
  ]);
});

const redTest = checksOf([{ run: runOf({}), jobs: [ended('test', 'failure')] }], []);

test('one red check of two on main is enough, though main is still at the other one', () => {
  const card = [...redTest, ...checksOf([], [{ context: 'ci/ext', state: 'failure' }])];
  const main = checksOf([{ run: runOf(GOING_ON), jobs: [] }], [{ context: 'ci/ext', state: 'failure' }]);
  assert.deepEqual(compareWithMain(card, main), { kind: 'fails-too', check: card[1] });
  assert.deepEqual(compareWithMain(redTest, main), { kind: 'main-goes-on', check: redTest[0] });
});

test('a check of the same job name in another workflow is another check', () => {
  const main = checksOf([{ run: runOf({ name: 'Nightly' }), jobs: [ended('test', 'failure')] }], []);
  assert.deepEqual(compareWithMain(redTest, main), { kind: 'card-only' });
});

test('a job that failed in a run that goes on counts on main, and not yet on the card, as it has no log', () => {
  const goesOn = checksOf([{ run: runOf(GOING_ON), jobs: [ended('test', 'failure')] }], []);
  assert.deepEqual(compareWithMain(redTest, goesOn), { kind: 'fails-too', check: redTest[0] });
  assert.deepEqual(compareWithMain(goesOn, redTest), { kind: 'none-failed' });
});
