import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  compareWithMain,
  failedChecksOf,
  type Ci,
  type FailedCheck,
  type Job,
  type WorkflowRun,
} from '../lib/githost/checks.ts';

const ended = (name: string, conclusion: string, id = 1): Job => ({ id, name, status: 'completed', conclusion });
const GOING_ON = { status: 'in_progress', conclusion: null };

function runOf(changes: Partial<WorkflowRun>): WorkflowRun {
  const started = { run_started_at: '2026-12-24T10:00:00Z' };
  return { id: 1, workflow_id: 7, event: 'push', status: 'completed', conclusion: 'failure', ...started, ...changes };
}

const failedIn = (ci: Ci) => failedChecksOf(ci, (id) => `Workflow ${id}`);
const onlyRun = (run: WorkflowRun, ...jobs: Job[]): Ci => ({ runs: [{ run, jobs }], statuses: [] });
const TEST: FailedCheck = { name: 'Workflow 7 / test', workflowId: 7, job: 'test', jobId: 1 };
const EXTERNAL = { context: 'ci/ext', state: 'failure' };

test('each failed job of a failed run is a failed check, and a job that GitHub cancelled is not', () => {
  const ci = onlyRun(runOf({}), ended('test', 'failure'), ended('build', 'success'), ended('other', 'cancelled'));
  assert.deepEqual(failedIn(ci), [TEST]);
});

test('a run that failed with no failed job, as one that could not start, is a check itself', () => {
  const failed = failedIn(onlyRun(runOf({ conclusion: 'startup_failure' })));
  assert.deepEqual(failed, [{ name: 'Workflow 7', workflowId: 7, job: null, jobId: null }]);
  assert.equal(compareWithMain(failed, onlyRun(runOf({ conclusion: 'startup_failure' }))).kind, 'fails-too');
  assert.equal(compareWithMain(failed, onlyRun(runOf({}), ended('test', 'failure'))).kind, 'card-only');
});

test('a run that goes on has no failed check yet, though one of its jobs has failed', () => {
  assert.deepEqual(failedIn(onlyRun(runOf(GOING_ON), ended('test', 'failure'))), []);
  assert.deepEqual(compareWithMain([], onlyRun(runOf({}))), { kind: 'none-failed' });
});

test('one check that is red on main is enough, though main is still at the other one', () => {
  const failed = [TEST, ...failedIn({ runs: [], statuses: [EXTERNAL] })];
  const main = onlyRun(runOf(GOING_ON));
  assert.deepEqual(compareWithMain(failed, { ...main, statuses: [EXTERNAL] }), { kind: 'fails-too', check: failed[1] });
  assert.deepEqual(compareWithMain(failed, main), { kind: 'main-goes-on', check: TEST });
});

test('a job of the same name in another workflow is another check', () => {
  assert.deepEqual(compareWithMain([TEST], onlyRun(runOf({ workflow_id: 8 }), ended('test', 'failure'))), {
    kind: 'card-only',
  });
});

test('a job that has failed counts on main though its run goes on', () => {
  const main = onlyRun(runOf(GOING_ON), ended('test', 'failure'));
  assert.deepEqual(compareWithMain([TEST], main), { kind: 'fails-too', check: TEST });
});

test("a run that was cancelled on main is no result: the one before it counts, or else the check is the card's own", () => {
  const cancelled = runOf({ conclusion: 'cancelled' });
  const failed = failedIn(onlyRun(cancelled));
  assert.equal(failed.length, 1, 'on the card it is red, as before');
  assert.deepEqual(compareWithMain(failed, onlyRun(cancelled)), { kind: 'card-only' });
  const earlier = runOf({ conclusion: 'startup_failure', run_started_at: '2026-12-24T09:00:00Z' });
  const main = { runs: [cancelled, earlier].map((run) => ({ run, jobs: [] })), statuses: [] };
  assert.deepEqual(compareWithMain(failed, main), { kind: 'fails-too', check: failed[0] });
});
