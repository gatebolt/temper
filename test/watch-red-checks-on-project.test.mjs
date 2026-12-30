import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { atEachWrite } from './helpers/each-write.mjs';
import {
  addTicket, moveToOtherProject, openedPullRequest, poll, polls, PROJECT, push, recordOf, restart, setPullRequest, takeOutOfProject,
} from './helpers/finished-project.mjs';
import { goToNewComputer } from './helpers/new-computer.mjs';
import { claimAgain, claimNothing } from './helpers/project-with-main.mjs';
import { pullRequests } from './helpers/team-watcher.mjs';
import { pollUntil } from './helpers/typed-cards.mjs';
import { BOT_PASSWORD, count, fake, leaveOut, leaveToLanding } from './helpers/watch-setup.mjs';

const BUG = /^Red checks on the project's pull request/;
const FAILED = { status: 'completed', conclusion: 'failure' };
const RED = [{ id: 77, workflow_id: 1, event: 'pull_request', ...FAILED, jobs: [{ id: 770, name: 'test', ...FAILED }] }];
const LOG = `${'an old line\n'.repeat(1_000)}FAIL: the link is wrong for ${BOT_PASSWORD}`;

const bugsOf = async (t) => (await t.kan.board.listCards()).filter(({ title }) => BUG.test(title));
const columnsOf = (cards) => cards.map(({ column }) => column);
const headOf = (t) => t.onRemote(`refs/heads/${PROJECT}`);
const turnRed = (t) => setPullRequest(t, 1, { runs: RED, checks: [] });
const turnGreen = (t, number = 1) => setPullRequest(t, number, { runs: [], checks: ['pass'] });
const stateOf = (t) => [pullRequests(t)[0].draft, recordOf(t).phase, t.columnNow('init')];
const HELD_BACK = [true, 'building', 'In Progress'];

async function opened() {
  const t = await openedPullRequest();
  claimNothing(t);
  t.setGh({ workflows: { 1: 'CI' }, jobLogs: { 770: LOG } });
  return t;
}

async function withBug() {
  const t = await opened();
  turnRed(t);
  await poll(t);
  await know(t, 'bug');
  return t;
}

// So that a test can move the newest one by its key.
async function know(t, key) {
  const { id } = (await bugsOf(t)).at(-1);
  t.tasks[key] = Object.assign(fake.state.tasks.find((task) => task.id === id), { projectId: t.kan.project.id });
}

// The fix is on the project branch, and the user has run the tests again.
async function fixedBy(t, key) {
  push(t, { [`${key}.txt`]: 'a fix\n' }, PROJECT);
  await t.move(key, 'Done');
  await t.move('lastQa', 'Done');
}

