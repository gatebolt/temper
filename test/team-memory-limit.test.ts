import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isLimit, limitInUse, percentOf, warnsAt } from '../lib/team/core/memory-limit.ts';

test('the limit in use is the setting, or 200,000 without one', () => {
  assert.equal(limitInUse(null), 200_000);
  assert.equal(limitInUse(150_000), 150_000);
});

test('a limit is a whole number of tokens from 100,000', () => {
  assert.deepEqual([100_000, 150_000].map(isLimit), [true, true]);
  assert.deepEqual([99_999, 100_000.5, 2 ** 53, '150000', null].map(isLimit), [false, false, false, false, false]);
});

test('the warning comes at 60% of the limit, in whole tokens', () => {
  assert.equal(warnsAt(200_000), 120_000);
  assert.equal(warnsAt(100_000), 60_000);
  assert.equal(warnsAt(100_001), 60_001);
});

test('a size is given in whole percent of the limit', () => {
  assert.equal(percentOf(200_000, 124_000), 62);
  assert.equal(percentOf(200_000, 45_000), 23);
  assert.equal(percentOf(100_000, 130_000), 130);
});
