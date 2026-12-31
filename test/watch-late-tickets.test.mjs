import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { HANG } from './helpers/build-rig.mjs';
import { addTicket, movesOf } from './helpers/finished-project.mjs';
import { LAST, LEAD, readyByHand, readyToMerge, runsOfLastQa, TICKET, ticketsOf, untilReady, untilSaid, WANTS, writes } from './helpers/project-comments.mjs';
import { isMoveOf, noAnswer, poll, polls, pollThrough } from './helpers/qa-card.mjs';
import { pullRequests, rolesThatRan, stopWatchers } from './helpers/team-watcher.mjs';
import { fake } from './helpers/watch-setup.mjs';

afterEach(stopWatchers);

const isDraft = (t) => pullRequests(t).find(({ number }) => number === LAST).draft;
const timesBroughtBack = (t) => movesOf(t, 'lastQa').split('so its tests run again after').length - 1;

for (const [how, link] of [
  ['not linked to it', () => {}],
  ['linked to it by the user', (t) => fake.state.addRelation(t.tasks.late.id, t.tasks.lastQa.id, 'blocks')],
]) {
  test(`a ticket that comes after the last QA card is Done, ${how}, brings that card back, and it runs again`, async () => {
    const t = await readyToMerge();
    addTicket(t, { column: 'Blocked' });
    link(t);
    await poll(t);
    assert.deepEqual([t.columnNow('lastQa'), isDraft(t), timesBroughtBack(t)], ['Ready', true, 1]);
    assert.match(movesOf(t, 'lastQa'), /\[KAN-4: Count the clicks\]\(\S+\) changes the project, so its tests run again after it/);
    await polls(t, 3);
    assert.deepEqual([runsOfLastQa(t).length, isDraft(t)], [1, true]);
    await t.move('late', 'Done');
    await untilReady(t);
    assert.equal(runsOfLastQa(t).length, 2);
    assert.match(pullRequests(t).find(({ number }) => number === LAST).body, /Whole app tested: passed, /);
  });
}

describe('the last QA card stays in Done', { concurrency: 1 }, () => {
  for (const column of ['Backlog', 'Grilling', 'Done']) {
    test(`for a ticket in ${column}`, async () => {
      const t = await readyToMerge();
      addTicket(t, { column });
      await polls(t, 3);
      assert.deepEqual([t.columnNow('lastQa'), runsOfLastQa(t).length], ['Done', 1]);
    });
  }

  test('for a ticket of a comment that is not understood yet', async () => {
    const t = await readyToMerge({ [`${TICKET} ${LEAD}`]: [HANG] });
    writes(t, 7, WANTS);
    await untilSaid(t, 'made');
    await pollThrough(t, () => rolesThatRan(t).includes(LEAD), 'the Tech lead to start');
    await polls(t, 3);
    assert.deepEqual([ticketsOf(t).length, t.columnNow('lastQa')], [1, 'Done']);
  });

  test('when the user has put it there, whatever ticket comes', async () => {
    const t = await readyByHand();
    addTicket(t, { column: 'Blocked' });
    await polls(t, 3);
    assert.deepEqual([t.columnNow('lastQa'), timesBroughtBack(t)], ['Done', 0]);
  });

  test('when the user puts it there again after temper has brought it back', async () => {
    const t = await readyToMerge();
    addTicket(t, { column: 'Blocked' });
    await poll(t);
    await t.move('lastQa', 'Done');
    await polls(t, 3);
    assert.deepEqual([t.columnNow('lastQa'), timesBroughtBack(t)], ['Done', 1]);
  });
});

for (const [how, isMoved] of [['moves it and loses the answer', true], ['does not move it', false]]) {
  test(`Kaneo ${how}: it is moved once`, async () => {
    const t = await readyToMerge();
    addTicket(t, { column: 'Blocked' });
    let failures = 0;
    t.fetch = async (url, init) => {
      if (failures > 0 || !isMoveOf(t, 'lastQa', url, init)) return globalThis.fetch(url, init);
      failures += 1;
      if (isMoved) await globalThis.fetch(url, init);
      return noAnswer();
    };
    await pollThrough(t, () => failures === 1, 'the move');
    await polls(t, 3);
    const { id } = t.tasks.lastQa;
    const history = await t.kan.board.history(id);
    const toReady = history.filter(({ type, eventData }) => type === 'status_changed' && eventData.newStatus === 'ready');
    assert.deepEqual([t.columnNow('lastQa'), toReady.length], ['Ready', 2]);
  });
}
