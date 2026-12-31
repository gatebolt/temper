import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { HostError } from '../lib/githost/host-error.ts';
import { readVersion } from '../lib/version.ts';
import { fakeBin } from './helpers/fake-bin.mjs';
import {
  callsToGh, DESIGN, finishedProject, inRemote, movesOf, openedPullRequest, poll, polls, PROJECT, projectAtItsEnd, push,
  recordOf, restart, REVIEW_RECORD, setPullRequest,
} from './helpers/finished-project.mjs';
import { fails, finishMadeCards, passes, pollUntil, script, untilWaiting } from './helpers/qa-card.mjs';
import { choiceText, MOVE_TO_READY } from './helpers/needs-you-choices.mjs';
import { filesAt, pullRequests } from './helpers/team-watcher.mjs';
import { BOT_PASSWORD, fake, git, leaveOut, MIN, ROOT } from './helpers/watch-setup.mjs';

const URL = 'https://github.com/o/app/pull/1';
const LATER = choiceText('B', 'Leave it for later', ['Move this card to Backlog'],
  'temper does nothing with this card until you move it to Ready.');
const goOn = (toPutRight) =>
  choiceText('A (recommended)', 'Go on with the project', [toPutRight, MOVE_TO_READY], 'temper goes on with the project.');

const linkTo = (t, key, ticket, title) => {
  const { url } = fake;
  return `[${ticket}: ${title}](${url}/dashboard/workspace/ws1/project/${t.kan.project.id}/task/${t.tasks[key].id})`;
};
const timesOpened = (t) => callsToGh(t).filter(([a, b]) => a === 'pr' && b === 'create').length;
const commitsOnProject = (t) => inRemote(t, 'log', '--format=%s', `main..${PROJECT}`).split('\n');

async function assertOneFollowed(t) {
  assert.deepEqual(pullRequests(t).map(({ head, base, draft }) => [head, base, draft]), [[PROJECT, 'main', false]]);
  const { kind, number, branch, phase } = recordOf(t);
  assert.deepEqual({ kind, number, branch, phase }, { kind: 'project', number: 1, branch: PROJECT, phase: 'ci' });
  assert.match((await t.card('init')).description, new RegExp(`^PR: ${URL}\n\nThe ask\\.`));
}

test('the last QA card is Done: one pull request into main, and In Review once it is green', async () => {
  const t = await openedPullRequest();
  await assertOneFollowed(t);
  assert.equal(t.columnNow('init'), 'In Progress');
  const [{ title, body }] = pullRequests(t);
  assert.equal(title, 'feat(KAN-1): ship it');
  assert.equal(body, [
    'What you get',
    '- Add a link',
    '',
    'Tickets',
    '',
    '| Ticket | Pull request | Tested |',
    '|---|---|---|',
    `| ${linkTo(t, 'first', 'KAN-2', 'Add a link')} | #41 | pass |`,
    '',
    `Whole app tested: not by temper: ${linkTo(t, 'lastQa', 'KAN-3', 'Test the project')} was moved to Done by hand`,
    'Bugs found and fixed on the way: 0',
    'Left open:',
    '- KAN-2: The Reviewer (task 1, round 1): minor: R1 rename rows',
    '',
    'Temper-Card: KAN-1',
    '',
  ].join('\n'));
  assert.ok(t.comments('init').includes(`🔧 temper: PR: ${URL}\nOpened by temper ${readVersion(ROOT)}`));
  setPullRequest(t, 1, { checks: ['pass'] });
  await poll(t);
  assert.equal(t.columnNow('init'), 'In Review');
  assert.match(movesOf(t), new RegExp(`PR: ${URL} — CI green\\. For a change, comment on it: ` +
    'temper makes a ticket of your comment'));
  assert.deepEqual(t.calls(), []);
});

