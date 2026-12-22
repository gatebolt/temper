import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Blocked } from '../lib/team/core/decisions/display.ts';
import { block, nextAction, start } from '../lib/team/core/decisions/next-action.ts';
import { NEW_CARD, type CardFacts, type SessionPlan } from '../lib/team/core/decisions/types.ts';
import type { Restart } from '../lib/team/core/types.ts';
import { BUILT, card, COUNTERS, done, PLANNED, R1, W1 } from './helpers/team-cards.ts';
import { ENGINEER_PLAN, WAITING, startedIn } from './helpers/team-walk.ts';

const RETRY: Restart = {
  from: 'watcher',
  to: 'engineer',
  about: { role: 'engineer', task: 'card', round: 1 },
  reason: 'retry',
  attempt: 1,
  why: 'stopped by an update',
  savedCommit: null,
};

const BLOCKED: Blocked = { from: 'watcher', about: null, why: ['Why.'], options: ['one'], recommended: 0 };

const CARD_FIX: SessionPlan = { ...ENGINEER_PLAN, task: 'card' };
const FIX_BUILT = [...BUILT, done('tech-writer', 'card', 1, undefined, [W1]), done('engineer', 'card', 1)];
const FIX_REVIEWED = [...FIX_BUILT, done('reviewer', 'card', 1)];
const startCommits: [string, SessionPlan, CardFacts['handoffs'], string][] = [
  ['a first card fix replaces an old start', CARD_FIX, BUILT, 'head999'],
  ['a card fix after a clean review replaces the old start', CARD_FIX, FIX_REVIEWED, 'head999'],
  ['a fix that is not reviewed yet keeps its start', CARD_FIX, FIX_BUILT, 'startC'],
  [
    'a fix whose review is blocking keeps its start',
    CARD_FIX,
    [...FIX_BUILT, done('reviewer', 'card', 1, undefined, [R1])],
    'startC',
  ],
  ['a session started again keeps its start', { ...CARD_FIX, restarts: [RETRY] }, BUILT, 'startC'],
  ['a second round on a task keeps its start', { ...ENGINEER_PLAN, round: 2 }, PLANNED, 'start1'],
];
for (const [what, plan, handoffs, expected] of startCommits) {
  test(`start commit: ${what}`, () => {
    const { taskStarts } = start(card({ handoffs }), COUNTERS, plan).counters;
    assert.equal(taskStarts[plan.task], expected);
  });
}

test('start commit: a session started again with no known start gets one', () => {
  const plan = { ...CARD_FIX, restarts: [RETRY] };
  assert.equal(start(card({ handoffs: BUILT }), NEW_CARD, plan).counters.taskStarts.card, 'head999');
});

test('start commit: only an Engineer sets one', () => {
  const plan: SessionPlan = { ...ENGINEER_PLAN, role: 'tech-writer', task: 'card' };
  assert.deepEqual(start(card(), COUNTERS, plan).counters.taskStarts, COUNTERS.taskStarts);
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
