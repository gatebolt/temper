import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { UploadRefused } from '../lib/board.ts';
import { KaneoError } from '../lib/kaneo.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { nextStep } from '../lib/team/core/decisions/next-step.ts';
import { talkIn } from '../lib/team/core/decisions/questions.ts';
import { goOnWith, letGo, progressAtStop, takenOffDocsOnly } from '../lib/team/stopped-cards.ts';
import { cardSpeaker } from '../lib/watch/card-speaker.ts';
import { takeUpStoppedCards } from '../lib/watch/user-moves.ts';
import { claimed, count, refuseEdits, rewriteOnGithub, sessionIds, WHY } from './helpers/build-checks.mjs';
import {
  bash, BRANCH, cleanReview, closeBuildRigs, CODE, commit, COST, FAILS, GATE, GOOD_WORK, HANG, openBuildRigs, report, rolesThatRan,
  teamScript, TEST, writeFile,
} from './helpers/build-rig.mjs';
import { commitFiles, git } from './helpers/card-repo.mjs';
import { asksUser, codeOf, edit, noteFileOf, RUN_TEST, session, sessionsBy, testOf } from './helpers/fix-sessions.mjs';
import { gate } from './helpers/role-rig.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { waitFor } from './helpers/wait-for.mjs';

before(openBuildRigs);
after(closeBuildRigs);

const READY = [];
const ANSWER = 'All of them, in the order of the table.';
const answer = (...answers) => answers.map((text) => `Answer: ${text}`);
const KANEO_DOWN = new KaneoError({ status: 503, code: undefined, message: 'Kaneo is down' });

const ENGINEER_ASKS = [session(asksUser('engineer')), session(...GOOD_WORK['engineer 1'])];

const held = (t) => t.m.stoppedCards.get(t.task.id);
const localFilesOf = (t, sessionId) => readdirSync(t.o.paths.cards).filter((name) => name.startsWith(sessionId));
const isInWorktree = (t, sha) => git(t.worktree, 'merge-base', 'HEAD', sha) === sha;

async function stops(t, reason) {
  await t.finish();
  assert.equal(await t.column(), 'Blocked');
  assert.match(t.needsYou().at(-1), reason);
  assert.equal(t.build.isOver(), true, 'the builder is free');
}

async function goesOn(t, said) {
  for (const text of said) await t.say(text);
  await t.usersBoard.moveCard(t.task.id, 'In Progress');
  assert.notEqual(await t.claim(), null);
}

async function lands(t) {
  const stopsBefore = t.needsYou().length;
  await t.finish();
  assert.deepEqual(t.needsYou().slice(stopsBefore), []);
  assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);
}

function userPushes(t, files) {
  const theirs = join(t.base, 'the-users-clone');
  git(t.base, 'clone', '-q', '-b', BRANCH, t.host.remote, theirs);
  const sha = commitFiles(theirs, files, 'fix: the user helps');
  git(theirs, 'push', '-q');
  return sha;
}

function userCommits(t, files) {
  return commitFiles(t.worktree, files, 'fix: the user helps');
}

const withInstall = (command) => ({ '.claude/temper.md': `- Install: ${command}\n- Gates: node --version\n` });

