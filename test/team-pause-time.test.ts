import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pauseEnd } from '../lib/team/pause-time.ts';

const NOW = Date.UTC(2026, 0, 10, 14, 0);
const FALLBACK = 600_000;

test('a reset instant still to come is when the pause ends', () => {
  assert.equal(pauseEnd('2026-01-10T15:00:00.000Z', NOW, FALLBACK), Date.UTC(2026, 0, 10, 15, 0));
});

test('reset words that are no instant pause for the fixed wait, never for good', () => {
  assert.equal(pauseEnd('3pm (Nowhere/Atlantis)', NOW, FALLBACK), NOW + FALLBACK);
  assert.equal(pauseEnd('tomorrow morning', NOW, FALLBACK), NOW + FALLBACK);
});

test('a reset already past holds nothing', () => {
  assert.equal(pauseEnd('2026-01-10T13:00:00.000Z', NOW, FALLBACK), null);
  assert.equal(pauseEnd(new Date(NOW).toISOString(), NOW, FALLBACK), null);
});
