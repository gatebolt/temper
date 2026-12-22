import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_CONTEXT, withCompaction, withPrompt, withWindow } from '../lib/team/core/context-size.ts';

test('the peak is the largest prompt, not the last one', () => {
  const size = [30_000, 61_000, 40_000].reduce(withPrompt, NO_CONTEXT);
  assert.deepEqual(size, { peakTokens: 61_000, windowTokens: null, compactions: [] });
});

test('each compaction is recorded in order and the peak is at least the size before it', () => {
  const size = withCompaction(withCompaction(withPrompt(NO_CONTEXT, 61_000), 190_000), 120_000);
  assert.equal(size.peakTokens, 190_000);
  assert.deepEqual(size.compactions, [{ tokensBefore: 190_000 }, { tokensBefore: 120_000 }]);
});

test('the window is recorded and leaves the peak alone', () => {
  const size = withWindow(withPrompt(NO_CONTEXT, 61_000), 200_000);
  assert.deepEqual(size, { peakTokens: 61_000, windowTokens: 200_000, compactions: [] });
});