describe('a stopped card', { concurrency: 3 }, () => {
  test('goes on with the answers: same branch, plan, story, pull request and costs, and one install', async () => {
    const installs = join(tempDir('temper-installs-'), 'log');
    const t = await claimed({ files: withInstall(`echo x >> ${installs}`), work: { 'engineer 1': ENGINEER_ASKS } });
    await stops(t, /The Engineer \(task 1\) asks you:/);
    assert.equal(held(t).wayOn, 'answer');
    const before = git(t.worktree, 'rev-parse', 'HEAD');

    await goesOn(t, answer(ANSWER, 'And a header.'));
    await lands(t);
    assert.deepEqual(rolesThatRan(t), [
      'architect card', 'tech-lead card', 'engineer 1', 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'check card',
    ]);
    const note = noteFileOf(t, sessionsBy(t, 'engineer', 1)[1]);
    assert.ok(note.includes('question: Which columns?'), note);
    assert.ok(note.includes(`answer: ${ANSWER} And a header.`), note);
    assert.equal(count(note, 'answer: '), 1);
    assert.ok(isInWorktree(t, before));
    assert.equal(readFileSync(installs, 'utf8'), 'x\n');
    assert.equal(t.github.state().prs.length, 1);
    assert.equal(t.comments().filter((text) => text.includes('**STATUS**')).length, 1);
    assert.ok(t.comment('STATUS').includes(`Cost so far:** $${(8 * COST).toFixed(2)}`), t.comment('STATUS'));
    assert.equal(t.m.stoppedCards.size, 0);
    for (const id of sessionIds(t)) assert.deepEqual(localFilesOf(t, id), []);
  });

  test('whose role died goes on in the same round, with its files saved and its earlier test run as proof', async () => {
    const [writeTest, runTest, writeCode, , , itsReport] = GOOD_WORK['engineer 1'];
    const t = await claimed({ work: {
      'engineer 1': [
        [...session(writeTest, runTest).slice(0, -1), FAILS],
        session(writeCode, runTest, commit(CODE, TEST), itsReport),
      ],
      'reviewer 1': [HANG],
    } });
    await stops(t, /The Engineer .* stopped before it was done/);
    const [died] = sessionsBy(t, 'engineer', 1);
    assert.equal(git(t.worktree, 'log', '-1', '--format=%s'), 'chore(KAN-1): save the unfinished work of the Engineer (task 1)');
    assert.equal(git(t.host.remote, 'rev-parse', BRANCH), git(t.worktree, 'rev-parse', 'HEAD'));
    assert.notDeepEqual(localFilesOf(t, died), []);
    await goesOn(t, READY);
    await t.untilRunning('reviewer 1');
    assert.deepEqual(rolesThatRan(t).slice(2), ['engineer 1', 'engineer 1', 'reviewer 1']);
    assert.match(t.ran()[3].argv[1], /1\.engineer\.r1\./);
    assert.deepEqual(localFilesOf(t, died), []);
  });

  test('whose role was refused twice gives it two new tries', async () => {
    const refused = session(bash('true'));
    const t = await claimed({ work: { 'engineer 1': [refused, refused, refused, session(...GOOD_WORK['engineer 1'])], 'reviewer 1': [HANG] } });
    await stops(t, /The Engineer .* had two tries/);
    await goesOn(t, answer(ANSWER));
    await t.untilRunning('reviewer 1');
    assert.equal(sessionsBy(t, 'engineer', 1).length, 4);
  });

  test('that reached its cost limit goes on with a new budget', async () => {
    const t = await claimed({ limits: { cardCostLimitUsd: 2 * COST } });
    await stops(t, /cost limit:\n```text\ncost \$0\.50 of \$0\.50/);
    await goesOn(t, READY);
    await stops(t, /cost limit:\n```text\ncost \$0\.50 of \$0\.50/);
    assert.deepEqual(rolesThatRan(t).slice(2), ['engineer 1', 'reviewer 1']);
  });

  test('is held for landing too, also when a watcher that stops cut it off, with the local files that its role goes on with', async () => {
    const t = await claimed({ work: { 'engineer 1': ENGINEER_ASKS } });
    await stops(t, /asks you/);
    const isHeld = () => cardSpeaker(t.o, t.m, t.ctx).isHeld(t.task);
    assert.equal(isHeld(), true);
    await goesOn(t, READY);
    await t.build.stop(t.ctx, WHY);
    assert.equal(await t.column(), 'Blocked');
    assert.equal(isHeld(), true);
    assert.notDeepEqual(localFilesOf(t, sessionIds(t).at(-1)), []);
  });

  test('makes the new card that could not be made before', async () => {
    const PLAN = '.scratch/kan-1-export-csv/plan.md';
    const plan = `### Task 1: Write ${CODE}\n- Model: Sonnet — an ordinary change\n- Files: ${CODE}, ${TEST}\n- Tests: ${TEST}\n- Proof: node --test ${TEST}\n- Criteria: C1, C2`;
    const t = await claimed({ work: {
      'architect card': [session(...GOOD_WORK['architect card']), session(report(4))],
      'tech-lead card': session(writeFile(PLAN, plan), commit(PLAN), report()),
      'engineer 1': [
        session(writeFile(TEST, testOf(1)), bash(RUN_TEST), writeFile(CODE, codeOf(1)), bash(RUN_TEST), commit(CODE, TEST), report()),
        session(report(5)), [HANG],
      ],
      'reviewer 1': session(report(0)),
    } });
    const { board } = t.ctx;
    const { createCard } = board;
    board.createCard = async () => {
      throw new KaneoError({ status: 400, code: 'BAD_REQUEST', message: 'no such type' });
    };
    await stops(t, /could not make and link the new card:\n```text\n.*no such type.*\nits title is "[^"\n]+"\n```/);
    board.createCard = createCard;
    await goesOn(t, READY);
    await t.pollUntil(() => sessionsBy(t, 'engineer', 1).length === 3, 'the Engineer to go on');
    assert.deepEqual((await t.usersBoard.listCards()).map(({ column }) => column), ['In Progress', 'Grilling']);
  });
});

