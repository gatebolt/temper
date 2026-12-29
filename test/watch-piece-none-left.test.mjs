import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { HANG } from './helpers/build-rig.mjs';
import { progressOf, statusOf, untilBlocked, untilRole } from './helpers/full-memory.mjs';
import { HALF_DONE, halfDoneAt, moveAndPoll, polls } from './helpers/moved-sub-tickets.mjs';
import { columnsNow } from './helpers/sub-tickets-on-board.mjs';
import { kill, stopWatchers } from './helpers/team-watcher.mjs';
import { count } from './helpers/watch-setup.mjs';

const TAKEN_OUT = 'You took KAN-3 (Import from CSV) out, so this card is built without it';

afterEach(stopWatchers);

for (const [when, beforeTheMove] of [
  ['', async () => {}],
  [' after a new start', async (t) => { await kill(t); await polls(t); }],
]) {
  test(`a parent whose last sub-ticket is taken out while it is on hold asks once what to do now${when}`, async () => {
    const t = await halfDoneAt('engineer 1', { 'engineer 1': [HALF_DONE], 'engineer 2': [HANG] });
    await moveAndPoll(t, 'second', 'Grilling');
    await t.move('first', 'Backlog');
    await untilBlocked(t);
    assert.match(t.needsYou('s')[0], /This card waits for KAN-3 \(Import from CSV\)/);
    await beforeTheMove(t);
    await t.move('second', 'Backlog');
    await untilBlocked(t, 2);
    assert.match(t.needsYou('s')[1], /You took out every sub-ticket that was not finished, so this card has nothing left to build\./);
    assert.match(progressOf(t), /^- you: took KAN-3 out$/m);

    await polls(t, 5);
    await kill(t);
    await polls(t, 5);
    assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, count(statusOf(t), TAKEN_OUT)], ['Blocked', 2, 1]);

    await t.move('second', 'Ready');
    await untilRole(t, 'engineer 2');
    assert.deepEqual(columnsNow(t, ['s', 'first', 'second']), { s: 'In Progress', first: 'Backlog', second: 'In Progress' });
  });
}
