import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { runCycle } from '../lib/watch/cycle.ts';
import { fakeBin } from './helpers/fake-bin.mjs';
import { HANG } from './helpers/build-rig.mjs';
import { inReview, inRemote, poll, polls, PROJECT, push, recordOf, restart, setPullRequest } from './helpers/finished-project.mjs';
import { choiceText, MOVE_TO_READY } from './helpers/needs-you-choices.mjs';
import {
  APART_ONLY, choresOf, claimNothing, fileOn, GREEN, hasAllOfMain, overProject, parentsOf, RED_ON_MAIN, runningProject, subjectsOn,
} from './helpers/project-with-main.mjs';
import { pullRequests, rolesThatRan } from './helpers/team-watcher.mjs';
import { pollUntil } from './helpers/typed-cards.mjs';
import { count, git, leaveToLanding, story } from './helpers/watch-setup.mjs';

const SECOND = 'feat/KAN-4-second';
const second = { key: 'second', type: 'story', column: 'Backlog', parent: 'init', title: 'Second' };
const tipOf = (t) => t.onRemote(`refs/heads/${PROJECT}`);
const goOn = (toPutRight) =>
  choiceText('A (recommended)', 'Go on with the project', [toPutRight, MOVE_TO_READY], 'temper goes on with the project.');

describe('main comes into the project branch', () => {
  test('before the next ticket starts, and not again until something new is in the project', async () => {
    const t = await runningProject({ cards: [story({ parent: 'init' })], script: { '*': [HANG] } });
    const main = push(t, { 'main.txt': 'main\n' }, 'main');
    await pollUntil(t, () => rolesThatRan(t).length === 1, 'the ticket to start');
    git(['-C', t.clone(), 'merge-base', '--is-ancestor', main, 'feat/KAN-4-export-csv']);
    assert.deepEqual(subjectsOn(t).slice(0, 1), ['chore(KAN-1): merge main']);
    assert.equal(inRemote(t, 'log', '-1', '--format=%(trailers:only,unfold)', PROJECT), 'Temper-Card: KAN-1');
    assert.equal(parentsOf(t).length, 2);
    const [tip, ran] = [tipOf(t), t.gatesRan()];
    push(t, { 'main.txt': 'main again\n' }, 'main');
    await polls(t, 2);
    assert.deepEqual([tipOf(t), t.gatesRan(), ran], [tip, 1, 1]);
  });

  test('in the poll that merges a ticket', async () => {
    const t = await runningProject({ cards: [second] });
    await poll(t);
    await leaveToLanding(t, 'second', SECOND, undefined, { from: PROJECT });
    await poll(t);
    setPullRequest(t, 1, { checks: ['pass'] });
    push(t, { 'main.txt': 'main\n' }, 'main');
    await poll(t);
    assert.equal(t.columnNow('second'), 'Done');
    assert.equal(hasAllOfMain(t), true);
    assert.deepEqual(subjectsOn(t).slice(0, 2), ['chore(KAN-1): merge main', 'feat(KAN-4): second']);
  });

  test('before the last pull request opens, whose checks then run on both', async () => {
    const t = await overProject();
    push(t, { 'main.txt': 'main\n' }, 'main');
    await poll(t);
    assert.deepEqual([hasAllOfMain(t), pullRequests(t).length, recordOf(t).phase], [true, 1, 'ci']);
  });

  test('while the last pull request is open: its checks are waited for again', async () => {
    const t = await inReview(GREEN);
    t.env.GATES_RAN = join(t.base, 'gates-ran');
    push(t, { 'main.txt': 'main\n' }, 'main');
    setPullRequest(t, 1, { checks: ['pending'] });
    await polls(t, 2);
    assert.deepEqual([hasAllOfMain(t), recordOf(t).phase, t.columnNow('init')], [true, 'ci', 'In Review']);
    assert.equal(pullRequests(t)[0].draft, false);
  });
});

