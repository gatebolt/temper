import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limitInUse, warnsAt } from '../lib/team/core/memory-limit.ts';

test('the limit in use is the setting, or 200,000 without one', () => {
  assert.equal(limitInUse(null), 200_000);
  assert.equal(limitInUse(150_000), 150_000);
});

test('the warning comes at 60% of the limit, in whole tokens', () => {
  assert.equal(warnsAt(200_000), 120_000);
  assert.equal(warnsAt(100_000), 60_000);
  assert.equal(warnsAt(100_001), 60_001);
});
