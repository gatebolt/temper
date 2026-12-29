import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { HANG } from './helpers/build-rig.mjs';
import { PLANNED, progressOf, statusOf, timesRan, untilBlocked, untilRole } from './helpers/full-memory.mjs';
import {
  BUILDS_FIRST, BUILDS_SECOND, HALF_DONE, halfDoneAt, isInBranch, moveAndPoll, OWN_FILE, polls, splitCardAt,
} from './helpers/moved-sub-tickets.mjs';
import { TWO_PIECES } from './helpers/split-card-work.mjs';
import { columnsNow } from './helpers/sub-tickets-on-board.mjs';
import { rolesThatRan, stopWatchers } from './helpers/team-watcher.mjs';

const PIECES = ['first', 'second'];

afterEach(stopWatchers);

test('a piece that comes back after its work was taken out is planned again, once the other one is planned', async () => {
  const [splits] = TWO_PIECES['tech-lead card'];
  const t = await halfDoneAt('engineer 1', { 'engineer 1': [HALF_DONE], 'tech-lead card': [splits, [HANG], [HANG]] });
  await t.move('first', 'Backlog');
  await untilRole(t, 'tech-lead card', 2);
  assert.equal(isInBranch(t, OWN_FILE), false);
  await moveAndPoll(t, 'first', 'Ready');
  assert.doesNotMatch(progressOf(t), /brought/);
  await t.move('second', 'Grilling');
  await untilRole(t, 'tech-lead card', 3);
  assert.match(progressOf(t), /^- you: brought KAN-2 back$/m);
  assert.match(statusOf(t), /You brought KAN-2 \(Export to CSV\) back, so temper builds it with this card/);
  assert.deepEqual(columnsNow(t, PIECES), { first: 'Ready', second: 'Grilling' });
});

test('a card with every piece taken out is Blocked, and goes on with the one that comes back', async () => {
  const t = await halfDoneAt('engineer 1', { 'engineer 1': [HALF_DONE], 'engineer 2': [HANG] });
  await moveAndPoll(t, 'second', 'Backlog');
  await t.move('first', 'Backlog');
  await untilBlocked(t);
  assert.match(t.needsYou('s')[0], /You took out every sub-ticket that was not finished, so this card has nothing left to build\./);
  await polls(t);
  assert.deepEqual([t.columnNow('s'), isInBranch(t, OWN_FILE)], ['Blocked', false]);
  await t.move('second', 'Ready');
  await untilRole(t, 'engineer 2');
  assert.deepEqual(columnsNow(t, ['s', ...PIECES]), { s: 'In Progress', first: 'Backlog', second: 'In Progress' });
});

test('a sub-ticket that is moved to Ready while it is built starts its role again exactly once', async () => {
  const t = await splitCardAt('engineer 1', { 'engineer 1': [[HANG], [HANG], [HANG]] });
  await t.move('first', 'Ready');
  await untilRole(t, 'engineer 1', 2);
  await polls(t, 5);
  assert.equal(timesRan(t, 'engineer 1'), 2);
  assert.deepEqual(columnsNow(t, ['s', 'first']), { s: 'In Progress', first: 'In Progress' });
});

test('a piece that comes back while the first is still built is built and reviewed as any other', async () => {
  const t = await splitCardAt('engineer 1', {
    'engineer 1': [[HANG], BUILDS_FIRST], 'engineer 2': BUILDS_SECOND, 'tech-writer card': [HANG],
  });
  await moveAndPoll(t, 'second', 'Done');
  await moveAndPoll(t, 'second', 'In Progress');
  assert.equal(timesRan(t, 'engineer 1'), 1);
  await t.move('first', 'Ready');
  await untilRole(t, 'tech-writer card');
  await polls(t);
  assert.deepEqual(rolesThatRan(t).slice(PLANNED.length), [
    'engineer 1', 'engineer 1', 'reviewer 1', 'tech-lead card', 'engineer 2', 'reviewer 2', 'tech-writer card',
  ]);
  assert.deepEqual(columnsNow(t, PIECES), { first: 'Done', second: 'Done' });
});
