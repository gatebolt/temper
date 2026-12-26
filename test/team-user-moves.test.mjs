import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { takeUpStoppedCards } from '../lib/watch/user-moves.ts';
import { claimed, count, tickAlone } from './helpers/build-checks.mjs';
import {
  bash, BRANCH, closeBuildRigs, CODE, commit, GATE, GOOD_WORK, HANG, openBuildRigs, report, rolesThatRan, teamScript, writeFile,
} from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';
import { asksUser, cleanCheckOf, noteFileOf, session, sessionsBy } from './helpers/fix-sessions.mjs';
import { gate } from './helpers/role-rig.mjs';
import { waitFor } from './helpers/wait-for.mjs';

before(openBuildRigs);
after(closeBuildRigs);

const KANEO_DOWN = new KaneoError({ status: 503, code: undefined, message: 'Kaneo is down' });
const ANSWER = 'All of them.';
const [WRITES_ITS_TEST] = GOOD_WORK['engineer 1'];
const ENGINEER = session(...GOOD_WORK['engineer 1']);
const ASKS = session(asksUser('engineer'));
const COMMITS_AND_ASKS = session(writeFile('lib/x.ts', 'x'), commit('lib/x.ts'), asksUser('engineer'));
const ONLY_IN_THE_CLONE = "The newest commits are only in temper's clone, not on GitHub: temper pushes nothing before it goes on with the card";

const held = (t) => t.m.stoppedCards.get(t.task.id);
const onGithub = (t) => git(t.host.remote, 'rev-parse', BRANCH);
const inWorktree = (t) => git(t.worktree, 'rev-parse', 'HEAD');
const commitInWorktree = (t, message) => git(t.worktree, 'commit', '-q', '--allow-empty', '-m', message);
const move = (t, column) => t.usersBoard.moveCard(t.task.id, column);
const now = (t) => /\*\*Now:\*\* (.*)\. \*\*Next:\*\*/.exec(t.comment('STATUS'))?.[1];
const engineers = (t) => sessionsBy(t, 'engineer', 1);

// The user moves the card just before temper asks for the first time where it is.
function userMovesAtTheNextLook(t, column) {
  const { board } = t.ctx;
  const { columnOf } = board;
  board.columnOf = async (id) => {
    board.columnOf = columnOf;
    await move(t, column);
    return columnOf(id);
  };
}

async function moved(t, column) {
  await move(t, column);
  await t.finish();
  assertHeldIn(t, column);
}
function assertHeldIn(t, column) {
  assert.equal(held(t)?.wayOn, 'user-moved');
  assert.equal(now(t), `temper has stopped, as the card was moved to ${column}`);
  assert.equal(t.build.isOver(), true, 'the builder is free');
}

async function goesOnFromReady(t, why = 'Going on where it stopped') {
  await move(t, 'Ready');
  t.ctx.cards = await t.ctx.board.listCards();
  await takeUpStoppedCards(t.o, t.m, t.ctx);
  assert.ok(t.comments().at(-1).endsWith(`Moved to In Progress\n\n${why}`), t.comments().at(-1));
  assert.notEqual(await t.claim(), null);
  assert.equal(held(t), undefined);
}

async function lands(t) {
  await t.finish();
  assert.deepEqual(t.needsYou(), []);
  assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);
}

const hasChangedFiles = (t) => waitFor(() => git(t.worktree, 'status', '--porcelain') !== '', 'the file to be there');

// The Engineer has a file that is not committed, and works on.
async function engineerAtWork() {
  const t = await claimed({ work: { 'engineer 1': [[WRITES_ITS_TEST, HANG], ENGINEER] } });
  await t.untilRunning('engineer 1');
  await hasChangedFiles(t);
  return t;
}

// The role has ended, and temper has not looked yet.
async function ended(worker, actions) {
  const t = await claimed();
  const { closed, open } = gate(t);
  const [first, ...later] = actions;
  t.script(teamScript('KAN-1', { work: { [worker]: [[closed, ...first], ...later] } }));
  await t.untilRunning(worker);
  open();
  await waitFor(() => !t.build.isRunning(), `${worker} to end`);
  return t;
}
const finishAlone = async (t) => { while ((await tickAlone(t)) !== 'finished'); };

