import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { addTicket } from './helpers/finished-project.mjs';
import {
  DONE, headingsOf, isBlocked, isComment, isDone, isMoveOf, killBeforeTheMove, noAnswer, passes, polls, pollThrough,
  pollUntil, projectToTest, script,
} from './helpers/qa-card.mjs';
import { gate } from './helpers/role-rig.mjs';
import { fake, MIN, sessionTickets } from './helpers/watch-setup.mjs';

const TICKET = 'KAN-7';
const ONE_RUN = ['Run 1: passed'];
const TWO_RUNS = [...ONE_RUN, 'Run 2: passed'];
const DESCRIPTION = '## Acceptance criteria\n\n- [ ] C1: it counts\n';

const isTicketStarted = (t) => sessionTickets(t).includes(TICKET);

// The last QA card is about to run, and every run passes. The first one ends once `open` is called.
async function lastQaRuns() {
  const t = await projectToTest({ changes: { epic: DONE, qa: DONE, lastQa: {} } });
  const { closed, open } = gate(t);
  const ids = ['KAN-5.J1'];
  script(t, { 'KAN-6 qa card': [passes(t, { ids, before: [closed] }), passes(t, { ids })] });
  await pollUntil(t, () => sessionTickets(t).length === 1, 'QA to start');
  return { t, open };
}

async function secondRunAfterTicket(t) {
  await t.move('late', 'Done');
  await pollUntil(t, () => isDone(t, 'lastQa'), 'the second run');
  assert.deepEqual(headingsOf(t, 'lastQa'), TWO_RUNS);
}

describe('temper was killed before the move of a passed run, a ticket came meanwhile, and Kaneo fails on the QA card', { concurrency: 1 }, () => {
  async function failingOnQaCard() {
    const { t, open } = await lastQaRuns();
    addTicket(t, { column: 'Ready', description: DESCRIPTION });
    open();
    await killBeforeTheMove(t, 'lastQa');
    t.fetch = (url, init) =>
      (String(url).endsWith(`/comment/${t.tasks.lastQa.id}`) && (init?.method ?? 'GET') === 'GET'
        ? Promise.resolve(Response.json({ message: 'it is 500' }, { status: 500 }))
        : globalThis.fetch(url, init));
    await polls(t, 2);
    return t;
  }

  test('the ticket waits until the QA card is in Ready, and the tests run again after it', async () => {
    const t = await failingOnQaCard();
    assert.deepEqual([isTicketStarted(t), t.columnNow('late'), t.columnNow('lastQa')], [false, 'Ready', 'In Progress']);
    t.fetch = globalThis.fetch;
    await pollUntil(t, () => t.columnNow('lastQa') === 'Ready', 'the QA card to wait for the ticket');
    await pollUntil(t, () => isBlocked(t, 'late'), 'the ticket to have its turn');
    await secondRunAfterTicket(t);
  });

  test('for 15 minutes: the ticket starts, and the old run does not count any more', async () => {
    const t = await failingOnQaCard();
    await polls(t, 4);
    assert.equal(isTicketStarted(t), false);
    writeFileSync(t.clockFile, String(15 * MIN));
    await pollUntil(t, () => isTicketStarted(t) && isBlocked(t, 'late'), 'the ticket to have its turn');
    await t.move('late', 'Done');
    t.fetch = globalThis.fetch;
    await pollUntil(t, () => isBlocked(t, 'lastQa'), 'NEEDS YOU');
    assert.deepEqual(headingsOf(t, 'lastQa'), ONE_RUN);
    await t.move('lastQa', 'Ready');
    await secondRunAfterTicket(t);
  });

  test('and the user moves the QA card to Backlog: the ticket starts', async () => {
    const t = await failingOnQaCard();
    await t.move('lastQa', 'Backlog');
    await pollUntil(t, () => isTicketStarted(t), 'the ticket to start');
  });

  test('and the user deletes the QA card and makes another: the ticket starts', async () => {
    const t = await failingOnQaCard();
    await t.client.request('DELETE', `/task/${t.tasks.lastQa.id}`);
    const { id: projectId } = t.kan.project;
    const another = fake.state.addTask({ projectId, title: 'Test it again', column: 'Backlog', labels: ['type:qa'] });
    fake.state.addRelation(t.tasks.init.id, another.id, 'subtask');
    await pollUntil(t, () => isTicketStarted(t), 'the ticket to start');
  });
});

describe('Kaneo fails at the move after a passed run', { concurrency: 1 }, () => {
  test('to Ready, and the ticket is Done before the next try: the tests run again', async () => {
    const { t, open } = await lastQaRuns();
    addTicket(t);
    open();
    let isLost = false;
    t.fetch = (url, init) => {
      if (isLost || !isComment(init, 'Moved to Ready')) return globalThis.fetch(url, init);
      isLost = true;
      return noAnswer();
    };
    await pollThrough(t, () => isLost, 'the move');
    await secondRunAfterTicket(t);
  });

  test('to Done, and a ticket comes before the next try: the QA card waits for it', async () => {
    const { t, open } = await lastQaRuns();
    open();
    let isRefused = false;
    t.fetch = (url, init) => {
      if (isRefused || !isMoveOf(t, 'lastQa', url, init)) return globalThis.fetch(url, init);
      isRefused = true;
      return noAnswer();
    };
    await pollThrough(t, () => isRefused, 'the move');
    addTicket(t);
    await pollUntil(t, () => t.columnNow('lastQa') === 'Ready', 'the QA card to wait for the ticket');
    await secondRunAfterTicket(t);
  });
});
