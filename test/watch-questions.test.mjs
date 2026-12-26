import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { BRANCH, FAILS, GATE, GOOD_WORK, HANG, teamScript } from './helpers/build-rig.mjs';
import { ANSWER, answers, asksFirst, asksUser, session } from './helpers/fix-sessions.mjs';
import { filesAt, inColumn, now, pullRequests, rolesThatRan, roleStarted, stopWatchers, watch } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { count, fake, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const USERS_ANSWER = 'Name and price.';
const GOING_ON = '🔀 temper: Moved to In Progress\n\nGoing on with your answer';
const CANNOT_HELP = "🔧 temper: An answer can't bring this card on. Do what its last NEEDS YOU comment says.";
const ASKS_USER = session(asksUser('architect'));

afterEach(stopWatchers);

const saysAnswer = (t) => t.say('s', `Answer: ${USERS_ANSWER}`);
const timesSaid = (t, text) => t.comments('s').filter((comment) => comment === text).length;
const isLetGo = (t) => waitFor(() => t.status().current === null, 'the build to be let go');
const boardReads = (t) => fake.requests.filter(({ path }) => path.startsWith(`/api/task/tasks/${t.kan.project.id}`)).length;
async function tenMorePolls(t) {
  const before = boardReads(t);
  await waitFor(() => boardReads(t) >= before + 10, 'ten more polls');
}
const architectAsksUser = () => setup({
  cards: [story()], gates: GATE, script: teamScript('KAN-1', { work: { 'architect card': [ASKS_USER, [HANG]] } }),
});

test('a Story that asks the user and then the Architect ends in review, and the next card is built meanwhile', async () => {
  const t = await setup({ cards: [story(), story({ key: 'b' })], gates: GATE, script: {
    ...teamScript('KAN-1', { work: {
      'architect card': [ASKS_USER, session(...GOOD_WORK['architect card']), session(answers('architect'))],
      'engineer 1': asksFirst('architect'),
    } }),
    ...teamScript('KAN-2', { work: { 'architect card': [FAILS] } }),
  } });
  watch(t);
  await inColumn(t, 'Blocked');
  await inColumn(t, 'Blocked', 'b');
  await saysAnswer(t);
  await roleStarted(t, 'reviewer 1');
  await roleStarted(t, 'check card');
  await inColumn(t, 'In Review');
  await waitFor(() => now(t) === 'the pull request is ready to merge', 'STATUS to say so');

  assert.deepEqual(rolesThatRan(t).filter((_, i) => sessionTickets(t)[i] === 'KAN-1'), [
    'architect card', 'architect card', 'tech-lead card', 'engineer 1', 'architect card', 'engineer 1', 'reviewer 1',
    'tech-writer card', 'qa card', 'check card',
  ]);
  assert.equal(t.needsYou('s').length, 1);
  assert.match(t.needsYou('s')[0], /The Architect asks you:/);
  assert.equal(timesSaid(t, GOING_ON), 1);
  for (const answer of [USERS_ANSWER, ANSWER]) assert.ok(t.comment('s', 'NOTES').includes(answer), `${answer} in NOTES`);
  assert.deepEqual(pullRequests(t).map(({ draft, state }) => ({ draft, state })), [{ draft: false, state: 'OPEN' }]);
  assert.deepEqual(filesAt(t, BRANCH).filter((file) => file.startsWith('.scratch/')), []);
});

test('an answer survives an outage of Kaneo and is used once', async () => {
  const t = await architectAsksUser();
  const outage = { hasStarted: false, isOver: false, failedRequests: 0 };
  const saysItHasTheAnswer = (url, { method, body }) =>
    method === 'PUT' && String(url).includes('/comment/') && String(body).includes('temper has your answer');
  watch(t, { fetch: (url, init = {}) => {
    outage.hasStarted ||= saysItHasTheAnswer(url, init);
    if (!outage.hasStarted || outage.isOver) return globalThis.fetch(url, init);
    outage.failedRequests += 1;
    throw new TypeError('ECONNREFUSED');
  } });
  await inColumn(t, 'Blocked');
  await isLetGo(t);
  await saysAnswer(t);
  await waitFor(() => t.events().includes('watch: waiting — Kaneo unreachable'), 'the outage to be noticed');
  const failedUntilNoticed = outage.failedRequests;
  await waitFor(() => outage.failedRequests >= failedUntilNoticed + 3, 'three more requests to fail');
  assert.equal(t.calls().length, 1);
  outage.isOver = true;

  await waitFor(() => t.calls().length === 2, 'the Architect to start again');
  await tenMorePolls(t);
  assert.deepEqual(rolesThatRan(t), ['architect card', 'architect card']);
  assert.equal(timesSaid(t, GOING_ON), 1);
  assert.equal(t.needsYou('s').length, 1);
  assert.equal(count(t.comment('s', 'NOTES'), USERS_ANSWER), 1);
});

test('a temper that was stopped and started says once that it lost its place, and replies once to a later answer', async () => {
  const t = await architectAsksUser();
  const watcher = watch(t);
  await inColumn(t, 'Blocked');
  await isLetGo(t);
  await watcher.stop();
  await saysAnswer(t);
  watch(t);
  await waitFor(() => t.needsYou('s').length === 2, 'the second NEEDS YOU');
  assert.match(t.needsYou('s')[1], /temper has restarted since it asked/);
  await saysAnswer(t);
  await waitFor(() => timesSaid(t, CANNOT_HELP) === 1, 'the plain reply');
  await tenMorePolls(t);
  assert.equal(t.needsYou('s').length, 2);
  assert.equal(timesSaid(t, CANNOT_HELP), 1);
  assert.equal(t.columnNow('s'), 'Blocked');
  assert.equal(t.calls().length, 1);
});
