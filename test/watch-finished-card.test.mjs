import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { stoppedUntilMainIsRight } from '../lib/team/core/decisions/stops.ts';
import { needsYouText } from '../lib/team/core/ticket/needs-you.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { alive } from './helpers/alive.mjs';
import { bash, BRANCH, cleanReview, CODE, FAILS, GATE, HANG, report, teamScript } from './helpers/build-rig.mjs';
import { commitFiles } from './helpers/card-repo.mjs';
import { heldCard, setPullRequest } from './helpers/finished-card.mjs';
import { fix, RUN_TEST, session } from './helpers/fix-sessions.mjs';
import { gate } from './helpers/role-rig.mjs';
import {
  filesAt, inColumn, now, pullRequests, rolesThatRan, roleStarted, stopWatchers, TEAM, watch,
} from './helpers/team-watcher.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { waitFor } from './helpers/wait-for.mjs';
import { count, fake, git, setup, sleep, story } from './helpers/watch-setup.mjs';

afterEach(stopWatchers);

describe('a finished pull request that breaks', () => {
  const FIX = ['engineer card', 'reviewer card', 'qa card', 'check card'];
  const secondCheck = (ranGate) => report(1,
    ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 44 pass', `- ${ranGate} — it runs`]);
  const scriptWith = (engineer, itsGate = GATE) => {
    const script = teamScript('KAN-1', { gate: itsGate, work: { 'engineer card': engineer, 'reviewer card': session(...cleanReview) } });
    return { ...script, 'KAN-1 check card': [script['KAN-1 check card'], session(bash(itsGate), secondCheck(itsGate))] };
  };
  const readyToMerge = (t) => waitFor(() => now(t) === 'the pull request is ready to merge', 'STATUS to say so');

  async function finishedCard(engineer, { itsGate = GATE } = {}) {
    const t = await setup({ cards: [story()], gates: itsGate, script: scriptWith(engineer, itsGate) });
    const watcher = watch(t);
    await readyToMerge(t);
    return { t, watcher };
  }

  test('with red CI is a draft while the team fixes it, and is ready again after that', async () => {
    const letItFix = join(tempDir('temper-gate-'), 'fix-now');
    const waits = { sh: `while [ ! -e '${letItFix}' ]; do sleep 0.01; done` };
    const { t } = await finishedCard([waits, ...fix(2)]);
    setPullRequest(t, { checks: ['fail'] });
    await roleStarted(t, 'engineer card');
    assert.equal(pullRequests(t)[0].draft, true);
    assert.equal(t.columnNow('s'), 'In Progress');
    assert.equal(t.assignee('s'), 'u_bot');
    setPullRequest(t, { checks: ['pass'] });
    writeFileSync(letItFix, '');
    await inColumn(t, 'In Review');
    await readyToMerge(t);
    assert.deepEqual(rolesThatRan(t), [...TEAM, ...FIX]);
    assert.equal(count(t.comment('s', 'REPORTS'), 'exit: '), TEAM.length + FIX.length);
    assert.deepEqual(pullRequests(t).map(({ draft, state }) => ({ draft, state })), [{ draft: false, state: 'OPEN' }]);
    assert.deepEqual(t.needsYou('s'), []);
    assert.deepEqual(filesAt(t, BRANCH).filter((file) => file.startsWith('.scratch/')), []);
  });

  test('and lands with a gate that fails on main too is Blocked, with no second fix', async () => {
    const broken = join(tempDir('temper-gate-'), 'broken');
    const { t } = await finishedCard(fix(2), {
      itsGate: `node -e "if (process.cwd().includes('/land/') && require('fs').existsSync('${broken}')) throw new Error('red at the land')"`,
    });
    setPullRequest(t, { checks: ['fail'] });
    await roleStarted(t, 'engineer card');
    writeFileSync(broken, '');
    await inColumn(t, 'Blocked');
    await waitFor(() => t.needsYou('s').length === 1, 'NEEDS YOU');
    assert.match(t.needsYou('s')[0], /this gate fails on main too/);
    await sleep(300);
    assert.deepEqual(rolesThatRan(t), [...TEAM, ...FIX]);
    assert.equal(t.columnNow('s'), 'Blocked');
  });

  test('with red CI that is red on main too is Blocked, and goes on once main is right', async () => {
    const { t } = await finishedCard([HANG]);
    const { remote, seed } = t.repos['o/app'];
    const main = git(['--git-dir', remote, 'rev-parse', 'main']);
    t.setGh({ commits: { [main]: { checks: ['fail'] } } });
    setPullRequest(t, { checks: ['fail'] });
    await inColumn(t, 'Blocked');
    await waitFor(() => t.needsYou('s').length === 1, 'NEEDS YOU');
    assert.match(t.needsYou('s')[0], /The check CI 1 failed on the pull request .*, and it fails on main too/);
    const fixedMain = commitFiles(seed, { 'fixed.txt': 'right\n' });
    git(['-C', seed, 'push', '-q', 'origin', 'main']);
    setPullRequest(t, { checks: ['pass'] });
    await t.move('s', 'In Progress');
    await inColumn(t, 'In Review');
    await readyToMerge(t);
    assert.ok(git(['--git-dir', remote, 'log', '--format=%H', BRANCH]).split('\n').includes(fixedMain), 'the newest main');
    assert.deepEqual(rolesThatRan(t), TEAM);
  });

  test('by a conflict with main keeps the commit that the user pushed', async () => {
    const solve = session(
      { sh: `! git merge -q origin/main && git checkout -q --ours ${CODE}` }, bash(`git add ${CODE} && git commit -qm 'fix: merge main'`),
      bash(RUN_TEST), report(3),
    );
    const { t } = await finishedCard(solve);
    const { remote, seed } = t.repos['o/app'];
    const theirs = join(t.base, 'the-users-clone');
    git(['clone', '-q', '-b', BRANCH, remote, theirs]);
    const usersCommit = commitFiles(theirs, { 'lib/user.ts': 'export const theirs = 1;\n' });
    git(['-C', theirs, 'push', '-q']);
    const newestMain = commitFiles(seed, { [CODE]: 'something else\n' });
    git(['-C', seed, 'push', '-q', 'origin', 'main']);
    await waitFor(() => rolesThatRan(t).length === TEAM.length + FIX.length, 'the fix to be checked');
    await inColumn(t, 'In Review');
    assert.deepEqual(rolesThatRan(t), [...TEAM, ...FIX]);
    const history = git(['--git-dir', remote, 'log', '--format=%H', BRANCH]).split('\n');
    assert.ok(history.includes(usersCommit), "the user's commit");
    assert.ok(history.includes(newestMain), 'the newest main');
  });

  test('waits while another card is built, and goes before the next one in Ready', async () => {
    const t = await setup({ cards: [story(), story({ key: 'b' }), story({ key: 'c' })], gates: GATE });
    const { closed, open } = gate(t);
    const script = { ...scriptWith([HANG]), 'KAN-2 architect card': [closed, FAILS] };
    writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(script));
    watch(t);
    await readyToMerge(t);
    const tickets = () => t.calls().map(({ env }) => env.TEMPER_CARD);
    await waitFor(() => tickets().includes('KAN-2'), 'the second card to be built');
    setPullRequest(t, { checks: ['fail'] });
    await inColumn(t, 'In Progress');
    await sleep(300);
    assert.equal(tickets().at(-1), 'KAN-2');
    open();
    await roleStarted(t, 'engineer card');
    assert.equal(tickets().includes('KAN-3'), false);
    assert.equal(t.columnNow('c'), 'Ready');
  });
});

