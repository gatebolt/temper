import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFailure, qaDue, qaFailure } from '../lib/team/qa-levels.ts';

test('a first level 1 failure is a fix round', () => {
  assert.deepEqual(qaFailure(1, false, 0), { kind: 'fix-round' });
  assert.deepEqual(qaFailure(1, false, 1), { kind: 'escalate' });
});

test('a QA failure after landing makes a Bug card', () => {
  assert.deepEqual(qaFailure(2, true, 0), { kind: 'bug-card' });
  assert.deepEqual(qaFailure(3, true, 0), { kind: 'bug-card' });
});

test('a second failure at the same level escalates without a new Bug card', () => {
  assert.deepEqual(qaFailure(2, true, 1), { kind: 'escalate' });
  assert.deepEqual(qaFailure(3, true, 1), { kind: 'escalate' });
});

test('a first check failure is a fix round', () => {
  assert.equal(checkFailure(0), 'fix-round');
  assert.equal(checkFailure(1), 'escalate');
});

test('qaDue picks L3 over L2', () => {
  assert.equal(qaDue({ epicDone: true, initiativeDone: true }), 3);
  assert.equal(qaDue({ epicDone: true, initiativeDone: false }), 2);
  assert.equal(qaDue({ epicDone: false, initiativeDone: false }), null);
});
