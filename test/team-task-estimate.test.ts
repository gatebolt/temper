import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlanTask } from '../lib/team/core/plan.ts';
import { estimatedTokens, estimateInWords, estimatesInWords } from '../lib/team/core/task-estimate.ts';

const LIMIT = 200_000;

function task(n: number, ...files: string[]): PlanTask {
  return {
    n,
    name: `Write ${files[0]}`,
    model: 'Sonnet',
    reason: 'ordinary',
    files,
    tests: [],
    proof: null,
    criteria: ['C1'],
  };
}

test('a task without a file to read is what the smallest sessions used', () => {
  assert.equal(estimatedTokens(0), 45_000);
  assert.equal(estimatedTokens(12_000), 48_000);
});

test('an estimate is given in thousands and in percent of the limit in use', () => {
  assert.equal(estimateInWords(2, 48_000, LIMIT), 'Task 2: ~48k, 24%');
  assert.equal(estimateInWords(2, 48_000, 100_000), 'Task 2: ~48k, 48%');
});

test('a task that no session can hold says so', () => {
  assert.equal(estimateInWords(2, 200_000, LIMIT), 'Task 2: ~200k, 100%');
  assert.equal(estimateInWords(2, 260_000, LIMIT), 'Task 2: ~260k, 130%, more than one session holds');
});

test('each task counts its files that are there, and a new or missing one counts as nothing', () => {
  const sizes = new Map([
    ['lib/large.ts', 80_000],
    ['test/large.test.ts', 12_000],
    ['lib/other.ts', 999_999],
  ]);
  const tasks = [
    task(1, 'lib/large.ts', 'test/large.test.ts'),
    task(2, 'lib/new.ts'),
    task(3, '../lib/other.ts', 'lib'),
  ];
  assert.equal(
    estimatesInWords(tasks, sizes, LIMIT),
    [
      'Estimated size of each task, in percent of the limit of 200000 tokens',
      'Task 1: ~68k, 34%',
      'Task 2: ~45k, 23%',
      'Task 3: ~45k, 23%',
    ].join('\n  - '),
  );
});

test('without a task there is no estimate', () => {
  assert.equal(estimatesInWords([], new Map(), LIMIT), null);
});