describe('what the last pull request says about the tests of the last QA card', () => {
  const projectWithTests = async (qa) => {
    const t = await projectAtItsEnd();
    push(t, { 'clicks.txt': 'clicks: 1\n' }, PROJECT);
    script(t, { 'KAN-3 qa card': qa(t) });
    await t.move('lastQa', 'Ready');
    return t;
  };
  const saysOf = async (t) => {
    await pollUntil(t, () => pullRequests(t).length === 1, 'the pull request');
    return /^Whole app tested: (.*)$/m.exec(pullRequests(t)[0].body)[1];
  };
  const lastQaCard = (t) => linkTo(t, 'lastQa', 'KAN-3', 'Test the project');

  test('they passed', async () => {
    const t = await projectWithTests(passes);
    assert.equal(await saysOf(t), `passed, 1 of 1 tests (${lastQaCard(t)})`);
  });

  test('they failed, and the user moved the card to Done', async () => {
    const t = await projectWithTests((one) => fails(one, { slug: 'kan-3-test-the-project' }));
    await untilWaiting(t, 1, 'lastQa');
    await t.move('lastQa', 'Done');
    await finishMadeCards(t);
    assert.equal(await saysOf(t), `not by temper: ${lastQaCard(t)} was moved to Done by hand, after run 1: failed`);
  });

  test('they passed, and the user moved the card away and to Done again', async () => {
    const t = await projectAtItsEnd();
    push(t, { 'clicks.txt': 'clicks: 1\n' }, PROJECT);
    script(t, { 'KAN-3 qa card': passes(t) });
    const host = t.hosts['o/app'];
    const { openPr } = host;
    host.openPr = () => { throw new HostError(new Error('not now')); };
    await t.move('lastQa', 'Ready');
    await pollUntil(t, () => t.columnNow('lastQa') === 'Done', 'the run');
    await t.move('lastQa', 'Backlog');
    await t.move('lastQa', 'Done');
    host.openPr = openPr;
    assert.equal(await saysOf(t), `not by temper: ${lastQaCard(t)} was moved to Done by hand, after run 1: passed`);
  });
});