describe('a held card does not go on, and is held again once,', { concurrency: 3 }, () => {
  for (const [what, spoil, reason, putRight] of [
    ['on another branch', (t) => git(t.worktree, 'checkout', '-q', '-b', 'elsewhere'), /is not on feat\/KAN-1-export-csv/,
      (t) => git(t.worktree, 'checkout', '-q', BRANCH)],
    ['with changed files', (t) => t.writeInWorktree({ 'lib/mine.ts': 'x' }),
      /temper did not go on with the card\. These files .* changed but not committed:\n```text\nlib\/mine\.ts\n/,
      (t) => rmSync(join(t.worktree, 'lib', 'mine.ts'))],
    ['with its folder gone', (t) => rmSync(t.worktree, { recursive: true }), /temper could not go on with the card:\n```text\n.+/, null],
  ]) {
    test(what, async () => {
      const t = await claimed({ work: { 'engineer 1': [ENGINEER_ASKS[0], [HANG]] } });
      await stops(t, /asks you/);
      spoil(t);
      await goesOn(t, answer(ANSWER));
      await stops(t, reason);
      assert.equal(rolesThatRan(t).length, 3);
      assert.deepEqual([...t.m.stoppedCards.keys()], [t.task.id]);
      assert.equal(held(t).wayOn, 'ready');
      if (putRight === null) return;
      putRight(t);
      await goesOn(t, READY);
      await t.pollUntil(() => rolesThatRan(t).length === 4, 'the Engineer to go on');
      assert.ok(noteFileOf(t, sessionsBy(t, 'engineer', 1)[1]).includes(ANSWER));
    });
  }

  test('with its branch deleted on GitHub, though it never had a pull request', async () => {
    const t = await claimed({ work: { 'engineer 1': ENGINEER_ASKS } });
    t.github.setState({ fail: { 'pr create': 'API call failed: non-200 OK status code: 502 Bad Gateway' } });
    await stops(t, /asks you/);
    t.github.setState({ fail: {} });
    git(t.host.remote, 'update-ref', '-d', `refs/heads/${BRANCH}`);
    for (const said of [answer(ANSWER), READY]) {
      await goesOn(t, said);
      await stops(t, /temper did not go on with the card\. The branch \S+ is no longer on GitHub\./);
      assert.doesNotMatch(t.needsYou().at(-1), /button on its pull request/);
      assert.deepEqual(t.branches(), ['main']);
    }
  });

  test('with its branch and its pull request there, and the branch then deleted', async () => {
    const t = await claimed({ work: { 'engineer 1': ENGINEER_ASKS } });
    await stops(t, /asks you/);
    git(t.host.remote, 'update-ref', '-d', `refs/heads/${BRANCH}`);
    await goesOn(t, answer(ANSWER));
    await stops(t, /\n1\. Restore the branch \S+ on GitHub, with the button on its pull request\n2\. Move the card to Ready\n/);
    assert.deepEqual(t.branches(), ['main']);
  });
});

