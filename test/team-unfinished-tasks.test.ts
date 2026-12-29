import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEvent, Progress } from '../lib/team/core/decisions/history.ts';
import { commitsToKeep, startOfTasks } from '../lib/team/core/decisions/unfinished-tasks.ts';
import { accepted } from './helpers/follow-card.ts';
import { IMPORT_PLANNED, IN_THREE, stoppedAtWork, upTo } from './helpers/moved-pieces.ts';
import { roleAfter } from './helpers/split-card.ts';

const AT_TASK_2 = upTo('engineer 2 r1', IN_THREE, IMPORT_PLANNED);
const START_OF_TASK_2 = 'before engineer 2 r1';
const { model, reason } = roleAfter(AT_TASK_2);
const FULL: CardEvent = {
  kind: 'memory-full',
  worker: { role: 'engineer', task: 2, round: 1 },
  soFar: { startCommit: START_OF_TASK_2, sessions: ['s1'], failedTries: [], model, reason },
  tip: 'the saved work',
  tokens: null,
  next: 'fresh',
};

for (const [what, { events }] of [
  ['the round of the Engineer', upTo('reviewer 2 r1', AT_TASK_2)],
  ['a full memory', { plan: AT_TASK_2.plan, events: [...AT_TASK_2.events, FULL] }],
  ['only a stop', stoppedAtWork(AT_TASK_2)],
] satisfies [string, Progress][]) {
  test(`the unfinished work begins where the Engineer did, as known from ${what}`, () => {
    assert.equal(startOfTasks(events, [2, 3]), START_OF_TASK_2);
  });
}

test('work that is not begun, or no task at all, has no start', () => {
  assert.equal(startOfTasks(AT_TASK_2.events, [2, 3]), null);
  assert.equal(startOfTasks(stoppedAtWork(AT_TASK_2).events, []), null);
});

function roundOn(task: number | 'card', name: string): CardEvent {
  const step = { ...roleAfter(AT_TASK_2), task };
  return { kind: 'round', ...accepted(step), startCommit: `${name} begins`, endCommit: `${name} ends` };
}
const OTHERS = { kind: 'others-committed', from: 'theirs 1', to: 'theirs 2' } as const;

test('since then the work of others and each accepted round on anything else is kept, and no unfinished work', () => {
  const events: CardEvent[] = [
    roundOn(1, 'before it'),
    { ...OTHERS, from: 'older 1', to: 'older 2' },
    roundOn(2, 'the unfinished one'),
    OTHERS,
    roundOn(4, 'another task'),
    roundOn('card', 'the whole card'),
    roundOn(3, 'the other unfinished one'),
  ];
  assert.deepEqual(commitsToKeep(events, [2, 3], 'the unfinished one begins'), [
    { from: 'theirs 1', to: 'theirs 2' },
    { from: 'another task begins', to: 'another task ends' },
    { from: 'the whole card begins', to: 'the whole card ends' },
  ]);
});
