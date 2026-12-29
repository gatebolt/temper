import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { HANG } from './helpers/build-rig.mjs';
import { PLANNED, pollUntil, progressOf, untilBlocked, untilRole } from './helpers/full-memory.mjs';
import {
  addOtherCard, BUILDS_FIRST, HALF_DONE, halfDoneAt, isInBranch, moveAndPoll, OWN_FILE, polls, splitCardAt,
} from './helpers/moved-sub-tickets.mjs';
import { TWO_PIECES } from './helpers/split-card-work.mjs';
import { columnsNow } from './helpers/sub-tickets-on-board.mjs';
import { kill, rolesThatRan, stopWatchers } from './helpers/team-watcher.mjs';
import { fake, sessionTickets } from './helpers/watch-setup.mjs';

const PIECES = ['first', 'second'];

afterEach(stopWatchers);

test('a half built piece that is put on hold Blocks the parent, so that another card is built', async () => {
  const t = await halfDoneAt('engineer 1', { 'engineer 1': [HALF_DONE] });
  await t.move('first', 'Grilling');
  await untilBlocked(t);
  assert.match(t.needsYou('s')[0], /This card waits for KAN-2 \(Export to CSV\), as you moved it to a column where temper builds nothing\./);
  assert.ok(isInBranch(t, OWN_FILE));
  addOtherCard(t);
  await pollUntil(t, () => sessionTickets(t).includes('KAN-4'), 'the other card to be built');
  assert.deepEqual(columnsNow(t, ['s', ...PIECES]), { s: 'Blocked', first: 'Grilling', second: 'Ready' });
});

test('a half built piece that comes back goes on with its work, also after a new start', async () => {
  const t = await halfDoneAt('engineer 1', { 'engineer 1': [HALF_DONE, [HANG]] });
  await t.move('first', 'Grilling');
  await untilBlocked(t);
  await kill(t);
  await polls(t);
  assert.equal(t.columnNow('s'), 'Blocked');
  await t.move('first', 'In Progress');
  await untilRole(t, 'engineer 1', 2);
  assert.ok(isInBranch(t, OWN_FILE));
  assert.deepEqual([t.columnNow('s'), t.needsYou('s').length], ['In Progress', 1]);
});

test('a parent that the user moves to Ready while its half built piece is on hold is Blocked again, and goes on once the piece is back in Ready', async () => {
  const t = await halfDoneAt('engineer 1', { 'engineer 1': [HALF_DONE, [HANG]] });
  await t.move('first', 'Grilling');
  await untilBlocked(t);
  await t.move('s', 'Ready');
  await untilBlocked(t, 2);
  assert.match(progressOf(t), /^- you: put KAN-2 on hold$/m);
  assert.deepEqual(rolesThatRan(t), [...PLANNED, 'engineer 1']);
  await t.move('first', 'Ready');
  await untilRole(t, 'engineer 1', 2);
  assert.deepEqual(columnsNow(t, ['s', ...PIECES]), { s: 'In Progress', first: 'In Progress', second: 'Ready' });
});

test('a piece that is put on hold while it waits stops nobody, and is waited for once the others are built', async () => {
  const t = await splitCardAt('engineer 1', { 'engineer 1': [[HANG], BUILDS_FIRST], 'engineer 2': [HANG] });
  await moveAndPoll(t, 'second', 'Blocked');
  assert.match(progressOf(t), /^- you: put KAN-3 on hold$/m);
  assert.deepEqual(rolesThatRan(t), [...PLANNED, 'engineer 1']);
  await t.move('first', 'Ready');
  await untilBlocked(t);
  assert.deepEqual(rolesThatRan(t), [...PLANNED, 'engineer 1', 'engineer 1', 'reviewer 1']);
  assert.match(t.needsYou('s')[0], /This card waits for KAN-3 \(Import from CSV\)/);
  await t.move('second', 'Ready');
  await untilRole(t, 'engineer 2');
  assert.deepEqual(columnsNow(t, PIECES), { first: 'Done', second: 'In Progress' });
});

test('a piece that is put on hold while it is planned stops its Tech lead, and is planned anew once it is back', async () => {
  const [splits] = TWO_PIECES['tech-lead card'];
  const t = await splitCardAt('engineer 1', {
    'engineer 1': BUILDS_FIRST, 'tech-lead card': [splits, [HANG], [HANG]],
  });
  await untilRole(t, 'tech-lead card', 2);
  await t.move('second', 'Testing');
  await untilBlocked(t);
  assert.match(progressOf(t), /^- you: put KAN-3 on hold, while it was being planned$/m);
  await t.move('second', 'Ready');
  await untilRole(t, 'tech-lead card', 3);
  assert.equal(t.columnNow('s'), 'In Progress');
});

test('a held sub-ticket that the user deletes keeps its parent waiting no longer', async () => {
  const t = await halfDoneAt('engineer 1', { 'engineer 1': [HALF_DONE, [HANG]] });
  await t.move('first', 'Grilling');
  await untilBlocked(t);
  fake.state.tasks = fake.state.tasks.filter(({ id }) => id !== t.tasks.first.id);
  await untilRole(t, 'engineer 1', 2);
  assert.equal(t.columnNow('s'), 'In Progress');
});
