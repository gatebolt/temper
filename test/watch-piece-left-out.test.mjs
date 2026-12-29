import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { BRANCH, HANG } from './helpers/build-rig.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { PLANNED, pollUntil, progressOf, statusOf, untilBlocked, untilRole } from './helpers/full-memory.mjs';
import {
  BUILDS_FIRST, HALF_DONE, halfDoneAt, isInBranch, moveAndPoll, OWN_FILE, polls, splitCardAt, TESTS_FIRST, timesTakenOut,
} from './helpers/moved-sub-tickets.mjs';
import { columnsNow } from './helpers/sub-tickets-on-board.mjs';
import { filesAt, kill, pullRequests, rolesThatRan, stopWatchers } from './helpers/team-watcher.mjs';

const PIECES = ['first', 'second'];
const ONLY_FIRST = 'The card was split, and these are all its criteria: C1. They count, whatever the card lists now.';

afterEach(stopWatchers);

const inReview = (t) => pollUntil(t, () => t.columnNow('s') === 'In Review', 'the card to be in review');
const promptOf = (t, worker) => t.prompts()[rolesThatRan(t).lastIndexOf(worker)];

test('a card whose waiting piece is taken out ends in a pull request without it, also after a new start', async () => {
  const t = await splitCardAt('engineer 1', { 'engineer 1': [[HANG], BUILDS_FIRST], 'qa card': TESTS_FIRST });
  await moveAndPoll(t, 'second', 'Backlog');
  assert.deepEqual(rolesThatRan(t), [...PLANNED, 'engineer 1']);
  assert.match(progressOf(t), /^- you: took KAN-3 out$/m);
  await kill(t);
  await untilBlocked(t);
  await t.move('s', 'Ready');
  await inReview(t);
  assert.deepEqual(rolesThatRan(t), [
    ...PLANNED, 'engineer 1', 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'check card',
  ]);
  for (const worker of ['tech-writer card', 'qa card', 'check card']) assert.ok(promptOf(t, worker).includes(ONLY_FIRST), worker);
  assert.match(statusOf(t), /You took KAN-3 \(Import from CSV\) out, so this card is built without it/);
  assert.match(pullRequests(t)[0].body, /Taken out before it was finished[^\n]*\n- KAN-3 \(Import from CSV\): C2/);
  assert.deepEqual(columnsNow(t, PIECES), { first: 'Done', second: 'Backlog' });
});

test('a half built piece that is moved to Done is stopped, and nothing of it is in the branch or on GitHub', async () => {
  const t = await halfDoneAt('engineer 1', { 'engineer 1': [HALF_DONE], 'tech-writer card': [HANG] });
  assert.ok(isInBranch(t, OWN_FILE));
  await t.move('first', 'Done');
  await untilRole(t, 'tech-writer card');
  await polls(t);
  assert.deepEqual(rolesThatRan(t), [
    ...PLANNED, 'engineer 1', 'tech-lead card', 'engineer 2', 'reviewer 2', 'tech-writer card',
  ]);
  assert.deepEqual([isInBranch(t, OWN_FILE), filesAt(t, BRANCH).includes(OWN_FILE), timesTakenOut(t)], [false, false, 1]);
  assert.deepEqual(columnsNow(t, PIECES), { first: 'Done', second: 'Done' });
  assert.equal(t.needsYou('s').length, 0);
});

test('a question on the parent ends once its piece is taken out, also after a new start, and holding it does not end it', async () => {
  const t = await splitCardAt('engineer 1', { 'engineer 1': [session(asksUser('engineer'))], 'engineer 2': [HANG] });
  await untilBlocked(t);
  await moveAndPoll(t, 'first', 'Grilling');
  assert.equal(t.columnNow('s'), 'Blocked');
  await kill(t);
  await polls(t);
  assert.equal(t.columnNow('s'), 'Blocked');
  await t.move('first', 'Backlog');
  await untilRole(t, 'engineer 2');
  assert.deepEqual(columnsNow(t, ['s', ...PIECES]), { s: 'In Progress', first: 'Backlog', second: 'In Progress' });
  assert.equal(t.needsYou('s').length, 1);
});
