import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { GOOD_WORK, HANG } from './helpers/build-rig.mjs';
import { session } from './helpers/fix-sessions.mjs';
import { PLANNED, pollUntil, progressOf, timesRan, untilBlocked, untilRole } from './helpers/full-memory.mjs';
import { BUILDS_FIRST, BUILDS_SECOND, moveAndPoll, polls, splitCardAt, TESTS_FIRST } from './helpers/moved-sub-tickets.mjs';
import { columnsNow } from './helpers/sub-tickets-on-board.mjs';
import { kill, rolesThatRan, stopWatchers } from './helpers/team-watcher.mjs';

const BROUGHT_BACK = /^- you: brought KAN-3 back$/m;
const TESTS_BOTH = session(...GOOD_WORK['qa card']);

afterEach(stopWatchers);

test('a piece that comes back while QA works is built once QA has ended, also after a new start, and then QA tests again', async () => {
  const t = await splitCardAt('engineer 1', {
    'engineer 1': [[HANG], BUILDS_FIRST], 'engineer 2': BUILDS_SECOND, 'qa card': [[HANG], TESTS_FIRST, TESTS_BOTH],
  });
  await moveAndPoll(t, 'second', 'Backlog');
  await t.move('first', 'Ready');
  await untilRole(t, 'qa card');
  await moveAndPoll(t, 'second', 'Ready');
  assert.doesNotMatch(progressOf(t), BROUGHT_BACK);
  assert.equal(timesRan(t, 'qa card'), 1);

  await kill(t);
  await untilBlocked(t);
  await polls(t);
  assert.equal(t.columnNow('second'), 'Ready');
  await t.move('s', 'Ready');
  await pollUntil(t, () => t.columnNow('s') === 'In Review', 'the card to be in review');
  assert.match(progressOf(t), BROUGHT_BACK);
  assert.deepEqual(rolesThatRan(t), [
    ...PLANNED, 'engineer 1', 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'qa card',
    'tech-lead card', 'engineer 2', 'reviewer 2', 'tech-writer card', 'qa card', 'check card',
  ]);
  assert.deepEqual(columnsNow(t, ['first', 'second']), { first: 'Done', second: 'Done' });
});
