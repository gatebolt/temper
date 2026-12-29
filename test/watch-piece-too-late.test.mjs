import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { HANG } from './helpers/build-rig.mjs';
import { timesRan, untilBlocked, untilRole } from './helpers/full-memory.mjs';
import { BUILDS_FIRST, moveAndPoll, polls, requestsAbout, splitCardAt, timesTooLate } from './helpers/moved-sub-tickets.mjs';
import { columnsNow } from './helpers/sub-tickets-on-board.mjs';
import { kill, stopWatchers } from './helpers/team-watcher.mjs';

afterEach(stopWatchers);

test('a piece that comes back while QA works stays where the user put it, and STATUS says once that it is too late', async () => {
  const t = await splitCardAt('engineer 1', { 'engineer 1': [[HANG], BUILDS_FIRST], 'qa card': [[HANG], [HANG]] });
  await moveAndPoll(t, 'second', 'Backlog');
  await t.move('first', 'Ready');
  await untilRole(t, 'qa card');
  await moveAndPoll(t, 'second', 'Ready');
  assert.deepEqual([t.columnNow('second'), timesTooLate(t), timesRan(t, 'qa card')], ['Ready', 1, 1]);
  const before = requestsAbout(t, 'second');
  await polls(t, 4);
  assert.deepEqual([requestsAbout(t, 'second') - before, timesTooLate(t)], [0, 1]);

  await kill(t);
  await untilBlocked(t);
  await t.move('s', 'Ready');
  await untilRole(t, 'qa card', 2);
  await polls(t);
  assert.deepEqual([t.columnNow('second'), timesTooLate(t)], ['Ready', 1]);

  await moveAndPoll(t, 's', 'Done');
  assert.deepEqual(columnsNow(t, ['first', 'second']), { first: 'Done', second: 'Ready' });
  const afterDone = requestsAbout(t, 'second');
  await polls(t);
  assert.deepEqual([requestsAbout(t, 'second') - afterDone, timesTooLate(t)], [0, 1]);
});