describe('a card that the user moves while a role works', { concurrency: 3 }, () => {
  for (const column of ['Backlog', 'In Review', 'Blocked', 'Ready']) {
    test(`to ${column} is held with its files on GitHub, and Ready goes on with the same role in the same round`, async () => {
      const t = await engineerAtWork();
      await moved(t, column);
      assert.equal(await t.column(), column);
      assert.equal(onGithub(t), inWorktree(t));
      assert.equal(git(t.worktree, 'log', '-1', '--format=%s'), 'chore(KAN-1): save the unfinished work of the Engineer (task 1)');
      assert.doesNotMatch(t.comment('STATUS'), /not on GitHub/);
      await goesOnFromReady(t);
      await lands(t);
      assert.deepEqual(rolesThatRan(t).slice(2, 5), ['engineer 1', 'engineer 1', 'reviewer 1']);
      assert.match(t.ran()[3].argv[1], /1\.engineer\.r1\./);
    });
  }

  test('to Done is held too, but nothing is pushed, and the card says so; Ready goes on and pushes', async () => {
    const t = await engineerAtWork();
    await t.poll();
    const before = onGithub(t);
    await moved(t, 'Done');
    assert.equal(await t.column(), 'Done');
    assert.notEqual(inWorktree(t), before, 'its files are saved');
    assert.equal(onGithub(t), before);
    assert.equal(count(t.comment('STATUS'), ONLY_IN_THE_CLONE), 1);
    await goesOnFromReady(t);
    await lands(t);
    assert.equal(onGithub(t), inWorktree(t));
  });

  test('tells on STATUS which files are not committed', async () => {
    const t = await claimed({ work: { 'reviewer 1': [[writeFile('lib/stray.ts', 'x'), HANG]] } });
    await t.untilRunning('reviewer 1');
    await hasChangedFiles(t);
    await moved(t, 'Backlog');
    assert.match(t.comment('STATUS'), /Before you move the card to Ready, commit these files in `[^\n`]*kan-1-export-csv`[^\n]*The files: lib\/stray\.ts\./);
  });

  test('before it has a worktree is not held, and Ready builds it from the start', async () => {
    const t = await claimed({ work: { 'architect card': [HANG] } });
    const back = t.takeGithubDown();
    await assert.rejects(t.poll(), { name: 'HostError' });
    back();
    await move(t, 'Backlog');
    await t.finish();
    assert.equal(held(t), undefined);
    await move(t, 'Ready');
    assert.notEqual(await t.claim(), null);
    await t.untilRunning('architect card');
  });

  test('while temper takes it up again keeps its answer for later', async () => {
    const t = await claimed({ work: { 'engineer 1': [ASKS, ENGINEER] } });
    await t.finish();
    assert.equal(held(t).wayOn, 'answer');
    await t.say(`Answer: ${ANSWER}`);
    await move(t, 'In Progress');
    assert.notEqual(await t.claim(), null);
    t.github.setState({ fail: { 'pr view': 'API call failed: non-200 OK status code: 502 Bad Gateway' } });
    await assert.rejects(t.poll());
    await moved(t, 'Backlog');
    t.github.setState({ fail: {} });
    await goesOnFromReady(t);
    await t.finish();
    assert.equal(count(noteFileOf(t, engineers(t)[1]), ANSWER), 1);
    assert.equal(t.needsYou().length, 1);
  });
});

describe('a question whose reply was lost, on a card that the user then moves', { concurrency: 2 }, () => {
  async function askedAndMoved(column, answers) {
    const t = await claimed({ work: { 'engineer 1': [ASKS, ENGINEER] } });
    const { moveCard } = t.ctx.board;
    t.ctx.board.moveCard = async (...args) => {
      await moveCard(...args);
      if (args[1] !== 'Blocked') return;
      t.ctx.board.moveCard = moveCard;
      throw KANEO_DOWN;
    };
    await assert.rejects(t.finish(), { status: 503 });
    assert.equal(t.needsYou().length, 1);
    for (const answer of answers) await t.say(answer);
    await moved(t, column);
    return t;
  }

  for (const column of ['Ready', 'Backlog']) {
    test(`to ${column}, is answered once by the answer on the card`, async () => {
      const t = await askedAndMoved(column, [`Answer: ${ANSWER}`]);
      await goesOnFromReady(t, 'Going on with your answer');
      await t.finish();
      assert.equal(count(noteFileOf(t, engineers(t)[1]), ANSWER), 1);
      assert.equal(t.needsYou().length, 1);
      assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);
    });

    test(`to ${column}, is asked again without an answer`, async () => {
      const t = await askedAndMoved(column, []);
      await goesOnFromReady(t);
      await t.finish();
      assert.equal(await t.column(), 'Blocked');
      assert.equal(t.needsYou().length, 2);
      assert.equal(engineers(t).length, 1);
    });
  }
});

test('a card moved to Backlog while main is asked about a gate has its Check again after Ready, and no Engineer', async () => {
  const RED = 'node red.mjs';
  const ran = [bash(RED), report(0,
    ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 42 pass', `- ${RED} — it ran`],
    ['verdict: clean', 'verdict: blocking\nask: architect'], ['- minor: K1', `- blocking: K1 ${CODE}:1`])];
  const t = await claimed({
    files: {
      '.claude/temper.md': `- Install: none\n- Gates: ${RED}\n`,
      'red.mjs': `import { existsSync } from 'node:fs';
if (existsSync('${CODE}')) throw new Error('red'); else setTimeout(() => {}, 600_000);\n`,
    },
    work: { 'check card': [session(...ran), cleanCheckOf(RED)] },
  });
  await t.pollUntil(() => /temper runs the gates on main/.test(now(t)), 'main to be asked');
  await moved(t, 'Backlog');
  const newest = t.pushFiles({ 'red.mjs': '' });
  await goesOnFromReady(t);
  await lands(t);
  assert.equal(git(t.worktree, 'merge-base', 'HEAD', newest), newest);
  assert.deepEqual(rolesThatRan(t).slice(-3), ['qa card', 'check card', 'check card']);
});

describe('nothing is pushed when the card is in Done', { concurrency: 3 }, () => {
  test('though it got there as the build closes with a question, which is asked after Ready', async () => {
    const t = await ended('engineer 1', [COMMITS_AND_ASKS, ENGINEER]);
    const before = onGithub(t);
    userMovesAtTheNextLook(t, 'Done');
    await finishAlone(t);
    assert.equal(onGithub(t), before);
    assert.deepEqual(t.needsYou(), []);
    assertHeldIn(t, 'Done');
    await goesOnFromReady(t);
    await t.finish();
    assert.match(t.needsYou()[0], /The Engineer \(task 1\) asks you:/);
    assert.equal(engineers(t).length, 1);
  });

  test('though it got there just before the card is handed over to landing', async () => {
    const t = await ended('check card', [session(...GOOD_WORK['check card'])]);
    const before = onGithub(t);
    userMovesAtTheNextLook(t, 'Done');
    await finishAlone(t);
    assert.notEqual(inWorktree(t), before);
    assert.equal(onGithub(t), before);
    assert.equal(await t.column(), 'Done');
    assert.equal(t.m.finishedCards.get(t.task.id).wasOnGithub, true);
  });

  test('though Kaneo is down while the history is saved, for as long as it takes', async () => {
    const t = await engineerAtWork();
    await t.poll();
    const before = onGithub(t);
    commitInWorktree(t, 'feat: the last commit');
    await move(t, 'Done');
    const { upload, columnOf } = t.ctx.board;
    t.ctx.board.upload = async () => { throw KANEO_DOWN; };
    await assert.rejects(tickAlone(t), { status: 503 });
    t.ctx.board.columnOf = async () => { throw KANEO_DOWN; };
    for (let nap = 0; nap < 3; nap += 1) await t.build.backUp();
    assert.equal(onGithub(t), before);
    Object.assign(t.ctx.board, { upload, columnOf });
    await t.finish();
    assert.equal(onGithub(t), before);
    assertHeldIn(t, 'Done');
  });

  test('but the commits still go to GitHub when Kaneo is down and the card is not known to be there', async () => {
    const t = await engineerAtWork();
    commitInWorktree(t, 'feat: the last commit');
    t.ctx.board.columnOf = async () => { throw KANEO_DOWN; };
    await t.build.backUp();
    assert.equal(onGithub(t), inWorktree(t));
  });
});
