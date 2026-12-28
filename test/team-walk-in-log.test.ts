import assert from 'node:assert/strict';
import { test } from 'node:test';
import { logWalk, whereItGoesOn } from '../lib/team/walk-in-log.ts';
import type { CycleOptions } from '../lib/watch/types.ts';

test('the log has one line for each step that was checked, and where the card goes on', () => {
  const lines: string[] = [];
  const o = { noteOnce: (line) => void lines.push(line) } as CycleOptions;
  logWalk(o, 'KAN-1', ['The Architect: its report is in the branch'], 'the Engineer (task 1)');
  assert.deepEqual(lines, [
    'KAN-1 watch: checked — The Architect: its report is in the branch',
    'KAN-1 watch: goes on — the Engineer (task 1)',
  ]);
});

test('a card goes on at its next step, or with a look of the Architect when its place is unclear', () => {
  assert.equal(whereItGoesOn({ plan: null, events: [] }), 'the Architect (the whole card, round 1)');
  const unclear = { kind: 'place-unclear', what: 'a report is gone' } as const;
  assert.equal(whereItGoesOn({ plan: null, events: [unclear] }), 'the Architect looks first: a report is gone');
});
