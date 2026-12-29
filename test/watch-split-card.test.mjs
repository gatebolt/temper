import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { engineerOf, HANG, TWO_TASKS } from './helpers/build-rig.mjs';
import { session } from './helpers/fix-sessions.mjs';
import { isLetGo, poll, pollUntil, untilRole } from './helpers/full-memory.mjs';
import { polls, splitCardAt } from './helpers/moved-sub-tickets.mjs';
import { gate } from './helpers/role-rig.mjs';
import {
  costOn, ENGINEER, ENGINEER_ENDED, hasRoleLabel, reportedOn, subTicketsOn, timesInStatus, toldOn,
} from './helpers/split-card-story.mjs';
import { pullRequests, stopWatchers } from './helpers/team-watcher.mjs';
import { fake } from './helpers/watch-setup.mjs';

const [FIRST_TASK] = TWO_TASKS;
const REVIEWER = 'the Reviewer (task 1)';
const ON_FIRST = [ENGINEER, REVIEWER];

afterEach(stopWatchers);

// The Engineer on KAN-2 reports once `open` is called.
async function engineerAtWork(more) {
  let engineer;
  const t = await splitCardAt('engineer 1', (rig) => {
    engineer = gate(rig);
    return { 'engineer 1': session(engineer.closed, ...engineerOf(FIRST_TASK)), ...more };
  });
  return { t, open: engineer.open };
}

test('from the claim to the pull request, each note and report is on the ticket of its role and on no other', async () => {
  const t = await splitCardAt('engineer 1', {});
  assert.deepEqual([t.labelsNow('first').includes('role:engineer'), hasRoleLabel(t, 's')], [true, false]);
  await pollUntil(t, () => t.columnNow('s') === 'In Review' && isLetGo(t), 'the card to be in review');
  const ON_SECOND = ['the Tech lead', 'the Engineer (task 2)', 'the Reviewer (task 2)'];
  const ON_PARENT = ['the Architect', 'the Tech lead', 'the Tech writer', 'QA', 'the Check'];
  for (const [key, roles] of [['first', ON_FIRST], ['second', ON_SECOND], ['s', ON_PARENT]]) {
    assert.deepEqual([toldOn(t, key), reportedOn(t, key)], [roles, roles], key);
    assert.equal(hasRoleLabel(t, key), false, key);
    assert.match(t.comment(key, 'REPORTS'), /^Attached: \[/m, key);
  }
  assert.deepEqual(['first', 'second', 's'].map((key) => costOn(t, key)), ['$0.50', '$0.75', '$2.50']);
  assert.deepEqual(subTicketsOn(t), ['- KAN-2 (Export to CSV): built, $0.50 so far', '- KAN-3 (Import from CSV): built, $0.75 so far']);
  assert.equal(timesInStatus(t, 's', ENGINEER_ENDED), 1);
  assert.deepEqual([t.comment('first', 'PROGRESS'), t.needsYou('s'), pullRequests(t).length], ['', [], 1]);
});

test('Kaneo fails on a sub-ticket for ten polls: its parent goes on, and one good poll brings both up to date', async () => {
  const { t, open } = await engineerAtWork({ 'engineer 2': [HANG] });
  const isAboutFirst = (url) => {
    const [, id] = /\/api\/comment\/(\w+)$/.exec(String(url)) ?? [];
    return id === t.tasks.first.id || fake.state.comments.some((one) => one.id === id && one.taskId === t.tasks.first.id);
  };
  t.fetch = async (url, init) => (isAboutFirst(url) ? Response.json({ message: 'No.' }, { status: 500 }) : globalThis.fetch(url, init));
  open();
  await untilRole(t, 'engineer 2');
  await polls(t, 10);
  assert.deepEqual(reportedOn(t, 'first'), []);
  assert.deepEqual([timesInStatus(t, 's', ENGINEER_ENDED), costOn(t, 's')], [1, '$1.25']);
  assert.deepEqual([t.columnNow('s'), t.needsYou('s')], ['In Progress', []]);
  t.fetch = globalThis.fetch;
  await poll(t);
  assert.deepEqual([toldOn(t, 'first'), reportedOn(t, 'first'), costOn(t, 'first')], [ON_FIRST, ON_FIRST, '$0.50']);
  assert.deepEqual([timesInStatus(t, 's', ENGINEER_ENDED), costOn(t, 's')], [1, '$1.25']);
});

test('a sub-ticket that is deleted while its Engineer works: the note and the report are on the parent, once', async () => {
  const { t, open } = await engineerAtWork({ 'reviewer 1': [HANG] });
  await t.client.request('DELETE', `/task/${t.tasks.first.id}`);
  open();
  await untilRole(t, 'reviewer 1');
  await polls(t);
  const times = (names) => names.filter((name) => name === ENGINEER).length;
  assert.deepEqual([times(toldOn(t, 's')), times(reportedOn(t, 's'))], [1, 1]);
  assert.deepEqual([timesInStatus(t, 's', ENGINEER_ENDED), costOn(t, 's')], [1, '$0.75']);
  assert.deepEqual([t.columnNow('s'), t.needsYou('s')], ['In Progress', []]);
});

test('a sub-ticket that the user takes out while its Engineer works gets the report where it is', async () => {
  const t = await splitCardAt('engineer 1', { 'engineer 1': [HANG], 'engineer 2': [HANG] });
  await t.move('first', 'Backlog');
  await untilRole(t, 'engineer 2');
  assert.deepEqual([t.columnNow('first'), reportedOn(t, 'first')], ['Backlog', [ENGINEER]]);
  assert.deepEqual([hasRoleLabel(t, 'first'), t.labelsNow('second').includes('role:engineer')], [false, true]);
  assert.equal(reportedOn(t, 's').includes(ENGINEER), false);
});
