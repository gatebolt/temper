import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pauseEnd, RECHECK_MS } from '../lib/team/pause-time.ts';

const NOW = Date.UTC(2026, 0, 10, 14, 0);

test('a reset instant still to come is when the pause ends', () => {
  assert.equal(pauseEnd('2026-01-10T15:00:00.000Z', NOW), Date.UTC(2026, 0, 10, 15, 0));
});

test('reset words that are no instant pause for the fixed wait, never for good', () => {
  assert.equal(pauseEnd('3pm (Nowhere/Atlantis)', NOW), NOW + RECHECK_MS);
  assert.equal(pauseEnd('tomorrow morning', NOW), NOW + RECHECK_MS);
});

test('a dated reset, and any other words that are no reset instant, rechecks in 30 minutes', () => {
  assert.equal(RECHECK_MS, 30 * 60_000);
  for (const words of ['Jan 5, 3pm', '5 January 2026', 'Monday 9am'])
    assert.equal(pauseEnd(words, NOW), NOW + RECHECK_MS, words);
});

test('a reset already past holds nothing', () => {
  assert.equal(pauseEnd('2026-01-10T13:00:00.000Z', NOW), null);
  assert.equal(pauseEnd(new Date(NOW).toISOString(), NOW), null);
});
