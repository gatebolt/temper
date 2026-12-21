import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isRepeat, qaDue } from '../lib/team/qa-levels.ts';

test('a first check or QA failure gets one remedy, a repeat escalates', () => {
  assert.equal(isRepeat(0), false);
  assert.equal(isRepeat(1), true);
});

test('qaDue picks L3 over L2', () => {
  assert.equal(qaDue({ epicDone: true, initiativeDone: true }), 3);
  assert.equal(qaDue({ epicDone: true, initiativeDone: false }), 2);
  assert.equal(qaDue({ epicDone: false, initiativeDone: false }), null);
});
