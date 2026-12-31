import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { MOVE_MARKER } from '../lib/board.ts';
import { questionForUser } from '../lib/team/core/decisions/stops.ts';
import { needsYouText } from '../lib/team/core/ticket/needs-you.ts';
import { prStore } from '../lib/prs.ts';
import { DESCRIPTION, GOOD_WORK, HANG, teamScript, TITLE } from './helpers/build-rig.mjs';
import { session } from './helpers/fix-sessions.mjs';
import {
  addTicket, callsToGh, DESIGN, finishedProject, inReview, inRemote, movesOf, openedPullRequest, poll, polls, PROJECT, projectAtItsEnd,
  push, recordOf, restart, setPullRequest,
} from './helpers/finished-project.mjs';
import { goToNewComputer } from './helpers/new-computer.mjs';
import { filesAt, pullRequests, rolesThatRan } from './helpers/team-watcher.mjs';
import { pollUntil } from './helpers/typed-cards.mjs';
import { fake, leaveOut, leaveToLanding, sessionTickets } from './helpers/watch-setup.mjs';

const LATE = 'feat/KAN-4-count-the-clicks';
const mergesAsked = (t) => callsToGh(t).filter((argv) => argv.includes('PUT')).length;
const states = (t) => pullRequests(t).map(({ number, state }) => [number, state]);
const lastOne = (t) => pullRequests(t).at(-1);
const phaseOf = (t) => recordOf(t)?.phase ?? null;

describe('on a new computer', () => {
  test('the open pull request is followed again', async () => {
    const t = await inReview();
    await goToNewComputer(t);
    await polls(t, 2);
    assert.deepEqual([states(t), phaseOf(t), t.columnNow('init')], [[[1, 'OPEN']], 'review', 'In Review']);
    assert.deepEqual([recordOf(t).kind, t.needsYou('init')], ['project', []]);
  });

  for (const [state, column] of [['MERGED', 'Done'], ['CLOSED', 'Backlog']]) {
    test(`one that was ${state.toLowerCase()} meanwhile brings the Initiative to ${column}`, async () => {
      const t = await inReview();
      await goToNewComputer(t);
      setPullRequest(t, 1, { state });
      await polls(t, 3);
      assert.deepEqual([states(t), t.columnNow('init'), recordOf(t)], [[[1, state]], column, null]);
    });
  }

  test('one that was merged, and whose branch GitHub deleted, brings the Initiative to Done', async () => {
    const t = await inReview();
    await goToNewComputer(t);
    setPullRequest(t, 1, { state: 'MERGED' });
    inRemote(t, 'update-ref', '-d', `refs/heads/${PROJECT}`);
    await polls(t, 3);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init')], ['Done', []]);
  });
});

describe('the user closes it, and the Initiative goes to Backlog', () => {
  for (const [where, goThere] of [['here', () => {}], ['after a restart', restart], ['on a new computer', goToNewComputer]]) {
    test(`moved back to Ready, a new one opens: ${where}`, async () => {
      const t = await inReview();
      setPullRequest(t, 1, { state: 'CLOSED' });
      await polls(t, 2);
      assert.deepEqual([t.columnNow('init'), states(t)], ['Backlog', [[1, 'CLOSED']]]);
      await goThere(t);
      await t.move('init', 'Ready');
      await poll(t);
      assert.deepEqual([t.columnNow('init'), states(t)], ['In Progress', [[1, 'CLOSED'], [2, 'OPEN']]]);
      assert.equal(recordOf(t).number, 2);
      assert.match((await t.card('init')).description, /^PR: https:\/\/github\.com\/o\/app\/pull\/2\n\nThe ask/);
    });
  }
});

test('the user merges it: Done, and the project branch is left to GitHub', async () => {
  const t = await inReview();
  setPullRequest(t, 1, { state: 'MERGED' });
  await polls(t, 2);
  assert.equal(t.columnNow('init'), 'Done');
  assert.match(movesOf(t), /Merged: https:\/\/github\.com\/o\/app\/pull\/1/);
  assert.notEqual(t.onRemote(`refs/heads/${PROJECT}`), null);
  assert.equal(recordOf(t), null);
});

test('the user merges it and moves the card to Done: a later ticket gets a new one, also when GitHub fails once', async () => {
  const t = await inReview();
  setPullRequest(t, 1, { state: 'MERGED' });
  await t.move('init', 'Done');
  await poll(t);
  addTicket(t, { column: 'Done' });
  push(t, { 'late.txt': 'later work\n' }, PROJECT);
  await t.move('init', 'Ready');
  t.setGh({ openSays: 'HTTP 502: Bad Gateway' });
  await poll(t);
  t.setGh({ openSays: null });
  await polls(t, 2);
  assert.deepEqual([states(t), t.columnNow('init')], [[[1, 'MERGED'], [2, 'OPEN']], 'In Progress']);
});

