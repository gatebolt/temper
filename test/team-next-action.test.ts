import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Blocked } from '../lib/team/core/decisions/display.ts';
import { block, nextAction, start } from '../lib/team/core/decisions/next-action.ts';
import { NEW_CARD, type SessionPlan } from '../lib/team/core/decisions/types.ts';
import { card, COUNTERS } from './helpers/team-cards.ts';
import { ENGINEER_PLAN, WAITING, startedIn } from './helpers/team-walk.ts';

const BLOCKED: Blocked = { from: 'watcher', about: null, why: ['Why.'], options: ['one'], recommended: 0 };

test('start commit: an Engineer with no known start gets the current commit', () => {
  assert.deepEqual(start(card(), NEW_CARD, ENGINEER_PLAN).counters.taskStarts, { 1: 'head999' });
});

test('start commit: a known start is never replaced, for a task or the whole card', () => {
  assert.deepEqual(start(card(), COUNTERS, ENGINEER_PLAN).counters.taskStarts, COUNTERS.taskStarts);
  const cardFix: SessionPlan = { ...ENGINEER_PLAN, task: 'card' };
  assert.deepEqual(start(card(), COUNTERS, cardFix).counters.taskStarts, COUNTERS.taskStarts);
});

test('start commit: only an Engineer sets one', () => {
  const plan: SessionPlan = { ...ENGINEER_PLAN, role: 'tech-writer', task: 'card' };
  assert.deepEqual(start(card(), NEW_CARD, plan).counters.taskStarts, {});
});

test('start: runs the session under the fresh id, after the actions it is given', () => {
  const { actions, counters } = start(card(), NEW_CARD, ENGINEER_PLAN, [{ kind: 'comment', text: 'First.' }]);
  const session = { ...ENGINEER_PLAN, sessionId: 's-next' };
  assert.deepEqual(actions, [
    { kind: 'comment', text: 'First.' },
    { kind: 'label', name: 'role:engineer' },
    { kind: 'start', session },
  ]);
  assert.deepEqual(counters.running, session);
});

test('the last session to wait is the first to start, before the next step of the card', () => {
  const later = { session: { ...ENGINEER_PLAN, task: 2 }, because: 'a question' };
  const decision = nextAction(card(), { ...WAITING, waiting: [...WAITING.waiting, later] });
  assert.equal(startedIn(decision)?.task, 2);
  assert.deepEqual(decision.counters.waiting, WAITING.waiting);
});

test('a block takes the role label off and keeps who waits on top', () => {
  const resume = { session: ENGINEER_PLAN, because: 'a question' };
  const facts = card({ labels: ['role:engineer'] });
  const decision = block(facts, NEW_CARD, BLOCKED, resume);
  assert.deepEqual(
    decision.actions.map(({ kind }) => kind),
    ['unlabel', 'block'],
  );
  assert.deepEqual(decision.counters.waiting, [resume]);
});

test('a block leaves a running session on record, so nothing else starts beside it', () => {
  const running = { ...ENGINEER_PLAN, sessionId: 's-engineer' };
  assert.deepEqual(block(card(), { ...COUNTERS, running }, BLOCKED, null).counters.running, running);
});