describe('red checks on the last pull request', () => {
  test('one Bug card with the end of the log, and the pull request is a draft until it is Done', async () => {
    const t = await withBug();
    const [bug, ...others] = await bugsOf(t);
    const { title, type, column, parentId, description } = bug;
    assert.deepEqual({ title, type, column, parentId, others }, {
      title: "Red checks on the project's pull request: CI / test", type: 'bug', column: 'Ready', parentId: t.tasks.init.id, others: [],
    });
    assert.ok(description.startsWith(`Red checks on pull request 1, at ${headOf(t).slice(0, 12)}\n`), description);
    assert.match(description, /an old line\nFAIL: the link is wrong for \*\*\*\n```/);
    assert.equal(description.includes(BOT_PASSWORD), false);
    const qaCard = await t.card('lastQa');
    assert.deepEqual([qaCard.column, qaCard.blockedBy.includes(bug.id)], ['Ready', true]);
    assert.deepEqual(stateOf(t), HELD_BACK);
    assert.deepEqual(t.needsYou('init'), []);
  });

  test('no second one in five polls, after a restart, after new commits and on a new computer', async () => {
    const t = await withBug();
    await polls(t, 5);
    restart(t);
    push(t, { 'more.txt': 'more\n' }, PROJECT);
    await polls(t, 2);
    await goToNewComputer(t);
    claimNothing(t);
    await polls(t, 2);
    assert.deepEqual([columnsOf(await bugsOf(t)), stateOf(t)], [['Ready'], HELD_BACK]);
  });

  test('red on main too: the user is asked, and there is no card', async () => {
    const t = await opened();
    turnRed(t);
    t.setGh({ commits: { [t.onRemote('refs/heads/main')]: { runs: [{ ...RED[0], id: 70, event: 'push' }] } } });
    await polls(t, 2);
    assert.deepEqual([await bugsOf(t), t.columnNow('init'), t.needsYou('init').length], [[], 'Blocked', 1]);
    assert.match(t.needsYou('init')[0], /The check CI \/ test failed on the pull request \S+, and it fails on main too/);
  });

  test('the bug is fixed: the pull request is ready with the bug in its text, and goes to In Review', async () => {
    const t = await withBug();
    await leaveToLanding(t, 'bug', 'feat/KAN-4-fix', { 'fix.txt': 'fixed\n' }, { from: PROJECT });
    await poll(t);
    turnGreen(t, 2);
    await pollUntil(t, () => t.columnNow('bug') === 'Done', 'the fix to be merged');
    assert.equal(pullRequests(t)[0].draft, true, 'its tests have not run again');
    turnGreen(t);
    await t.move('lastQa', 'Done');
    await polls(t, 2);
    const [{ draft, body }] = pullRequests(t);
    assert.deepEqual([draft, t.columnNow('init')], [false, 'In Review']);
    assert.match(body, /\nBugs found and fixed on the way: 1 \(\[KAN-4: Red checks on the project's pull request: CI \/ test\]\(\S+\)\)\n/);
    assert.match(body, /\n\| \[KAN-4: \S.*\| #2 \| none \|\n/);
  });

  test('the last QA card has its turn after the Bug card, and goes to the user as today', async () => {
    const t = await withBug();
    await t.move('bug', 'Done');
    claimAgain(t);
    await pollUntil(t, () => t.columnNow('lastQa') === 'Blocked', 'the last QA card to be asked about');
    assert.match(t.needsYou('lastQa').at(-1), /temper can't run a QA card yet/);
    assert.deepEqual(stateOf(t), HELD_BACK);
  });
});

for (const [how, instead] of [
  ['does nothing', async () => { throw new TypeError('ECONNREFUSED'); }],
  ['does it, and the answer is lost', async (...request) => {
    await globalThis.fetch(...request);
    throw new TypeError('socket hang up');
  }],
]) {
  test(`at each write Kaneo ${how}: one Bug card`, async () => {
    const t = await opened();
    turnRed(t);
    atEachWrite(t, instead);
    for (let tries = 1; stateOf(t).join() !== HELD_BACK.join(); tries += 1) {
      assert.ok(tries < 25, `it never ends: ${stateOf(t)}`);
      await poll(t).catch(() => {});
      if (tries % 3 === 0) restart(t);
    }
    t.fetch = globalThis.fetch;
    await polls(t, 2);
    const [bug, ...others] = await bugsOf(t);
    assert.deepEqual([others, bug.type, bug.column, bug.parentId], [[], 'bug', 'Ready', t.tasks.init.id]);
    assert.equal(t.columnNow('lastQa'), 'Ready');
    assert.deepEqual(t.needsYou('init'), []);
  });
}

describe('the checks stay red', () => {
  test('on the commit whose Bug card is Done: the user is asked, with a link to it', async () => {
    const t = await withBug();
    await t.move('bug', 'Done');
    await t.move('lastQa', 'Done');
    await polls(t, 3);
    assert.deepEqual([(await bugsOf(t)).length, t.columnNow('init'), t.needsYou('init').length], [1, 'Blocked', 1]);
    assert.match(t.needsYou('init')[0], /the checks are still red after \[KAN-4: Red checks on the project's pull request: CI \/ test\]\(http/);
    assert.equal(count(t.comments('init').join('\n'), 'CI failed:'), 1);
  });

  test('after two Bug cards: the user is asked, with links to both', async () => {
    const t = await withBug();
    await fixedBy(t, 'bug');
    await polls(t, 2);
    assert.deepEqual(columnsOf(await bugsOf(t)), ['Done', 'Ready']);
    await know(t, 'bug2');
    await fixedBy(t, 'bug2');
    await polls(t, 3);
    assert.deepEqual([columnsOf(await bugsOf(t)), t.columnNow('init')], [['Done', 'Done'], 'Blocked']);
    assert.match(t.needsYou('init')[0], /still red after \[KAN-4: \S.*\]\(\S+\), \[KAN-5: \S.*\]\(\S+\)/);
  });
});

test('the user takes the Bug card out of the project: it stays out, and the user is asked', async () => {
  const t = await withBug();
  takeOutOfProject(t, 'bug');
  await t.move('lastQa', 'Done');
  await polls(t, 3);
  assert.deepEqual([(await bugsOf(t)).map(({ parentId }) => parentId), t.columnNow('init')], [[null], 'Blocked']);
  assert.match(t.needsYou('init')[0], /\[KAN-4: Red checks \S.*\]\(\S+\) is for them, but is not a part of this project any more/);
});

describe('the user moves the Bug card to another project: it stays there, there is no second one, and the user is asked', () => {
  for (const [when, change] of [
    ['on the same commit', () => {}],
    ['after a new commit', (t) => push(t, { 'more.txt': 'more\n' }, PROJECT)],
  ]) {
    test(when, async () => {
      const t = await withBug();
      const other = moveToOtherProject(t, 'bug');
      change(t);
      await t.move('lastQa', 'Done');
      await polls(t, 4);
      assert.deepEqual((await bugsOf(t)).map(({ parentId }) => parentId), [other]);
      assert.deepEqual([pullRequests(t)[0].draft, t.columnNow('init'), t.needsYou('init').length], [false, 'Blocked', 1]);
      assert.match(t.needsYou('init')[0], /\[KAN-4: Red checks \S.*\]\(\S+\) is for them, but is not a part of this project any more/);
    });
  }
});

describe('one list lacks a card', () => {
  test('the last QA card, as the Bug card is made: it still has its turn after it', async () => {
    const t = await opened();
    turnRed(t);
    const host = t.hosts['o/app'];
    const { jobLog } = host;
    host.jobLog = (...args) => {
      leaveOut(t, 'lastQa');
      return jobLog(...args);
    };
    await poll(t);
    const [bug, ...others] = await bugsOf(t);
    const qaCard = await t.card('lastQa');
    assert.deepEqual([others, bug.column, qaCard.column, qaCard.blockedBy.includes(bug.id)], [[], 'Ready', 'Ready', true]);
  });

  test('the Bug card that is Done: the user is told that the checks are still red after it', async () => {
    const t = await withBug();
    await t.move('bug', 'Done');
    await t.move('lastQa', 'Done');
    await poll(t);
    assert.equal(t.columnNow('init'), 'In Progress');
    leaveOut(t, 'bug');
    await poll(t);
    assert.match(t.needsYou('init')[0], /the checks are still red after \[KAN-4: /);
  });
});

describe('the user adds a ticket of their own', () => {
  test('after the question, and moves the Initiative to Ready: a draft until it is Done, and no second question', async () => {
    const t = await withBug();
    await fixedBy(t, 'bug');
    await polls(t, 2);
    await know(t, 'bug2');
    await fixedBy(t, 'bug2');
    await polls(t, 2);
    assert.equal(t.columnNow('init'), 'Blocked');
    addTicket(t);
    await t.move('init', 'Ready');
    await polls(t, 2);
    assert.deepEqual([stateOf(t), t.needsYou('init').length], [HELD_BACK, 1]);
    push(t, { 'late.txt': 'the right fix\n' }, PROJECT);
    await t.move('late', 'Done');
    turnGreen(t);
    await polls(t, 2);
    assert.deepEqual([pullRequests(t)[0].draft, t.columnNow('init'), t.needsYou('init').length], [false, 'In Review', 1]);
  });

  test('before the checks are red: they are not looked at, and there is no Bug card', async () => {
    const t = await opened();
    addTicket(t);
    turnRed(t);
    await polls(t, 2);
    assert.deepEqual([await bugsOf(t), stateOf(t)], [[], HELD_BACK]);
  });
});

for (const column of ['Backlog', 'Blocked']) {
  test(`the user moves the Initiative to ${column} while its checks are red: there is no card`, async () => {
    const t = await opened();
    turnRed(t);
    await t.move('init', column);
    await polls(t, 2);
    assert.deepEqual([await bugsOf(t), t.columnNow('init')], [[], column]);
  });
}