test('temper never merges it, with green checks and after a restart', async () => {
  const t = await inReview();
  const main = t.onRemote('refs/heads/main');
  await polls(t, 10);
  restart(t);
  await polls(t, 2);
  assert.deepEqual([mergesAsked(t), states(t), t.onRemote('refs/heads/main')], [0, [[1, 'OPEN']], main]);
  assert.equal(t.columnNow('init'), 'In Review');
});

describe('a ticket is added while it is open', () => {
  test('it is a draft until that ticket is Done, and then it is ready with that ticket in it', async () => {
    const t = await inReview();
    addTicket(t);
    await poll(t);
    assert.deepEqual([lastOne(t).draft, phaseOf(t), t.columnNow('init')], [true, 'building', 'In Progress']);
    assert.match(movesOf(t), /The pull request https:\S+\/pull\/1 is not finished: \[KAN-4: Count the clicks\]\(http/);
    await leaveToLanding(t, 'late', LATE);
    await poll(t);
    assert.deepEqual([lastOne(t).head, lastOne(t).base], [LATE, PROJECT]);
    setPullRequest(t, 2, { checks: ['pass'] });
    await pollUntil(t, () => t.columnNow('late') === 'Done', 'the ticket to be merged');
    const [project] = pullRequests(t);
    assert.equal(project.draft, false);
    assert.match(project.body, /\| \[KAN-4: Count the clicks\]\(\S+\) \| #2 \| none \|/);
    await poll(t);
    assert.deepEqual([t.columnNow('init'), phaseOf(t), mergesAsked(t)], ['In Review', 'review', 1]);
  });

  test('a draft stays the same after a restart and on a new computer', async () => {
    const t = await inReview();
    addTicket(t);
    await poll(t);
    for (const goThere of [restart, goToNewComputer]) {
      await goThere(t);
      await polls(t, 2);
      assert.deepEqual([states(t), lastOne(t).draft, phaseOf(t)], [[[1, 'OPEN']], true, 'building']);
      assert.equal(t.columnNow('init'), 'In Progress');
    }
  });

  test('a draft that a new computer finds once all is Done is made ready, after a poll for its comments', async () => {
    const t = await inReview();
    addTicket(t);
    await poll(t);
    await goToNewComputer(t);
    await t.move('late', 'Done');
    await poll(t);
    assert.deepEqual([lastOne(t).draft, phaseOf(t)], [true, 'building']);
    await poll(t);
    assert.deepEqual([states(t), lastOne(t).draft, phaseOf(t)], [[[1, 'OPEN']], false, 'ci']);
    assert.match(lastOne(t).body, /KAN-4: Count the clicks/);
  });

  test('temper ends before the Initiative has moved: it moves after the restart', async () => {
    const t = await inReview();
    addTicket(t);
    t.fetch = (url, init) => {
      if (init?.method === 'PUT' && String(url).includes('/task/status/')) throw new TypeError('ECONNREFUSED');
      return globalThis.fetch(url, init);
    };
    await poll(t).catch(() => {});
    assert.deepEqual([lastOne(t).draft, t.columnNow('init')], [true, 'In Review']);
    t.fetch = globalThis.fetch;
    restart(t);
    await poll(t);
    assert.equal(t.columnNow('init'), 'In Progress');
  });

  test('GitHub refuses to make it a draft: the card says that it is not finished, and it is not given to the user', async () => {
    const t = await inReview();
    t.setGh({ fail: { 'pr ready': 'GraphQL: Resource not accessible by personal access token (convertPullRequestToDraft)' } });
    addTicket(t);
    await polls(t, 3);
    assert.deepEqual([phaseOf(t), t.columnNow('init'), t.needsYou('init')], ['building', 'In Progress', []]);
    assert.match(movesOf(t), /is not finished: \[KAN-4: Count the clicks\]/);
    assert.match(t.events(), /KAN-1 watch: note — GitHub did not make \S+ a draft: .*Resource not accessible/);
    t.setGh({ fail: null });
    await t.move('late', 'Done');
    await polls(t, 2);
    assert.equal(t.columnNow('init'), 'In Review');
  });

  test('the user closes it in the moment that temper makes it a draft: it ends as always', async () => {
    const t = await inReview();
    addTicket(t);
    const host = t.hosts['o/app'];
    const { markDraft } = host;
    host.markDraft = (number) => {
      setPullRequest(t, number, { state: 'CLOSED' });
      return markDraft(number);
    };
    await poll(t);
    assert.deepEqual([phaseOf(t), t.columnNow('init')], ['review', 'In Review']);
    await poll(t);
    assert.equal(t.columnNow('init'), 'Backlog');
  });

  for (const [when, goThere] of [['', () => {}], [', also after a restart', restart]]) {
    test(`before temper has heard that it was opened: it is found, and becomes a draft${when}`, async () => {
      const t = await finishedProject();
      t.setGh({ openAnswerLost: true });
      await poll(t);
      t.setGh({ openAnswerLost: false });
      addTicket(t);
      await goThere(t);
      await poll(t);
      assert.deepEqual([states(t), lastOne(t).draft, phaseOf(t)], [[[1, 'OPEN']], true, 'building']);
      assert.match((await t.card('init')).description, /^PR: \S+\/pull\/1\n/);
    });
  }

  test('the user closes it in the moment that temper makes it ready again: nobody is asked', async () => {
    const t = await inReview();
    addTicket(t);
    await poll(t);
    const host = t.hosts['o/app'];
    const { markReady } = host;
    host.markReady = (number) => {
      setPullRequest(t, number, { state: 'CLOSED' });
      return markReady(number);
    };
    await t.move('late', 'Done');
    await poll(t);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init')], ['In Progress', []]);
    await poll(t);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init')], ['Backlog', []]);
  });

  test('without drafts on GitHub, the card says that it is not finished', async () => {
    const t = await inReview();
    t.setGh({ draftsUnavailable: true });
    addTicket(t);
    await poll(t);
    assert.deepEqual([lastOne(t).draft, phaseOf(t), t.columnNow('init')], [false, 'building', 'In Progress']);
    assert.match(movesOf(t), /is not finished/);
  });

  test("its Architect hears of no design, as that left with the pull request, and nobody works on the Initiative", async () => {
    const designs = JSON.parse(JSON.stringify(GOOD_WORK['architect card']).replaceAll('kan-1-', 'kan-4-'));
    const script = teamScript('KAN-4', { work: { 'architect card': session(...designs), 'tech-lead card': [HANG] } });
    const t = await openedPullRequest({ script });
    addTicket(t, { column: 'Ready', title: TITLE, description: DESCRIPTION });
    await pollUntil(t, () => rolesThatRan(t).includes('tech-lead card'), 'the Tech lead to start');
    assert.deepEqual(rolesThatRan(t), ['architect card', 'tech-lead card']);
    assert.deepEqual([...new Set(sessionTickets(t))], ['KAN-4']);
    assert.doesNotMatch(t.prompts().join('\n'), /The project's design is at/);
    assert.equal(filesAt(t, PROJECT).includes(DESIGN), false);
  });
});

test('one list that lacks the last QA card makes no draft', async () => {
  const t = await inReview();
  leaveOut(t, 'lastQa');
  await poll(t);
  assert.deepEqual([lastOne(t).draft, phaseOf(t), t.columnNow('init')], [false, 'review', 'In Review']);
});

test('a pull request of the project branch that the user merged in the middle of the project does not end it', async () => {
  const t = await projectAtItsEnd();
  t.setGh({ prs: [{ number: 9, head: PROJECT, base: 'main', url: 'https://github.com/o/app/pull/9', state: 'MERGED', checks: [] }] });
  await polls(t, 2);
  assert.deepEqual([t.columnNow('init'), recordOf(t)], ['In Progress', null]);
});

describe('a project branch that is deleted on GitHub is not made again', () => {
  const deleteProjectBranch = (t) => inRemote(t, 'update-ref', '-d', `refs/heads/${PROJECT}`);
  const isGone = (t) => t.onRemote(`refs/heads/${PROJECT}`) === null;
  const second = { key: 'second', type: 'story', column: 'Backlog', parent: 'init', title: 'Second' };

  test('by upkeep of a ticket that has its pull request open', async () => {
    const t = await projectAtItsEnd({ cards: [second] });
    await poll(t);
    await leaveToLanding(t, 'second', 'feat/KAN-4-second');
    await poll(t);
    assert.equal(prStore(join(t.state, 'prs.json')).get(t.tasks.second.id).kind, 'project-ticket');
    deleteProjectBranch(t);
    await polls(t, 2);
    assert.equal(isGone(t), true);
    assert.match(t.events(), new RegExp(`the project branch ${PROJECT} is not on GitHub any more`));
  });

  test('by a look at a Blocked ticket that was answered', async () => {
    const t = await projectAtItsEnd({ cards: [{ ...second, column: 'Blocked' }] });
    const handoff = { role: 'architect', task: 'card', to: 'user', questions: ['Which one?'] };
    const needs = questionForUser({ handoff, whyUser: null }, null);
    const asked = `${MOVE_MARKER} Moved to Blocked\n\n${needsYouText(needs, { card: 'KAN-4', builtSoFar: 'Nothing yet.' })}`;
    fake.state.comments.push({ id: 'm_asked', taskId: t.tasks.second.id, userId: 'u_bot', content: asked,
      createdAt: new Date(Date.now() - 1000).toISOString() });
    await t.say('second', 'Answer: the first');
    deleteProjectBranch(t);
    await polls(t, 2);
    assert.match(t.needsYou('second').at(-1), /no work of the team to go on from[^]*If there is no open pull request, open one\n/);
    assert.equal(isGone(t), true);
  });
});
