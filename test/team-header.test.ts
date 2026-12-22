import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aboutText, headerLines } from '../lib/team/core/header.ts';
import type { About } from '../lib/team/core/types.ts';

for (const [about, text] of [
  [{ role: 'engineer', task: 2, round: 1 }, 'engineer, task 2, round 1'],
  [{ role: null, task: 2, round: 1 }, 'task 2, round 1'],
  [{ role: null, task: 'card', round: 1 }, 'the whole card, round 1'],
  [{ role: 'qa', task: 'card', round: 3 }, 'qa, the whole card, round 3'],
] satisfies [About, string][]) {
  test(`aboutText: ${text}`, () => {
    assert.equal(aboutText(about), text);
  });
}

test('headerLines: from, to and about, in that order', () => {
  assert.deepEqual(headerLines({ from: 'engineer', to: 'user', about: { role: null, task: 'card', round: 2 } }), [
    'from: engineer',
    'to: user',
    'about: the whole card, round 2',
  ]);
});
