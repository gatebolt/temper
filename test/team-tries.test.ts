import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlacedRun, TestResult } from '../lib/team/core/project/run-table.ts';
import { triesOf } from '../lib/team/core/project/tries.ts';

const J1: TestResult = { id: 'J1', title: 'A click is counted', failedAt: null, expected: '', saw: '', ticket: null };
const J2 = { ...J1, id: 'J2', title: 'A deleted link is gone' };
const failed = (row: TestResult, ticket: string | null): TestResult => ({ ...row, failedAt: 'step 3', ticket });

function runWith(n: number, tests: TestResult[], result: 'passed' | 'failed' = 'failed'): PlacedRun {
  return { n, result, tests, commit: 'a', at: 'b', screenshots: [], commentIds: [`c${n}`], writtenAt: n * 1_000 };
}

test('a test that fails for the first time in run 2 is on its first try', () => {
  const first = runWith(1, [J1, failed(J2, 'KAN-19')]);
  assert.deepEqual(triesOf(failed(J1, null), [first]), { runs: [{ n: 1, row: J1 }], tickets: [], askedAt: null });
  assert.deepEqual(triesOf(failed(J1, null), []), { runs: [], tickets: [], askedAt: null });
});

test('a Bug card that was deleted or closed counts, as the run names it', () => {
  const runs = [runWith(1, [failed(J1, 'KAN-19')]), runWith(2, [failed(J1, 'KAN-22')])];
  assert.deepEqual(triesOf(failed(J1, null), runs).tickets, ['KAN-19', 'KAN-22']);
});

test('a failed row without a ticket starts the count again, for that test only', () => {
  const runs = [
    runWith(1, [failed(J1, 'KAN-19'), failed(J2, 'KAN-20')]),
    runWith(2, [failed(J1, null), failed(J2, 'KAN-21')]),
    runWith(3, [failed(J1, 'KAN-22'), J2]),
  ];
  const ofJ1 = triesOf(failed(J1, null), runs);
  assert.deepEqual([ofJ1.tickets, ofJ1.askedAt, ofJ1.runs.map(({ n }) => n)], [['KAN-22'], 2_000, [1, 2, 3]]);
  const ofJ2 = triesOf(failed(J2, null), runs);
  assert.deepEqual([ofJ2.tickets, ofJ2.askedAt], [['KAN-20', 'KAN-21'], null]);
});

test('a pass of the test alone does not start the count again, and a run that passed as a whole does', () => {
  const runs = [runWith(1, [failed(J1, 'KAN-19'), J2]), runWith(2, [J1, failed(J2, 'KAN-20')])];
  assert.deepEqual(triesOf(failed(J1, null), runs).tickets, ['KAN-19']);
  const passed = runWith(3, [J1, J2], 'passed');
  assert.deepEqual(triesOf(failed(J1, null), [...runs, passed]), { runs: [], tickets: [], askedAt: null });
});

test('another title under the same id is another test, and a title that was cut is the same one', () => {
  const long = { ...J1, title: 'a long title '.repeat(40) };
  const cut = { ...J1, title: `${long.title.slice(0, 300 - 'J1: '.length)}…` };
  const runs = [runWith(1, [failed(J1, 'KAN-19')]), runWith(2, [failed(cut, 'KAN-20')])];
  assert.deepEqual(triesOf(failed({ ...J1, title: 'Two clicks' }, null), runs).tickets, []);
  assert.deepEqual(triesOf(failed(long, null), runs).tickets, ['KAN-20']);
});