describe('a card that temper holds, whose pull request breaks', () => {
  // Sent to its fix, which waits for the end of the pause.
  async function sentToFix() {
    const held = await heldCard();
    const { t, poll } = held;
    writePause(t.home, 'update');
    setPullRequest(t, { checks: ['fail'] });
    await poll();
    assert.equal(t.columnNow('s'), 'In Progress');
    assert.match(t.events(), /KAN-1 watch: back to the team/);
    return held;
  }

  for (const [state, column] of [['MERGED', 'Done'], ['CLOSED', 'Backlog']]) {
    test(`and is ${state} while the Engineer works: the role stops, with its history on the card`, async () => {
      const { t, pollUntil } = await heldCard();
      setPullRequest(t, { checks: ['fail'] });
      await pollUntil(() => /^the Engineer is at work$/.test(now(t)), 'STATUS to name the Engineer');
      await roleStarted(t, 'engineer card');
      setPullRequest(t, { state });
      await pollUntil(() => t.columnNow('s') === column, `the card in ${column}`);
      await pollUntil(() => t.status().current === null, 'the build to be let go');
      assert.equal(alive(t.calls().at(-1).pid), false);
      assert.match(t.comment('s', 'REPORTS'), /, from the Engineer[^]*exit: .*stopped by temper/);
      assert.equal(count(t.comment('s', 'REPORTS'), 'exit: '), 1);
      assert.deepEqual(t.needsYou('s'), []);
    });
  }

  test('is not fixed when the user moves its card to Backlog first, and Ready brings the fix', async () => {
    const { t, poll, pollUntil } = await sentToFix();
    await t.move('s', 'Backlog');
    clearPause(t.home);
    for (let polls = 0; polls < 3; polls++) await poll();
    assert.equal(t.status().watcherPaused, null);
    assert.equal(t.columnNow('s'), 'Backlog');
    assert.deepEqual(rolesThatRan(t), []);
    assert.equal(pullRequests(t)[0].draft, false);
    assert.equal(now(t), 'temper has stopped, as the card was moved to Backlog');
    await t.move('s', 'Ready');
    await pollUntil(() => rolesThatRan(t).includes('engineer card'), 'the fix to start');
    assert.deepEqual(t.needsYou('s'), []);
  });

  test('and that waits in Blocked is not told of a restart, and an answer gets one plain reply', async () => {
    const { t, poll } = await heldCard();
    await t.move('s', 'Blocked');
    fake.state.comments.push({
      id: 'needs-you', taskId: t.tasks.s.id, userId: 'u_bot', createdAt: new Date().toISOString(),
      content: `🔀 temper: Moved to Blocked\n\n${needsYouText(stoppedUntilMainIsRight('The gates are red on main.', BRANCH))}`,
    });
    await poll();
    assert.equal(t.needsYou('s').length, 1);
    await t.say('s', 'Answer: go on');
    for (let polls = 0; polls < 3; polls++) await poll();
    assert.equal(t.comments('s').filter((text) => text.includes("An answer can't bring this card on")).length, 1);
    assert.deepEqual([t.columnNow('s'), t.needsYou('s').length], ['Blocked', 1]);
  });

  describe('and whose landing stops as a gate is red on main', () => {
    const RED = 'node red.mjs';
    const GOES_ON = /Moved to In Progress\n\nGoing on where it stopped$/;

    async function stoppedAtLanding(options) {
      const held = await heldCard({ card: { column: 'In Progress', labels: ['ready-to-land'] }, phase: 'building', gates: RED,
        files: { 'red.mjs': 'process.exitCode = 1;\n' }, ...options });
      const { t, pollUntil } = held;
      await pollUntil(() => t.columnNow('s') === 'Blocked', 'the landing to stop');
      assert.match(t.needsYou('s')[0], /this gate fails on main too/);
      return held;
    }
    function putMainRight(t) {
      const { seed } = t.repos['o/app'];
      commitFiles(seed, { 'red.mjs': '' });
      git(['-C', seed, 'push', '-q', 'origin', 'main']);
    }

    test('it lands from Ready once main is right, with no role', async () => {
      const { t, pollUntil } = await stoppedAtLanding();
      putMainRight(t);
      await t.move('s', 'Ready');
      await pollUntil(() => now(t) === 'the pull request is ready to merge', 'the card to land');
      await staysReadyToMerge(t);
      assert.equal(t.needsYou('s').length, 1);
      assert.equal(t.comments('s').filter((text) => GOES_ON.test(text)).length, 1);
      assert.deepEqual(rolesThatRan(t), []);
      assert.equal(pullRequests(t).length, 1);
    });

    for (const column of ['Backlog', 'Done', 'Blocked']) {
      test(`it says that temper stopped once the user moves it from In Progress to ${column} before it starts`, async () => {
        const { t, poll } = await stoppedAtLanding();
        writePause(t.home, 'user');
        await t.move('s', 'Ready');
        await poll();
        assert.equal(now(t), 'temper goes on with this card');
        await t.move('s', column);
        await poll();
        assert.equal(now(t), column === 'Blocked'
          ? 'temper has stopped, and the card waits for you' : `temper has stopped, as the card was moved to ${column}`);
        assert.equal(t.columnNow('s'), column);
      });
    }

    test('it is held when the user drags it to In Progress and, while a role works, to Blocked: no restart is told', async () => {
      const { t, poll, pollUntil } = await stoppedAtLanding();
      writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work: { 'qa card': [HANG] } })));
      const theirs = join(t.base, 'the-users-clone');
      git(['clone', '-q', '-b', BRANCH, t.repos['o/app'].remote, theirs]);
      commitFiles(theirs, { 'lib/user.ts': 'export const theirs = 1;\n' });
      git(['-C', theirs, 'push', '-q']);
      await t.move('s', 'In Progress');
      await pollUntil(() => rolesThatRan(t).includes('qa card'), 'QA to start');
      await t.move('s', 'Blocked');
      await pollUntil(() => t.status().current === null, 'QA to stop');
      for (let polls = 0; polls < 3; polls += 1) await poll();
      assert.deepEqual([t.columnNow('s'), t.needsYou('s').length], ['Blocked', 1]);
      assert.equal(now(t), 'temper has stopped, as the card was moved to Blocked');
      assert.equal(memoOf(t.opts).stoppedCards.has(t.tasks.s.id), true);
    });

    test('it goes on from In Progress too', async () => {
      const { t, pollUntil } = await stoppedAtLanding();
      putMainRight(t);
      await t.move('s', 'In Progress');
      await pollUntil(() => t.columnNow('s') === 'In Review', 'the card to land');
      assert.equal(t.needsYou('s').length, 1);
      assert.deepEqual(rolesThatRan(t), []);
    });

    test('it is not Blocked when Kaneo refuses its move out of Ready, and the next card starts', async () => {
      const { t, poll } = await stoppedAtLanding({ others: [story({ key: 'b' })] });
      await t.move('s', 'Ready');
      fake.state.failOnce.push('PUT task');
      await poll();
      assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, t.columnNow('b')], ['Ready', 1, 'In Progress']);
      await poll();
      assert.equal(t.columnNow('s'), 'In Progress');
    });
  });

  const staysReadyToMerge = async (t) => {
    for (let polls = 0; polls < 2; polls += 1) await runCycle(t.opts);
    assert.deepEqual([t.columnNow('s'), now(t)], ['In Review', 'the pull request is ready to merge']);
  };

  test('and that the user puts in Ready before it landed is left to landing first, and then goes on and lands', async () => {
    const { t, poll, pollUntil } = await heldCard({ card: { column: 'Ready', labels: ['ready-to-land'] }, phase: 'building' });
    await poll();
    assert.deepEqual([t.columnNow('s'), t.labelsNow('s').includes('ready-to-land')], ['Ready', false]);
    assert.equal(now(t), 'temper has stopped, as the card was moved to Ready');
    await poll();
    assert.equal(t.columnNow('s'), 'In Progress');
    assert.ok(t.comments('s').some((text) => text.endsWith('Going on where it stopped')));
    await pollUntil(() => now(t) === 'the pull request is ready to merge', 'the card to land');
    await staysReadyToMerge(t);
    assert.deepEqual([t.needsYou('s'), rolesThatRan(t)], [[], []]);
  });

  test('is Blocked by a temper that restarted after it was sent to its fix', async () => {
    const { t } = await sentToFix();
    clearPause(t.home);
    watch(t);
    await inColumn(t, 'Blocked');
    await waitFor(() => t.needsYou('s').length === 1, 'NEEDS YOU');
    assert.match(t.needsYou('s')[0], /already In Progress when temper came to it.*until TEMPER-126 is done/);
    assert.deepEqual(rolesThatRan(t), []);
  });
});