describe('an install that did not work', { concurrency: 3 }, () => {
  const LOCK = 'test "$(cat lock)" = right';

  test('runs again, though GitHub never had a branch of the card', async () => {
    const fixed = join(tempDir('temper-installs-'), 'fixed');
    const t = await claimed({ files: withInstall(`test -e ${fixed}`), work: { 'architect card': [HANG] } });
    await stops(t, /The install failed/);
    await goesOn(t, READY);
    await stops(t, /The install failed/);
    assert.doesNotMatch(t.needsYou().at(-1), /only in temper's clone/);
    writeFileSync(fixed, '');
    await goesOn(t, READY);
    await t.untilRunning('architect card');
    assert.match(t.comment('STATUS'), /temper installed the packages/);
    assert.equal(sessionsBy(t, 'architect', 'card').length, 1);
  });

  test('uses the Install and Gates lines that were put right on main', async () => {
    const t = await claimed({ files: withInstall('false'), work: { 'architect card': [FAILS] } });
    await stops(t, /The install failed/);
    const installed = join(t.worktree, '..', 'installed-with-the-new-line');
    t.pushFiles({ '.claude/temper.md': `- Install: touch ${installed}\n- Gates: node --help\n` });
    await goesOn(t, READY);
    await stops(t, /The Architect .* stopped before it was done/);
    assert.equal(existsSync(installed), true);
    assert.deepEqual([held(t).isInstalled, held(t).onTeam.gates], [true, ['node --help']]);
  });

  test('uses the lockfile that was put right on main', async () => {
    const t = await claimed({ files: { ...withInstall(LOCK), lock: 'wrong\n' }, work: { 'architect card': [HANG] } });
    await stops(t, /The install failed/);
    t.pushFiles({ lock: 'right\n' });
    await goesOn(t, READY);
    await t.untilRunning('architect card');
  });

  test('does not run when main conflicts with what the user committed', async () => {
    const t = await claimed({ files: { ...withInstall(LOCK), lock: 'wrong\n' } });
    await stops(t, /The install failed/);
    userCommits(t, { lock: 'mine\n' });
    t.pushFiles({ lock: 'right\n' });
    await goesOn(t, READY);
    await stops(t, /temper could not merge main into the branch before the install, as these files conflict:\n```text\nlock\n/);
    assert.deepEqual(t.ran(), []);
  });

  test('does not run when temper.md on main can no longer be read', async () => {
    const t = await claimed({ files: withInstall('false') });
    await stops(t, /The install failed/);
    t.pushFiles({ '.claude/temper.md': '- Gates: none\n' });
    await goesOn(t, READY);
    await stops(t, /The repo is not ready for temper:\n```text\n.*no "- Install:" line/);
    assert.equal(held(t).isInstalled, false);
  });
});

describe('code that the user commits while the card is stopped', { concurrency: 3 }, () => {
  for (const [asker, next, work] of [
    ['tech-lead card', 'engineer 1',
      { 'tech-lead card': [session(asksUser('tech-lead')), session(...GOOD_WORK['tech-lead card'])], 'engineer 1': [HANG] }],
    ['engineer 1', 'reviewer 1', { 'engineer 1': ENGINEER_ASKS, 'reviewer 1': [HANG] }],
  ]) {
    test(`and pushes is taken, and the ${asker} is not told to undo it`, async () => {
      const t = await claimed({ work });
      await stops(t, /asks you/);
      const theirs = userPushes(t, { 'lib/user.ts': 'export const theirs = 1;\n' });
      await goesOn(t, answer(ANSWER));
      await t.untilRunning(next);
      assert.ok(isInWorktree(t, theirs));
      assert.deepEqual(rolesThatRan(t).slice(-3), [asker, asker, next]);
    });
  }

  test('after the Check has passed is tested and checked before it lands', async () => {
    const [ran, itsReport] = GOOD_WORK['check card'];
    const checks = [session(ran, writeFile('lib/left.ts', 'x'), itsReport), session(ran, itsReport)];
    const qa = session(...GOOD_WORK['qa card']);
    const t = await claimed({ work: { 'check card': checks, 'qa card': [qa, qa] } });
    await stops(t, /After the Check, these files are changed but not committed:\n```text\nlib\/left\.ts/);
    userCommits(t, { 'lib/left.ts': 'export const theirs = 1;\n' });
    await goesOn(t, READY);
    await t.pollUntil(() => rolesThatRan(t).length === 9, 'QA and the Check to run again');
    assert.deepEqual(rolesThatRan(t).slice(-3), ['check card', 'qa card', 'check card']);
  });

  test('during the round of QA is tested again after QA got its answer, and main is merged first', async () => {
    const qa = session(...GOOD_WORK['qa card']);
    const t = await claimed({ work: { 'qa card': [session(asksUser('qa')), qa, qa], 'check card': [HANG] } });
    await stops(t, /QA asks you/);
    userCommits(t, { 'lib/user.ts': 'export const theirs = 1;\n' });
    const newest = t.pushFiles({ 'lib/main.ts': 'export const main = 1;\n' });
    await goesOn(t, answer(ANSWER));
    await t.untilRunning('check card');
    assert.deepEqual(rolesThatRan(t).slice(-4), ['qa card', 'qa card', 'qa card', 'check card']);
    assert.ok(noteFileOf(t, sessionsBy(t, 'qa', 'card')[1]).includes(ANSWER));
    assert.ok(isInWorktree(t, newest));
  });

  test('is told apart from a commit that the role made and then hid from its worktree', async () => {
    const strays = [writeFile('lib/stray.ts', 'x'), commit('lib/stray.ts'), bash('git checkout -q --detach HEAD~1'), FAILS];
    const t = await claimed({ work: { 'reviewer 1': [strays, session(...cleanReview), session(...cleanReview)] } });
    await stops(t, /The Reviewer .* stopped before it was done/);
    git(t.worktree, 'checkout', '-q', BRANCH);
    userCommits(t, { 'lib/user.ts': 'export const theirs = 1;\n' });
    await goesOn(t, READY);
    await stops(t, /The Reviewer .* had two tries[^]*undo your changes to lib\/stray\.ts with/);
  });

  test('cannot be told apart when the clone could not be read at the stop, so all of it is looked at and none excused', async () => {
    const strays = [writeFile('lib/stray.ts', 'x'), commit('lib/stray.ts'), bash('git config filter.x.clean cat'), FAILS];
    const t = await claimed({ work: { 'reviewer 1': [strays, session(...cleanReview), session(...cleanReview)] } });
    await stops(t, /git config has filter\.x/);
    assert.equal(held(t).tipAtStop.commit, null);
    git(t.clone, 'config', '--unset', 'filter.x.clean');
    await goesOn(t, READY);
    await stops(t, /undo your changes to lib\/stray\.ts with/);
    assert.equal(held(t).progress.events.filter(({ kind }) => kind === 'others-committed').length, 1);
  });
});

describe('code that the user commits is not forgotten when the card does not go on at first', { concurrency: 3 }, () => {
  const THEIRS = { 'lib/user.ts': 'export const theirs = 1;\n' };
  const LEFT = 'lib/left.ts';
  const removeLeftFile = (t) => rmSync(join(t.worktree, LEFT));

  async function stopsAfterTheCheck() {
    const [ran, itsReport] = GOOD_WORK['check card'];
    const nextReport = report(1, edit('check', /- pnpm typecheck[^]*?(?=\n(?!- ))/, `- ${GATE} — it runs`, 1));
    const checks = [session(ran, writeFile(LEFT, 'x'), itsReport), session(ran, nextReport)];
    const qa = session(...GOOD_WORK['qa card']);
    const t = await claimed({ work: { 'check card': checks, 'qa card': [qa, qa] } });
    await stops(t, /After the Check, these files are changed but not committed/);
    return t;
  }

  async function landsAfterQaAndTheCheck(t) {
    await lands(t);
    assert.deepEqual(rolesThatRan(t).slice(-3), ['check card', 'qa card', 'check card']);
  }

  for (const [howOften, refusals] of [['once', 1], ['twice', 2]]) {
    test(`as files are changed, ${howOften}: QA and the Check see it before it lands`, async () => {
      const t = await stopsAfterTheCheck();
      userCommits(t, THEIRS);
      for (let i = 0; i < refusals; i += 1) {
        await goesOn(t, READY);
        await stops(t, /temper did not go on with the card\. These files/);
      }
      removeLeftFile(t);
      await goesOn(t, READY);
      await landsAfterQaAndTheCheck(t);
    });
  }

  test('as GitHub refuses the draft after temper took the code: QA and the Check see it before it lands', async () => {
    const t = await stopsAfterTheCheck();
    removeLeftFile(t);
    const theirs = userPushes(t, THEIRS);
    t.github.setState({ fail: { 'pr ready': 'GraphQL: something is not allowed' } });
    await goesOn(t, READY);
    await stops(t, /temper could not go on with the card:\n```text\n.*something is not allowed/);
    assert.ok(isInWorktree(t, theirs));
    t.github.setState({ fail: {} });
    await goesOn(t, READY);
    await landsAfterQaAndTheCheck(t);
  });

  test('and the Reviewer that goes on is not told to undo it', async () => {
    const t = await claimed({ work: { 'reviewer 1': [[FAILS], session(...cleanReview)] } });
    await stops(t, /The Reviewer .* stopped before it was done/);
    userCommits(t, THEIRS);
    t.writeInWorktree({ [LEFT]: 'x' });
    await goesOn(t, READY);
    await stops(t, /temper did not go on with the card\. These files/);
    removeLeftFile(t);
    await goesOn(t, READY);
    await lands(t);
    assert.equal(sessionsBy(t, 'reviewer', 1).length, 2);
  });

  test('and stays unknown when the clone could not be read at the first stop, though it can be at the next', async () => {
    const strays = [writeFile('lib/stray.ts', 'x'), commit('lib/stray.ts'), bash('git config filter.x.clean cat'), FAILS];
    const t = await claimed({ work: { 'reviewer 1': [strays, session(...cleanReview), session(...cleanReview)] } });
    await stops(t, /git config has filter\.x/);
    git(t.clone, 'config', '--unset', 'filter.x.clean');
    t.writeInWorktree({ [LEFT]: 'x' });
    await goesOn(t, READY);
    await stops(t, /temper did not go on with the card\. These files/);
    removeLeftFile(t);
    await goesOn(t, READY);
    await stops(t, /undo your changes to lib\/stray\.ts with/);
    assert.equal(held(t).progress.events.filter(({ kind }) => kind === 'others-committed').length, 1);
  });
});

describe('what a role left unfinished at the stop', { concurrency: 3 }, () => {
  test('is named in the first NEEDS YOU when the role may not commit it, with what to do before Ready', async () => {
    const t = await claimed({ work: { 'reviewer 1': [[writeFile('lib/stray.ts', 'x'), FAILS], [HANG]] } });
    await stops(t, /The Reviewer .* stopped before it was done/);
    assert.match(t.needsYou()[0], /\n\nBefore you move the card to Ready, commit these files in `[^\n`]*kan-1-export-csv`[^\n]*The files: lib\/stray\.ts\.[^\n]*\n\n\*\*Built so far:\*\*/);
    git(t.worktree, 'add', 'lib/stray.ts');
    git(t.worktree, 'commit', '-q', '-m', 'feat: keep it');
    await goesOn(t, READY);
    await t.pollUntil(() => sessionsBy(t, 'reviewer', 1).length === 2, 'the Reviewer to go on');
  });

  test('is told when git cannot save it', async () => {
    const replaceFolder = { sh: 'mv docs "$TMPDIR/moved-$$" && ln -s "$TMPDIR/moved-$$" docs' };
    const t = await claimed({ files: { 'docs/a.md': 'a\n' }, work: { 'engineer 1': [[replaceFolder, FAILS]] } });
    await stops(t, /stopped before it was done/);
    assert.match(t.needsYou()[0], /temper could not save what the Engineer \(task 1\) left unfinished: error: 'docs\/a\.md' is beyond a symbolic link/);
    assert.match(t.needsYou()[0], /The files: [^\n]*docs/);
  });

  test('cannot be named when no role is at work and the worktree cannot be read, and that is said', async () => {
    const t = await claimed({ files: withInstall('git config filter.x.clean cat') });
    await stops(t, /git config has filter\.x/);
    assert.deepEqual(t.ran(), []);
    assert.match(
      t.needsYou()[0],
      /\n\n[^\n]*Before you move the card to Ready, commit any changed files in `[^\n`]*kan-1-export-csv`[^\n]*temper could not read which files are changed: [^\n]*filter\.x[^\n]*\n\n\*\*Built so far:\*\*/,
    );
  });

  // The Engineer has a commit of its own on the README when main changes it too.
  async function mergesMain({ inFirst, inSecond = [HANG] }) {
    const t = await claimed();
    const { closed, open } = gate(t);
    const conflicts = { sh: `git fetch -q '${t.host.remote}' main && ! git merge -q FETCH_HEAD` };
    t.script(teamScript('KAN-1', { work: { 'engineer 1': [
      [writeFile('README.md', 'mine'), commit('README.md'), closed, ...inFirst(conflicts)],
      [conflicts, { sh: `touch '${join(t.base, 'conflicts-again')}'` }, ...inSecond],
    ] } }));
    await t.untilRunning('engineer 1');
    t.pushFiles({ 'README.md': 'theirs\n' });
    open();
    return t;
  }

  for (const [what, inFirst, said, reason] of [
    ['died', (conflicts) => [conflicts, FAILS], READY, /stopped before it was done/],
    ['staged the markers and died', (conflicts) => [conflicts, { sh: 'git add README.md' }, FAILS], READY, /stopped before it was done/],
    ['asked the user', (conflicts) => [...ENGINEER_ASKS[0].slice(0, -1), conflicts, ENGINEER_ASKS[0].at(-1)], answer(ANSWER), /asks you/],
  ]) {
    test(`is taken back when it is a merge in conflict and the role ${what}, and the role can merge again`, async () => {
      const t = await mergesMain({ inFirst });
      await stops(t, reason);
      assert.equal(git(t.worktree, 'status', '--porcelain'), '');
      assert.equal(git(t.host.remote, 'show', `${BRANCH}:README.md`), 'mine');
      await goesOn(t, said);
      await t.pollUntil(() => existsSync(join(t.base, 'conflicts-again')), 'the merge to conflict again');
    });
  }

  test('is left as it is, and that is said, when a merge in conflict cannot be taken back', async () => {
    // temper removes a lock that is a file.
    const lock = { sh: `mkdir -p "$(git rev-parse --git-path index.lock)/a-folder"` };
    const t = await mergesMain({ inFirst: (conflicts) => [conflicts, writeFile('lib/left.ts', 'x'), lock, FAILS] });
    await stops(t, /stopped before it was done/);
    assert.match(t.needsYou()[0], /temper could not save what the Engineer \(task 1\) left unfinished: .*index\.lock/);
    assert.match(t.needsYou()[0], /The files: README\.md, lib\/left\.ts\./);
    assert.equal(git(t.host.remote, 'show', `${BRANCH}:README.md`), 'mine');
  });
});

describe('what a role reported before a stop that had another reason', { concurrency: 3 }, () => {
  // Someone rewrites the branch on GitHub while the role is at work.
  async function pushIsRefusedDuring(worker, work) {
    const t = await claimed();
    const { closed, open } = gate(t);
    const [first, ...later] = work[worker];
    t.script(teamScript('KAN-1', { work: { ...work, [worker]: [[closed, ...first], ...later] } }));
    await t.untilRunning(worker);
    const mine = git(t.host.remote, 'rev-parse', BRANCH);
    rewriteOnGithub(t);
    open();
    await waitFor(() => !t.build.isRunning(), `${worker} to end`);
    git(t.worktree, 'commit', '-q', '--allow-empty', '-m', 'chore: something to push');
    await stops(t, /could not be pushed to GitHub/);
    assert.equal(held(t).wayOn, 'ready');
    git(t.host.remote, 'update-ref', `refs/heads/${BRANCH}`, mine);
    return t;
  }

  test('is put to the user next when it is a question, which Ready does not answer and nobody asks twice', async () => {
    const t = await pushIsRefusedDuring('engineer 1', { 'engineer 1': ENGINEER_ASKS, 'reviewer 1': [HANG] });
    await goesOn(t, READY);
    await stops(t, /The Engineer \(task 1\) asks you:\n```text\nWhich columns\?/);
    assert.equal(rolesThatRan(t).length, 3);
    await goesOn(t, answer(ANSWER));
    await t.untilRunning('reviewer 1');
    assert.ok(noteFileOf(t, sessionsBy(t, 'engineer', 1)[1]).includes(ANSWER));
  });

  test('counts when it is an accepted report: the next role goes on', async () => {
    const t = await pushIsRefusedDuring('engineer 1', { 'engineer 1': [ENGINEER_ASKS[1]], 'reviewer 1': [HANG] });
    await goesOn(t, READY);
    await t.untilRunning('reviewer 1');
    assert.equal(sessionsBy(t, 'engineer', 1).length, 1);
  });

  test('counts when Kaneo refused a file of it, which stays on the VM also after the card has landed', async () => {
    const t = await claimed({ work: { 'engineer 1': ENGINEER_ASKS } });
    const { upload } = t.ctx.board;
    t.ctx.board.upload = async (card, file) => {
      if (sessionsBy(t, 'engineer', 1).length === 1 && file.name.endsWith('.stderr.log')) throw new UploadRefused(file.name, 403);
      return upload(card, file);
    };
    t.script(teamScript('KAN-1', { work: { 'engineer 1': [[{ stderr: 'a warning' }, ...ENGINEER_ASKS[0]], ENGINEER_ASKS[1]] } }));
    await stops(t, /Kaneo refused to keep a file of the card/);
    t.ctx.board.upload = upload;
    await goesOn(t, READY);
    await stops(t, /asks you/);
    await goesOn(t, answer(ANSWER));
    await lands(t);
    const { stderr, snapshots } = roleSessionFiles(t.o, sessionsBy(t, 'engineer', 1)[0]);
    assert.deepEqual([existsSync(stderr), existsSync(snapshots)], [true, false]);
  });
});

describe('a card that is deleted after it went on leaves no local files', { concurrency: 2 }, () => {
  const isDeleted = async () => null;

  test('when a role is at work again', async () => {
    const t = await claimed({ work: { 'engineer 1': [ENGINEER_ASKS[0], [HANG]] } });
    await stops(t, /asks you/);
    await goesOn(t, answer(ANSWER));
    await t.pollUntil(() => sessionsBy(t, 'engineer', 1).length === 2, 'the Engineer to go on');
    assert.notDeepEqual(sessionIds(t).flatMap((id) => localFilesOf(t, id)), []);
    t.ctx.board.columnOf = isDeleted;
    t.ctx.cards = [];
    assert.equal(await t.build.tick(t.ctx), 'finished');
    assert.deepEqual(sessionIds(t).flatMap((id) => localFilesOf(t, id)), []);
  });

  test('when temper is about to say why it stopped again', async () => {
    const t = await claimed({ work: { 'engineer 1': [ENGINEER_ASKS[0], [FAILS]] } });
    await stops(t, /asks you/);
    await goesOn(t, answer(ANSWER));
    t.ctx.board.columnOf = isDeleted;
    await t.finish();
    assert.match(t.posts.join('\n'), /deleted from the board before temper could say why it stopped/);
    assert.equal(sessionsBy(t, 'engineer', 1).length, 2);
    assert.deepEqual(sessionIds(t).flatMap((id) => localFilesOf(t, id)), []);
  });
});

describe('nothing is done twice', { concurrency: 2 }, () => {
  test('when Kaneo fails just as the card stops', async () => {
    const t = await claimed({ work: { 'reviewer 1': [[writeFile('lib/stray.ts', 'x'), FAILS]] } });
    const { moveCard } = t.ctx.board;
    let refusals = 2;
    t.ctx.board.moveCard = async (...args) => {
      if (args[1] === 'Blocked' && refusals-- > 0) throw KANEO_DOWN;
      return moveCard(...args);
    };
    await t.pollUntil((said) => said === 'finished', 'the build to finish', { retryOutages: true });
    assert.equal(t.needsYou().length, 1);
    assert.equal(t.m.stoppedCards.size, 1);
    assert.equal(held(t).progress.events.filter(({ kind }) => kind === 'stopped').length, 1);
  });

  test('when Kaneo and GitHub fail while the card is taken up again', async () => {
    const t = await claimed({ work: { 'engineer 1': [ENGINEER_ASKS[0], [HANG]] } });
    await stops(t, /asks you/);
    const theirs = userPushes(t, { 'lib/user.ts': 'export const theirs = 1;\n' });
    await goesOn(t, answer(ANSWER));
    const githubIsBack = t.takeGithubDown();
    await assert.rejects(t.poll());
    githubIsBack();
    const kaneoIsBack = refuseEdits(t, KANEO_DOWN);
    await assert.rejects(t.poll());
    await assert.rejects(t.poll());
    kaneoIsBack();
    await t.pollUntil(() => sessionsBy(t, 'engineer', 1).length === 2, 'the Engineer to go on');
    assert.ok(isInWorktree(t, theirs));
    assert.equal(count(t.comment('STATUS'), 'temper goes on with the card'), 1);
    assert.equal(t.needsYou().length, 1);
  });
});

test('the answers of a held card are kept as one, with the comments that they stand in', () => {
  const answers = [{ id: 'm1', text: 'Name and date.' }, { id: 'm4', text: 'And the price.' }];
  const { progress } = goOnWith({ wayOn: 'answer', progress: { plan: null, events: [] } }, answers);
  assert.deepEqual(progress.events, [
    { kind: 'user-answered', answer: 'Name and date.\n\nAnd the price.', comments: ['m1', 'm4'] },
  ]);
});

test('the files of a session whose memory was full are deleted when the card is let go', () => {
  const worker = { role: 'engineer', task: 1, round: 1 };
  const soFar = { startCommit: 'c0', sessions: ['s1', 's2'], failedTries: [], model: 'Sonnet', reason: 'ordinary' };
  const full = { kind: 'memory-full', worker, soFar, tip: 'c1', tokens: null, next: 'split' };
  const deleted = [];
  const files = { deleteLocalCopies: (sessionId) => deleted.push(sessionId) };
  const events = [full, { kind: 'stopped', soFar: null }];
  const stoppedCards = new Map([['a-card', { files, progress: { plan: null, events } }]]);
  letGo({ stoppedCards }, 'a-card');
  assert.deepEqual(deleted, ['s1', 's2']);
  assert.equal(stoppedCards.size, 0);
});

describe('a docs-only Chore whose label the user took off', () => {
  const DOCS_ONLY = { kind: 'built-as', type: 'chore', docsOnly: true };
  const CHORE = { ...DOCS_ONLY, docsOnly: false };
  const stop = { kind: 'stopped', soFar: null };
  const look = { kind: 'place-unclear', what: 'its report is gone' };
  const soFar = { startCommit: 'c0', sessions: ['s1'], failedTries: [], model: 'Sonnet', reason: 'only text' };
  const asked = { kind: 'asked', soFar, endCommit: 'c1', handoff: {
    role: 'tech-writer', task: 'card', round: 1, kind: 'question', sessionId: 's1', summary: 'Asked.', to: 'user', questions: ['Which?'],
  } };
  const goesOnAfter = (events, answers, wayOn = 'answer') =>
    goOnWith({ wayOn, progress: takenOffDocsOnly({ plan: null, events }, ['type:chore']) }, answers).progress;

  test('goes on as it was with the label, and so does a card that was never docs-only', () => {
    const docsOnly = { plan: null, events: [DOCS_ONLY, stop] };
    assert.equal(takenOffDocsOnly(docsOnly, ['type:chore', 'docs-only']), docsOnly);
    for (const events of [[CHORE, stop], [stop]]) {
      const progress = { plan: null, events };
      assert.equal(takenOffDocsOnly(progress, ['type:chore']), progress);
    }
  });

  test('is a plain Chore before the word of the user, and before the look at a lost place', () => {
    const progress = goesOnAfter([DOCS_ONLY, asked, stop, look], [{ id: 'm1', text: ANSWER }]);
    assert.deepEqual(progress.events.map(({ kind }) => kind),
      ['built-as', 'asked', 'stopped', 'built-as', 'user-answered', 'place-unclear']);
    assert.deepEqual(progress.events[3], CHORE);
  });

  test('is moved to Ready and goes on with the Architect, though the user never read the question', () => {
    const progress = goesOnAfter([DOCS_ONLY, asked, stop], [], 'ready');
    assert.equal(progress.events.at(-1).kind, 'retried');
    assert.equal(nextStep(progress).role, 'architect');
  });

  test('is taken off docs-only once', () => {
    const once = takenOffDocsOnly({ plan: null, events: [DOCS_ONLY, stop] }, []);
    assert.equal(once.events.length, 3);
    assert.equal(takenOffDocsOnly(once, []), once);
  });
});

describe('a card whose place is unclear', () => {
  const [asker, look] = [{ role: 'engineer', task: 1, round: 1 }, { kind: 'place-unclear', what: 'its report is gone' }];
  const soFar = { startCommit: 'c0', sessions: ['s1'], failedTries: [], model: 'Sonnet', reason: 'ordinary' };
  const asked = { kind: 'asked', soFar, endCommit: 'c1',
    handoff: { ...asker, kind: 'question', sessionId: 's1', summary: 'Asked.', to: 'user', questions: ['Which columns?'] } };
  const stop = { kind: 'stopped', soFar: null };
  const card = (wayOn, events) => ({ wayOn, progress: { plan: null, events } });

  test('gives the answer to the role that asked, and the Architect still looks first', () => {
    const { progress } = goOnWith(card('answer', [asked, stop, look]), [{ id: 'm1', text: ANSWER }]);
    assert.deepEqual(progress.events.map(({ kind }) => kind), ['asked', 'stopped', 'user-answered', 'place-unclear']);
    assert.deepEqual([nextStep(progress).role, nextStep(progress).note.from], ['architect', 'watcher']);
    assert.deepEqual(talkIn(progress.events.slice(0, -1)).replies.map(({ answer: said }) => said), [ANSWER]);
  });

  test('keeps a question that the user has not read yet when it is moved to Ready', () => {
    const stopped = card('ready', [asked, stop, look]);
    assert.equal(goOnWith(stopped, []), stopped);
  });

  test('gets no second stop, unless something has happened since the last one', () => {
    const kindsAtStop = (events) => progressAtStop({ progress: { plan: null, events }, openRound: null }).events.map(({ kind }) => kind);
    assert.deepEqual(kindsAtStop([stop]), ['stopped']);
    assert.deepEqual(kindsAtStop([stop, look]), ['stopped', 'place-unclear']);
    assert.deepEqual(kindsAtStop([stop, { kind: 'retried' }]), ['stopped', 'retried', 'stopped']);
    assert.deepEqual(kindsAtStop([stop, { kind: 'retried' }, look]), ['stopped', 'retried', 'place-unclear', 'stopped']);
    assert.deepEqual(kindsAtStop([]), ['stopped']);
  });
});

describe('the claim of a held card', { concurrency: 3 }, () => {
  const polled = async (t) => {
    t.ctx.cards = await t.ctx.board.listCards();
    await takeUpStoppedCards(t.o, t.m, t.ctx);
  };
  const asked = async (work = {}) => {
    const t = await claimed({ work: { 'engineer 1': [ENGINEER_ASKS[0], [HANG]], ...work } });
    await stops(t, /asks you/);
    return t;
  };
  const engineerGoesOn = (t) => t.pollUntil(() => sessionsBy(t, 'engineer', 1).length === 2, 'the Engineer to go on');
  const noteOfEngineer = (t) => noteFileOf(t, sessionsBy(t, 'engineer', 1)[1]);

  test('gives the role the answers from before and after the move, in order', async () => {
    const t = await asked();
    await t.say('Answer: Name and date.');
    await polled(t);
    assert.equal(await t.column(), 'In Progress');
    await t.say('answer: And the price.');
    assert.notEqual(await t.claim(), null);
    await engineerGoesOn(t);
    assert.match(noteOfEngineer(t), /answer: Name and date\.\s+And the price\./);
  });

  test('loses nothing when the answers cannot be read, and starts the card once', async () => {
    const t = await asked();
    await t.say(`Answer: ${ANSWER}`);
    await polled(t);
    t.fake.state.failOnce.push('GET comment');
    await assert.rejects(t.claim(), { status: 503 });
    assert.notEqual(held(t), undefined);
    assert.notEqual(await t.claim(), null);
    assert.equal(held(t), undefined);
    await engineerGoesOn(t);
    assert.equal(count(noteOfEngineer(t), ANSWER), 1);
    assert.equal(t.needsYou().length, 1);
  });

  test('does not give an answer again that was used before the user moved the card away', async () => {
    const t = await asked();
    const beforeAnswer = held(t);
    await t.say(`Answer: ${ANSWER}`);
    await polled(t);
    assert.notEqual(await t.claim(), null);
    await engineerGoesOn(t);
    await t.build.stop(t.ctx, WHY);
    const { plan, events } = beforeAnswer.progress;
    const answered = { kind: 'user-answered', answer: ANSWER, comments: ['m1'] };
    t.m.stoppedCards.set(t.task.id, {
      ...beforeAnswer, wayOn: 'ready', answersBefore: null, progress: { plan, events: [...events, answered, events.at(-1)] },
      tipAtStop: { commit: git(t.worktree, 'rev-parse', 'HEAD') },
    });
    await t.usersBoard.moveCard(t.task.id, 'Ready');
    await polled(t);
    assert.match(t.comments().at(-1), /Moved to In Progress\n\nGoing on where it stopped$/);
    assert.notEqual(await t.claim(), null);
    await t.pollUntil(() => sessionsBy(t, 'engineer', 1).length === 3, 'the Engineer to go on');
    assert.equal(count(noteFileOf(t, sessionsBy(t, 'engineer', 1)[2]), ANSWER), 1);
  });
});