test('its tickets stand in the order of their numbers, whether in an Epic or directly under the Initiative', async () => {
  const done = { column: 'Done' };
  const t = await openedPullRequest({ cards: [
    { key: 'epic', type: 'epic', parent: 'init', title: 'Links', ...done },
    { key: 'inEpic', type: 'story', parent: 'epic', title: 'Open a link', ...done },
    { key: 'direct', type: 'chore', parent: 'init', title: 'Tell of the links', ...done },
  ] });
  const [{ body }] = pullRequests(t);
  assert.deepEqual([...body.matchAll(/^\| \[(KAN-\d+):/gm)].map(([, ticket]) => ticket), ['KAN-2', 'KAN-5', 'KAN-6']);
});

test('only a Bug card whose fix was merged counts as fixed', async () => {
  const bug = (key, run, pullRequest, record = '') => ({
    key, type: 'bug', parent: 'init', column: 'Done', title: `Bug ${key}`,
    description: `${pullRequest === null ? '' : `PR: https://github.com/o/app/pull/${pullRequest}\n\n`}Found by: KAN-3: Test the project (run ${run}, J1)\n\nTry: 1 of 2\n\n${record}`,
  });
  const t = await finishedProject({ cards: [
    bug('merged', 1, 51), bug('noFix', 2, null), bug('openDraft', 3, 52), bug('notMerged', 4, 53, REVIEW_RECORD), bug('closed', 5, 54, REVIEW_RECORD),
  ] });
  const small = (number, state, draft = false) => ({ number, state, draft, head: `fix/${number}`, base: PROJECT, checks: [], comments: [], url: `https://github.com/o/app/pull/${number}` });
  t.setGh({ prs: [small(51, 'MERGED'), small(52, 'OPEN', true), small(53, 'OPEN'), small(54, 'CLOSED')] });
  await poll(t);
  const { body } = pullRequests(t).find(({ base }) => base === 'main');
  assert.equal(/^Bugs found and fixed on the way: .*$/m.exec(body)[0], `Bugs found and fixed on the way: 1 (${linkTo(t, 'merged', 'KAN-4', 'Bug merged')})`);
});

test("secrets on the cards don't reach the pull request, and a docs-only ticket is not called tested", async () => {
  const record = REVIEW_RECORD.replace('rename rows', `rename ${BOT_PASSWORD}`);
  const t = await openedPullRequest({
    init: { title: `Ship it ${BOT_PASSWORD}`, description: `## What you get\n\n- A link with ${BOT_PASSWORD}` },
    first: { title: `Add ${BOT_PASSWORD}`, description: record },
    cards: [{ key: 'docs', type: 'chore', labels: ['docs-only'], column: 'Done', parent: 'init', title: 'Say how', description: REVIEW_RECORD }],
  });
  const [{ title, body }] = pullRequests(t);
  assert.equal(title, 'feat(KAN-1): ship it ***');
  assert.equal(body.includes(BOT_PASSWORD), false, body);
  assert.ok(body.includes(`\n- A link with \\*\\*\\*\n`), body);
  assert.ok(body.includes('minor: R1 rename \\*\\*\\*\n'), body);
  assert.match(body, /\| \[KAN-2: Add \\\*\\\*\\\*\]\(\S+\) \| none \| pass \|/);
  assert.match(body, /\| \[KAN-4: Say how\]\(\S+\) \| none \| none \|/);
});

describe('no pull request is opened while', () => {
  for (const [what, options] of [
    ['a ticket is Blocked', { cards: [{ key: 'second', type: 'story', column: 'Blocked', parent: 'init' }] }],
    ['a card of the user without a type is not Done', { cards: [{ key: 'second', type: 'mine', column: 'Backlog', parent: 'init' }] }],
    ['the project is Paused', { init: { labels: ['designed', 'Paused'] } }],
    ['the Initiative is in Backlog', { init: { column: 'Backlog' } }],
  ]) {
    test(what, async () => {
      const t = await finishedProject(options);
      if (options.cards) fake.state.taskLabels = fake.state.taskLabels.filter(({ name }) => name !== 'type:mine');
      await polls(t, 2);
      assert.deepEqual([pullRequests(t), recordOf(t), t.needsYou('init')], [[], null, []]);
      assert.ok(filesAt(t, PROJECT).includes(DESIGN));
    });
  }

  test('one list of cards lacks the ticket that is not Done', async () => {
    const t = await finishedProject({ cards: [{ key: 'second', type: 'story', column: 'Blocked', parent: 'init' }] });
    leaveOut(t, 'second');
    await poll(t);
    assert.deepEqual([pullRequests(t), recordOf(t)], [[], null]);
  });
});

describe("temper's notes are taken out of the project branch before it opens", () => {
  const scratchOf = (t) => filesAt(t, PROJECT).filter((file) => file.startsWith('.scratch/'));

  test('and the rest of the branch stays', async () => {
    const t = await openedPullRequest();
    assert.deepEqual([scratchOf(t), filesAt(t, PROJECT).includes('link.txt')], [[], true]);
    assert.deepEqual(commitsOnProject(t), ["chore(KAN-1): take temper's notes out", 'work']);
    assert.equal(inRemote(t, 'log', '-1', '--format=%(trailers:key=Temper-Card,valueonly,separator=)', PROJECT), 'KAN-1');
  });

  test('and a .scratch/ that main has stays as it was where the project left main', async () => {
    const NOTES = '.scratch/old/notes ü.md';
    const t = await projectAtItsEnd({ files: { [NOTES]: 'of main\n' } });
    push(t, { [NOTES]: 'changed in the project\n' }, PROJECT);
    push(t, { '.scratch/new.md': 'came later\n' }, 'main');
    await t.move('lastQa', 'Done');
    await poll(t);
    await assertOneFollowed(t);
    assert.equal(inRemote(t, 'diff', '--name-only', `main...${PROJECT}`), 'link.txt');
    assert.equal(inRemote(t, 'show', `${PROJECT}:${NOTES}`), 'of main');
  });

  test('and somebody who pushes at that moment loses nothing', async () => {
    const t = await finishedProject();
    const host = t.hosts['o/app'];
    const { push: pushCommit } = host;
    host.push = (...args) => {
      host.push = pushCommit;
      push(t, { 'by-hand.txt': 'by hand\n' }, PROJECT);
      return pushCommit(...args);
    };
    await poll(t);
    assert.deepEqual(pullRequests(t), []);
    await poll(t);
    await assertOneFollowed(t);
    assert.deepEqual([scratchOf(t), filesAt(t, PROJECT).includes('by-hand.txt')], [[], true]);
  });
});

describe('one pull request, and not two', () => {
  for (const [how, lost] of [['the reply was lost', 'openAnswerLost'], ['gh gave no address', 'answerLost']]) {
    test(`when GitHub opened it and ${how}`, async () => {
      const t = await finishedProject();
      t.setGh({ [lost]: true });
      await poll(t);
      assert.deepEqual([pullRequests(t).length, recordOf(t)], [1, null]);
      t.setGh({ [lost]: false });
      await polls(t, 2);
      await assertOneFollowed(t);
      assert.deepEqual([timesOpened(t), t.needsYou('init')], [1, []]);
    });
  }

  const failsAtKaneo = (isIt) => (t) => {
    t.fetch = (url, init) => {
      if (isIt(String(url), init)) throw new TypeError('ECONNREFUSED');
      return globalThis.fetch(url, init);
    };
  };
  for (const [when, killAt, timesPushed] of [
    ["temper's notes are out", (t) => {
      const host = t.hosts['o/app'];
      const { openPr } = host;
      host.openPr = () => { host.openPr = openPr; throw new HostError(new Error('killed')); };
    }],
    ['it was opened', failsAtKaneo((url, init) => init?.method === 'PUT' && url.includes('/task/description/'))],
    ['its link is on the card', failsAtKaneo((_, init) => String(init?.body).includes('Opened by temper'))],
  ]) {
    test(`when temper ends after ${when}`, async () => {
      const t = await finishedProject();
      killAt(t, timesPushed);
      await poll(t).catch(() => {});
      assert.equal(recordOf(t), null);
      t.fetch = globalThis.fetch;
      restart(t);
      await polls(t, 2);
      await assertOneFollowed(t);
      assert.equal(timesOpened(t), 1);
      assert.equal(commitsOnProject(t).length, 2);
    });
  }
});

describe('GitHub refuses', () => {
  const RULE = 'error: GH013: Repository rule violations found';

  test('to open it: the Initiative is Blocked once with its words, and Ready tries again', async () => {
    const t = await finishedProject();
    const words = 'Head sha can’t be blank';
    t.setGh({ openSays: words });
    await polls(t, 3);
    assert.equal(t.columnNow('init'), 'Blocked');
    const [asked, ...others] = t.needsYou('init');
    assert.deepEqual(others, []);
    assert.match(asked, /GitHub refused the pull request of this project/);
    assert.match(asked, /1 of 1 tickets of this project are Done/);
    for (const part of [words, goOn('Put that right on GitHub'), LATER]) assert.ok(asked.includes(part), asked);
    assert.deepEqual(t.status().waitsForUser, [{ ticket: 'KAN-1', needs: 'ready' }]);
    t.setGh({ openSays: null });
    await t.move('init', 'Ready');
    await poll(t);
    await assertOneFollowed(t);
    assert.equal(t.columnNow('init'), 'In Progress');
  });

  test('to open it as it cannot be reached: nobody is asked', async () => {
    const t = await finishedProject();
    t.setGh({ openSays: 'HTTP 502: Bad Gateway' });
    await polls(t, 2);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init')], ['In Progress', []]);
    assert.match(t.events(), /KAN-1 watch: note — GitHub fails on this card.*502/);
  });

  test('to be reached for 15 minutes: the user is asked once, with the last error', async () => {
    const t = await finishedProject();
    t.setGh({ openSays: 'HTTP 502: Bad Gateway' });
    await polls(t, 6);
    assert.deepEqual(t.needsYou('init'), []);
    writeFileSync(t.clockFile, String(15 * MIN));
    await polls(t, 6);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init').length], ['Blocked', 1]);
    const [asked] = t.needsYou('init');
    assert.match(asked, /temper could not go on with the pull request of this project: it failed 7 times in a row/);
    assert.ok(asked.includes('HTTP 502: Bad Gateway') && asked.includes(goOn('Put that right')), asked);
    await t.move('init', 'Ready');
    await poll(t);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init').length], ['In Progress', 1]);
    t.setGh({ openSays: null });
    await poll(t);
    await assertOneFollowed(t);
  });

  test('to look for a lost pull request, for 15 minutes: a project that is not over is not asked about', async () => {
    const t = await projectAtItsEnd();
    t.setGh({ fail: { 'pr list': 'HTTP 502: Bad Gateway' } });
    await polls(t, 6);
    writeFileSync(t.clockFile, String(15 * MIN));
    await polls(t, 6);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init')], ['In Progress', []]);
    assert.match(t.events(), /KAN-1 watch: note — GitHub fails on this card.*502/);
  });

  test('a push to the project branch: the user is asked, and nothing is opened', async () => {
    const t = await finishedProject();
    const hook = `#!/bin/sh\necho "${RULE}" >&2\nexit 1\n`;
    fakeBin(join(t.repos['o/app'].remote, 'hooks'), 'pre-receive', hook);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init').length, pullRequests(t)], ['Blocked', 1, []]);
    const [asked] = t.needsYou('init');
    assert.ok(asked.includes(`GitHub refused a push to ${PROJECT}`) && asked.includes('GH013'), asked);
    assert.ok(asked.includes(goOn(`Allow temper's token to push to \`${PROJECT}\` on GitHub`)), asked);
  });
});

describe('there is nothing to open a pull request of', () => {
  test('without a project branch and a pull request, the user is asked', async () => {
    const t = await finishedProject();
    inRemote(t, 'update-ref', '-d', `refs/heads/${PROJECT}`);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init').length], ['Blocked', 1]);
    const [asked] = t.needsYou('init');
    assert.match(asked, /Every card of this project is Done, but its branch is not on GitHub, and temper finds no pull request for it\./);
    assert.ok(asked.includes(goOn('Restore the branch on GitHub. If its work is in main already, move this card to Done instead')), asked);
    assert.equal(t.onRemote(`refs/heads/${PROJECT}`), null);
  });

  const mergesByHand = (t) => {
    const { seed } = t.repos['o/app'];
    git(['-C', seed, 'push', '-q', 'origin', `origin/${PROJECT}:refs/heads/main`]);
  };
  for (const [when, change] of [
    ['has the same files as the project branch', (t) => push(t, { 'link.txt': 'a link\n' }, 'main')],
    ['has every commit of the project branch, and more', (t) => {
      git(['-C', t.repos['o/app'].seed, 'fetch', '-q', 'origin']);
      mergesByHand(t);
      push(t, { 'later.txt': 'later\n' }, 'main');
    }],
  ]) {
    test(`when main ${when}, the Initiative goes to Done`, async () => {
      const t = await finishedProject();
      change(t);
      await polls(t, 2);
      assert.equal(t.columnNow('init'), 'Done');
      assert.match(movesOf(t), /Everything in this project is in main already, so there is no pull request/);
      assert.deepEqual([pullRequests(t), t.needsYou('init')], [[], []]);
    });
  }
});
