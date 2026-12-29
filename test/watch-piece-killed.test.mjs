import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { BRANCH, HANG, TEST } from './helpers/build-rig.mjs';
import { inRepo, killedWhen, progressOf, SLUG, untilBlocked, untilRole } from './helpers/full-memory.mjs';
import {
  HALF_DONE, HALF_DONE_IN_SHARED, halfDoneAt, isInBranch, isUntouched, moveAndPoll, OWN_FILE, polls, timesTakenOut,
} from './helpers/moved-sub-tickets.mjs';
import { filesAt, kill, stopWatchers } from './helpers/team-watcher.mjs';
import { ID } from './helpers/watch-setup.mjs';

const isRecorded = (t) => /^- you: took KAN-2 out$/m.test(progressOf(t));

afterEach(stopWatchers);

for (const [when, isReached] of [
  ['once the role was stopped', (t) => progressOf(t).includes('you moved KAN-2') && !isRecorded(t)],
  ['between the move on the card and the undo', (t) => isRecorded(t) && timesTakenOut(t) === 0],
  ['between the undo and its line on the card', (t) => timesTakenOut(t) === 1],
  ['after the undo is on the card', (t) => /^- temper: dropped task 1 of KAN-2/m.test(progressOf(t))],
]) {
  test(`temper that is killed ${when} leaves nothing half done, with one undo`, async () => {
    const t = await halfDoneAt('engineer 1', { 'engineer 1': [HALF_DONE], 'engineer 2': [HANG] });
    await t.move('first', 'Done');
    await killedWhen(t, () => isReached(t), when);
    await untilBlocked(t);
    await t.move('s', 'Ready');
    await untilRole(t, 'engineer 2');
    await polls(t);
    assert.deepEqual([timesTakenOut(t), isInBranch(t, OWN_FILE), isUntouched(t)], [1, false, true]);
    assert.deepEqual([filesAt(t, BRANCH).includes(OWN_FILE), t.columnNow('first')], [false, 'Done']);
  });
}

test('temper that is killed once the move is on the card still asks about a file that others changed too', async () => {
  const t = await halfDoneAt('engineer 1', { 'engineer 1': [HALF_DONE_IN_SHARED, [HANG]], 'engineer 2': [HANG] });
  await moveAndPoll(t, 's', 'Backlog');
  writeFileSync(join(t.clone(), '.claude', 'worktrees', SLUG, TEST), 'mine\n');
  inRepo(t, 'add', TEST);
  inRepo(t, ...ID, 'commit', '-qm', 'test: my own');
  await t.move('s', 'Ready');
  await untilRole(t, 'engineer 1', 2);
  await t.move('first', 'Done');
  await killedWhen(t, () => isRecorded(t), 'the move to be on the card');
  await untilBlocked(t);
  await t.move('s', 'Ready');
  await untilBlocked(t, 2);
  assert.match(t.needsYou('s')[1], new RegExp(`other work in them too[^]*${TEST}`));
  assert.ok(isInBranch(t, OWN_FILE));

  await kill(t);
  await t.move('s', 'Ready');
  await untilRole(t, 'engineer 2');
  assert.deepEqual([isInBranch(t, TEST), isInBranch(t, OWN_FILE), t.needsYou('s').length], [true, false, 2]);
});