test('main and the project merge in git but fail a gate together: nothing is pushed, and one Chore names the gate', async () => {
  const t = await runningProject(APART_ONLY);
  claimNothing(t);
  const tip = tipOf(t);
  push(t, { 'main.txt': 'main\n' }, 'main');
  await polls(t, 3);
  assert.equal(tipOf(t), tip);
  const [chore, ...others] = await choresOf(t);
  assert.deepEqual([others, chore.type, chore.column], [[], 'chore', 'Ready']);
  assert.match(chore.description, /## The gate that fails\n\n```text\nsh gate\.sh: error: not together\n/);
  assert.equal(t.gatesRan(), 2, 'once on the two together, and once on main');
  push(t, { 'more.txt': 'more\n' }, 'main');
  await polls(t, 2);
  assert.deepEqual([t.gatesRan(), (await choresOf(t)).length], [2, 1], 'the open Chore settles this too');
});

describe('a gate that fails on main too', () => {
  test('makes no card, and is only noted while the project is being built', async () => {
    const t = await runningProject(RED_ON_MAIN);
    const tip = tipOf(t);
    push(t, { 'main.txt': 'main\n' }, 'main');
    await polls(t, 5);
    assert.deepEqual([await choresOf(t), tipOf(t), t.gatesRan()], [[], tip, 2]);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init')], ['In Progress', []]);
    assert.equal(count(t.events(), 'cannot bring main into this project'), 1, t.events());
  });

  test('at the end the user is asked, and Ready tries again', async () => {
    const t = await overProject(RED_ON_MAIN);
    push(t, { 'main.txt': 'main\n' }, 'main');
    await polls(t, 3);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init').length, pullRequests(t)], ['Blocked', 1, []]);
    const [asked] = t.needsYou('init');
    assert.match(asked, /temper cannot bring main into this project, as a gate fails on main too:\n```text\nsh gate\.sh: error: main is wrong/);
    assert.ok(asked.includes(goOn('Put the gates right on main')), asked);
    push(t, { 'gate.sh': 'exit 0\n' }, 'main');
    await t.move('init', 'Ready');
    await poll(t);
    assert.deepEqual([hasAllOfMain(t), pullRequests(t).length, t.columnNow('init')], [true, 1, 'In Progress']);
  });

  test('gates that leave the commit prove nothing', async () => {
    const t = await overProject({ gates: 'git checkout -q --detach origin/main' });
    const tip = tipOf(t);
    push(t, { 'main.txt': 'main\n' }, 'main');
    await poll(t);
    assert.match(t.needsYou('init')[0], /as the gates could not run:\n```text\nthe gates moved HEAD/);
    assert.equal(tipOf(t), tip);
  });

  test('main without a Gates: line says so', async () => {
    const t = await overProject();
    push(t, { '.claude/temper.md': '# temper\n' }, 'main');
    await poll(t);
    assert.match(t.needsYou('init')[0], /as the gates could not run:\n```text\nno Gates: line on main with project\/KAN-1-ship-it/);
  });
});

describe('while the gates run', () => {
  test('somebody pushes to the project branch: nothing is lost, and main comes in at the next poll', async () => {
    const t = await runningProject();
    push(t, { 'main.txt': 'main\n' }, 'main');
    const host = t.hosts['o/app'];
    const pushOfTemper = host.push;
    host.push = (...args) => {
      host.push = pushOfTemper;
      push(t, { 'theirs.txt': 'theirs\n' }, PROJECT);
      return pushOfTemper(...args);
    };
    await poll(t);
    assert.deepEqual([hasAllOfMain(t), fileOn(t, PROJECT, 'theirs.txt')], [false, 'theirs']);
    await poll(t);
    assert.deepEqual([hasAllOfMain(t), fileOn(t, PROJECT, 'theirs.txt')], [true, 'theirs']);
    assert.deepEqual(t.needsYou('init'), []);
  });

  for (const [what, work] of [
    ['pauses the project', (t) => t.kan.board.label(t.tasks.init.id, 'Paused')],
    ['moves the Initiative to Backlog', (t) => t.move('init', 'Backlog')],
  ]) {
    test(`the user ${what}: nothing is pushed`, async () => {
      const t = await runningProject();
      const tip = tipOf(t);
      push(t, { 'main.txt': 'main\n' }, 'main');
      const real = t.fetch;
      let isDone = false;
      t.fetch = async (...request) => {
        if (t.gatesRan() > 0 && !isDone) {
          isDone = true;
          await work(t);
        }
        return real(...request);
      };
      await polls(t, 2);
      assert.deepEqual([isDone, tipOf(t)], [true, tip]);
    });
  }

  for (const [state, column] of [['MERGED', 'Done'], ['CLOSED', 'Backlog']]) {
    test(`the last pull request is ${state.toLowerCase()} and its branch deleted: the branch is not made again`, async () => {
      const t = await overProject();
      await poll(t);
      const ranBefore = t.gatesRan();
      push(t, { 'main.txt': 'main\n' }, 'main');
      const real = t.fetch;
      let isDone = false;
      t.fetch = async (...request) => {
        if (t.gatesRan() > ranBefore && !isDone) {
          isDone = true;
          setPullRequest(t, 1, { state });
          inRemote(t, 'update-ref', '-d', `refs/heads/${PROJECT}`);
        }
        return real(...request);
      };
      await polls(t, 3);
      assert.deepEqual([isDone, tipOf(t), t.columnNow('init')], [true, null, column]);
    });
  }

  test('temper is stopped: nothing is pushed, and it tries again after the start', async () => {
    const t = await runningProject();
    push(t, { 'main.txt': 'main\n' }, 'main');
    const stopping = new AbortController();
    const host = t.hosts['o/app'];
    const { fetchInto } = host;
    host.fetchInto = (dir, refspecs) => {
      if (dir.includes('/land/')) stopping.abort();
      return fetchInto(dir, refspecs);
    };
    await runCycle({ ...t.opts, signal: stopping.signal });
    assert.deepEqual([stopping.signal.aborted, hasAllOfMain(t)], [true, false]);
    assert.doesNotMatch(t.events(), /KAN-1 watch: note/);
    host.fetchInto = fetchInto;
    restart(t);
    await poll(t);
    assert.equal(hasAllOfMain(t), true);
  });
});

test('GitHub refuses the push: noted while the project is built, and asked at its end, without running the gates again', async () => {
  const t = await runningProject();
  push(t, { 'main.txt': 'main\n' }, 'main');
  const rule = fakeBin(join(t.repos['o/app'].remote, 'hooks'), 'pre-receive', '#!/bin/sh\necho "GH013: no pushes here" >&2\nexit 1\n');
  await polls(t, 3);
  assert.deepEqual([t.gatesRan(), t.needsYou('init')], [1, []]);
  await t.move('lastQa', 'Done');
  await poll(t);
  assert.deepEqual([t.gatesRan(), t.columnNow('init')], [1, 'Blocked']);
  assert.match(t.needsYou('init')[0], /GitHub refused a push to project\/KAN-1-ship-it:\n```text\n[^]*GH013: no pushes here/);
  rmSync(rule);
  await t.move('init', 'Ready');
  await poll(t);
  assert.deepEqual([hasAllOfMain(t), pullRequests(t).length], [true, 1]);
});
