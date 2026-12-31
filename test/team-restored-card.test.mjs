import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { prStore } from '../lib/prs.ts';
import { nextStep } from '../lib/team/core/decisions/next-step.ts';
import { readProgress } from '../lib/team/core/ticket/read-progress.ts';
import { finishedAgain } from '../lib/team/finished-again.ts';
import { whyNothingIsLeft } from '../lib/team/lost-work.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { restoreCard } from '../lib/team/restored-card.ts';
import { progressOnCard } from '../lib/team/ticket-writer.ts';
import { cardSpeaker } from '../lib/watch/card-speaker.ts';
import { reapLeftovers } from '../lib/watch/leftovers.ts';
import { prComments } from '../lib/watch/pr-comments.ts';
import { claimed, sessionIds } from './helpers/build-checks.mjs';
import {
  BRANCH, buildRig, closeBuildRigs, CODE, commit, FAILS, GOOD_WORK, HANG, openBuildRigs, REPO_FILES, report, rolesThatRan,
  teamScript, writeFile,
} from './helpers/build-rig.mjs';
import { commitFiles, git } from './helpers/card-repo.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { tempDir } from './helpers/temp-dir.ts';

before(openBuildRigs);
after(closeBuildRigs);

const SCRATCH = '.scratch/kan-1-export-csv';
const kindsOf = ({ progress }) => progress.events.map(({ kind }) => kind);
const head = (t) => git(t.worktree, 'rev-parse', 'HEAD');
const botId = (t) => t.o.keys.botUser().id;

async function restore(t) {
  t.m.stoppedCards.clear();
  t.ctx.host.fetch();
  t.ctx.cards = await t.ctx.board.listCards();
  return restoreCard(t.o, t.ctx, t.ctx.cards.find(({ id }) => id === t.task.id));
}

async function restored(t) {
  const { stopped, ...others } = await restore(t);
  assert.notEqual(stopped, undefined, JSON.stringify(others));
  return { stopped, ...others };
}

async function stoppedCard(work, options = {}) {
  const t = await claimed({ work, ...options });
  await t.finish();
  assert.equal(await t.column(), 'Blocked');
  return t;
}

// Its session is still there, as when the watcher alone is killed.
async function killedWhile(worker, work = {}, options = {}) {
  const t = await claimed({ work: { [worker]: [HANG], ...work }, ...options });
  await t.untilRunning(worker);
  return t;
}

async function goesOnFrom(t, stopped) {
  t.m.stoppedCards.set(t.task.id, stopped);
  await t.usersBoard.moveCard(t.task.id, 'In Progress');
  assert.notEqual(await t.claim(), null);
}

const ENGINEER_DIES = { 'engineer 1': [FAILS] };
const editOnCard = (t, title, edit) => {
  const comment = t.fake.state.comments.find(({ content }) => content.includes(`**${title}**`));
  comment.content = edit(comment.content);
};

describe('a stopped card is restored', { concurrency: 4 }, () => {
  test('as it was held, but with its install to do again', async () => {
    const t = await stoppedCard(ENGINEER_DIES);
    const { files, worktree, checked, isInstalled, ...held } = t.m.stoppedCards.get(t.task.id);
    const { stopped, wasAt, whyFilesNotCommitted } = await restored(t);
    const { files: _files, worktree: again, checked: lines, isInstalled: isDone, ...same } = stopped;
    const withoutReason = ({ progress, ...rest }) => ({
      ...rest,
      progress: JSON.parse(JSON.stringify(progress, (key, value) => (key === 'reason' ? '' : value))),
    });
    assert.deepEqual(withoutReason(same), withoutReason(held));
    assert.deepEqual([checked, isInstalled, isDone, wasAt.kind, whyFilesNotCommitted], [[], true, false, 'stopped', null]);
    assert.equal(again.path, worktree.path);
    assert.deepEqual(lines, [
      'The Architect (the whole card, round 1): its report and its commits are in the branch',
      'The Tech lead (the whole card, round 1): its report and its commits are in the branch',
    ]);
  });

  test('with what others committed since then still counted as theirs', async () => {
    const t = await stoppedCard(ENGINEER_DIES);
    const atStop = head(t);
    commitFiles(t.worktree, { 'lib/theirs.ts': 'export {};\n' });
    assert.equal((await restored(t)).stopped.tipAtStop.commit, atStop);
  });

  test('from the reports alone, when the PROGRESS on it is that of another card', async () => {
    const t = await stoppedCard(ENGINEER_DIES);
    editOnCard(t, 'PROGRESS', (text) => text.replace('card: KAN-1', 'card: KAN-2'));
    rmSync(t.storyFile);
    const { stopped, wasAt } = await restored(t);
    assert.deepEqual([kindsOf(stopped).at(-1), wasAt.kind], ['place-unclear', 'temper']);
    assert.match(stopped.progress.events.at(-1).what, /^PROGRESS was not there/);
  });

  test('without a branch on GitHub', async () => {
    const t = await killedWhile('architect card');
    assert.deepEqual(t.branches(), ['main']);
    const { stopped } = await restored(t);
    assert.deepEqual([stopped.names.branch, nextStep(stopped.progress).role], [BRANCH, 'architect']);
  });

  test('from the clone, when GitHub has commits that it lacks and it has commits that GitHub lacks', async () => {
    const t = await stoppedCard(ENGINEER_DIES);
    commitFiles(t.worktree, { 'lib/mine.ts': 'export {};\n' });
    t.pushFiles({ 'other.txt': 'x' }, 'other');
    git(t.host.remote, 'update-ref', `refs/heads/${BRANCH}`, 'refs/heads/other');
    const mine = head(t);
    const { stopped } = await restored(t);
    assert.deepEqual([head(t), nextStep(stopped.progress).role], [mine, 'engineer']);
  });

  test("with the user's own half-solved merge left alone", async () => {
    const t = await stoppedCard(ENGINEER_DIES);
    commitFiles(t.worktree, { 'README.md': 'ours\n' });
    t.pushFiles({ 'README.md': 'theirs\n' });
    t.ctx.host.fetch();
    t.ctx.host.fetchInto(t.clone);
    assert.throws(() => git(t.worktree, 'merge', 'origin/main'));
    const before = git(t.worktree, 'status', '--porcelain');
    await restored(t);
    assert.equal(git(t.worktree, 'status', '--porcelain'), before);
    assert.ok(existsSync(join(git(t.worktree, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD')));
  });

  test('with its design and plan on disk again, and nothing committed, after they were taken out of the branch', async () => {
    const t = await stoppedCard({ 'check card': [FAILS] });
    const before = head(t);
    git(t.clone, 'worktree', 'remove', '--force', t.worktree);
    await restored(t);
    for (const file of ['design.md', 'plan.md']) {
      assert.match(readFileSync(join(t.worktree, SCRATCH, file), 'utf8'), /lib\/export\/csv\.ts/);
    }
    assert.equal(head(t), before);
  });
});

describe('a card whose role was killed is restored', { concurrency: 4 }, () => {
  test('with the unfinished files of its Engineer committed', async () => {
    const t = await killedWhile('engineer 1');
    t.writeInWorktree({ [CODE]: 'half' });
    const { stopped, wasAt, whyFilesNotCommitted } = await restored(t);
    assert.deepEqual([wasAt.worker, whyFilesNotCommitted], [{ role: 'engineer', task: 1, round: 1 }, null]);
    assert.equal(git(t.worktree, 'show', `HEAD:${CODE}`), 'half');
    assert.equal(stopped.tipAtStop.commit, head(t));
    assert.equal(stopped.progress.events.at(-1).soFar.sessions.length, 1);
  });

  test('without the file that its Engineer left half written, which keeps nothing else from being committed', async () => {
    const t = await killedWhile('engineer 1');
    const halfWritten = `${CODE}.tmp.39930.3c31d88ea228`;
    t.writeInWorktree({ [CODE]: 'half', [halfWritten]: '<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> main\n' });
    const { whyFilesNotCommitted } = await restored(t);
    assert.equal(whyFilesNotCommitted, null);
    assert.equal(git(t.worktree, 'show', `HEAD:${CODE}`), 'half');
    assert.equal(git(t.worktree, 'status', '--porcelain'), '');
  });

  test('with the code file that its Reviewer changed still not committed', async () => {
    const t = await killedWhile('reviewer 1');
    t.writeInWorktree({ [CODE]: 'changed by the Reviewer' });
    const before = head(t);
    const { stopped } = await restored(t);
    assert.deepEqual([head(t), nextStep(stopped.progress).role], [before, 'reviewer']);
    assert.match(git(t.worktree, 'status', '--porcelain'), /lib\/export\/csv\.ts/);
  });

  test('and tells what could not be saved', async () => {
    const t = await killedWhile('engineer 1');
    t.writeInWorktree({ [CODE]: 'half' });
    // temper removes a lock that is a file.
    mkdirSync(join(git(t.worktree, 'rev-parse', '--absolute-git-dir'), 'index.lock', 'a-folder'), { recursive: true });
    const { whyFilesNotCommitted } = await restored(t);
    assert.match(whyFilesNotCommitted, /^temper could not save what the Engineer \(task 1\) left unfinished: .*index\.lock/s);
  });

  test('and its STATUS says that temper has stopped, also on a computer without its story and its log', async () => {
    const t = await killedWhile('engineer 1');
    rmSync(t.storyFile);
    rmSync(join(t.o.env.HOME, '.claude'), { recursive: true });
    t.pushFiles({ '.claude/temper.md': '- Gates: none\n' });
    assert.match((await restore(t)).cannot.happened, /^The repo is not ready for temper:/);
    assert.match(t.comment('STATUS'), /temper has stopped/);
    assert.doesNotMatch(t.comment('STATUS'), /temper is getting the card ready/);
  });
});

describe('a card that is restored twice', { concurrency: 4 }, () => {
  const GOOD_CHECK = teamScript('KAN-1')['KAN-1 check card'];
  const TEAM = ['architect card', 'tech-lead card', 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'check card'];
  const TEMPER_MD = '.claude/temper.md';
  const hasPassedCheck = (t) => /^- check, .*: passed/m.test(t.comment('PROGRESS'));

  async function userPushes(t) {
    await t.build.backUp();
    const theirs = join(t.base, 'the-users-clone');
    git(t.base, 'clone', '-q', '-b', BRANCH, t.host.remote, theirs);
    commitFiles(theirs, { 'lib/theirs.ts': 'export {};\n' }, 'fix: the user helps');
    git(theirs, 'push', '-q');
  }

  for (const [what, checks, isThere, wasAt, checksAgain] of [
    ['while the Check was at work', [[HANG], GOOD_CHECK, [HANG]], (t) => rolesThatRan(t).length === 7, 'role',
      ['check card', 'qa card', 'check card']],
    ['between the Check and landing', [GOOD_CHECK, [HANG]], hasPassedCheck, 'temper', ['qa card', 'check card']],
  ]) {
    test(`has what the user pushed after temper ended ${what} tested and checked`, async () => {
      const t = await claimed({ work: { 'check card': checks } });
      await t.pollUntil(() => isThere(t), 'the Check');
      const teams = head(t);
      await userPushes(t);
      await reapLeftovers(t.o);
      const [first, second] = [await restored(t), await restored(t)];
      assert.deepEqual([first, second].map(({ stopped }) => stopped.tipAtStop.commit), [teams, teams]);
      assert.deepEqual([first.wasAt.kind, second.wasAt.kind], [wasAt, 'stopped']);
      assert.deepEqual(second.stopped.progress, first.stopped.progress);
      await goesOnFrom(t, second.stopped);
      await t.pollUntil(() => rolesThatRan(t).length === TEAM.length + checksAgain.length, 'QA and the Check');
      assert.match(t.comment('PROGRESS'), /^- others: committed /m);
      assert.deepEqual(rolesThatRan(t), [...TEAM, ...checksAgain]);
    });
  }

  test('without a clone the first time still tells what the user pushed from the work of the team', async () => {
    const t = await killedWhile('reviewer 1');
    await userPushes(t);
    git(t.clone, 'worktree', 'remove', '--force', t.worktree);
    git(t.clone, 'branch', '-D', BRANCH);
    const [first, second] = [await restored(t), await restored(t)];
    assert.notEqual(first.stopped.tipAtStop.commit, head(t));
    assert.equal(second.stopped.tipAtStop.commit, first.stopped.tipAtStop.commit);
  });

  const breaks = {
    settings: (t) => {
      t.pushFiles({ [TEMPER_MD]: '- Gates: none\n' });
      return () => t.pushFiles({ [TEMPER_MD]: REPO_FILES[TEMPER_MD] });
    },
    criteria: (t) => {
      const task = t.fake.state.tasks.find(({ id }) => id === t.task.id);
      const { description } = task;
      task.description = description.replace('C1:', 'first:');
      return () => { task.description = description; };
    },
  };
  for (const [what, breakIt] of Object.entries(breaks)) {
    test(`as its ${what} were refused leaves the files that the user made since then`, async () => {
      const t = await killedWhile('engineer 1');
      t.writeInWorktree({ [CODE]: 'half' });
      const putRight = breakIt(t);
      assert.notEqual((await restore(t)).cannot, undefined);
      assert.equal(git(t.worktree, 'show', `HEAD:${CODE}`), 'half');
      const saved = head(t);
      t.writeInWorktree({ 'lib/of-the-user.ts': 'half' });
      putRight();
      await restored(t);
      assert.equal(head(t), saved);
      assert.match(git(t.worktree, 'status', '--porcelain'), /^\?\? lib\/of-the-user\.ts$/m);
    });
  }

  test('as its settings were refused leaves the merge that the user has half solved since then', async () => {
    const t = await killedWhile('engineer 1');
    const putRight = breaks.settings(t);
    assert.notEqual((await restore(t)).cannot, undefined);
    commitFiles(t.worktree, { 'README.md': 'ours\n' });
    t.pushFiles({ 'README.md': 'theirs\n' });
    putRight();
    t.ctx.host.fetch();
    t.ctx.host.fetchInto(t.clone);
    assert.throws(() => git(t.worktree, 'merge', 'origin/main'));
    await restored(t);
    assert.ok(existsSync(join(git(t.worktree, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD')));
  });

  test('as Kaneo refused for good that it has stopped leaves what the user made since then', async () => {
    const t = await killedWhile('engineer 1');
    t.writeInWorktree({ [CODE]: 'half' });
    const { board } = t.ctx;
    const { editComment } = board;
    board.editComment = async (id, text) => {
      if (text.includes('now: stopped at')) throw new KaneoError({ status: 400, message: 'too odd' });
      return editComment(id, text);
    };
    const first = await restored(t);
    t.writeInWorktree({ 'lib/of-the-user.ts': 'half' });
    commitFiles(t.worktree, { 'README.md': 'of the user\n' });
    const theirs = head(t);
    const { stopped } = await restored(t);
    assert.match(t.comment('PROGRESS'), /^now: (?!stopped)/m);
    assert.deepEqual([head(t), stopped.tipAtStop], [theirs, first.stopped.tipAtStop]);
    assert.match(git(t.worktree, 'status', '--porcelain'), /^\?\? lib\/of-the-user\.ts$/m);
  });

  for (const hasStory of [true, false]) {
    const story = hasStory ? '' : ', without its story file';
    test(`as Kaneo did not take that it has stopped comes out the same${story}`, async () => {
      const t = await killedWhile('reviewer 1');
      await userPushes(t);
      if (!hasStory) rmSync(t.storyFile);
      const teams = head(t);
      let hasFailed = false;
      const { board } = t.ctx;
      for (const write of ['comment', 'editComment']) {
        const real = board[write];
        board[write] = async (id, text) => {
          if (hasFailed || !text.includes('now: stopped at')) return real(id, text);
          hasFailed = true;
          throw new KaneoError({ status: 503, message: 'Kaneo is down' });
        };
      }
      await assert.rejects(restore(t), { status: 503 });
      assert.equal(head(t), teams, 'nothing was taken from GitHub yet');
      const { stopped, wasAt } = await restored(t);
      assert.deepEqual([hasFailed, stopped.tipAtStop.commit, wasAt.kind], [true, teams, 'role']);
      assert.notEqual(head(t), teams);
    });
  }
});

test('a new card that temper had not made yet is found, and made once, after the install', async () => {
  const installs = join(tempDir('temper-installs-'), 'log');
  const movesWork = session(report(4));
  const t = await claimed({
    files: { '.claude/temper.md': `- Install: echo x >> ${installs}\n- Gates: node --version\n` },
    work: {
      'architect card': [session(...GOOD_WORK['architect card']), movesWork],
      'engineer 1': [session(...GOOD_WORK['engineer 1']), session(report(5)), [HANG]],
      'reviewer 1': [session(report())],
    },
  });
  const { board } = t.ctx;
  const { createCard } = board;
  let wasTried = false;
  board.createCard = async () => {
    wasTried = true;
    throw new KaneoError({ status: 503, message: 'Kaneo is down' });
  };
  await t.pollUntil(() => wasTried, 'temper to try to make the card', { retryOutages: true });
  const [first, second] = [await restored(t), await restored(t)];
  const { title } = first.stopped.newCard;
  assert.deepEqual(second.stopped.newCard, first.stopped.newCard);
  const installsWhenMade = [];
  board.createCard = (card) => {
    installsWhenMade.push(readFileSync(installs, 'utf8'));
    return createCard(card);
  };
  const before = rolesThatRan(t).length;
  await goesOnFrom(t, second.stopped);
  await t.pollUntil(() => rolesThatRan(t).length === before + 1, 'the Engineer to go on');
  assert.deepEqual(installsWhenMade, ['x\nx\n']);
  assert.equal(t.fake.state.tasks.filter((task) => task.title === title).length, 1);
});

test('a plan that an unproven round of the Tech lead changed is put back to the proven text', async () => {
  const t = await stoppedCard(ENGINEER_DIES);
  const plan = `${SCRATCH}/plan.md`;
  const proven = readFileSync(join(t.worktree, plan), 'utf8');
  const from = head(t);
  const to = commitFiles(t.worktree, { [plan]: proven.replace('an ordinary change', 'a change of the plan') });
  const round = `- tech-lead, the whole card, round 2: answered, ${from.slice(0, 12)}..${to.slice(0, 12)}, session ${randomUUID()}`;
  editOnCard(t, 'PROGRESS', (text) => text.replace('- temper: stopped a round', `${round}\n- temper: stopped a round`));
  rmSync(t.storyFile);
  const { stopped } = await restored(t);
  assert.match(stopped.progress.events.at(-1).what, /^The Tech lead \(the whole card, round 2\)/);
  assert.equal(readFileSync(join(t.worktree, plan), 'utf8'), proven);
  assert.equal(git(t.worktree, 'show', `HEAD:${plan}`), proven.trim());
});

const OLD_PLAN = /the plan was written before plans had a "- Proof:" line, and temper can't go on with it: task 1 has none\./;

// As when the Tech lead was accepted with it before the update of temper.
function planWasWrittenBefore(t) {
  const plan = `${SCRATCH}/plan.md`;
  const [file] = t.fake.state.comments.filter(({ content }) => content.includes('**PROGRESS**'));
  const [, end] = /^- tech-lead, the whole card, round 1: .*\.\.([0-9a-f]+)/m.exec(file.content);
  const text = git(t.worktree, 'show', `${end}:${plan}`).replace(/^- Proof: .*\n/m, '');
  const old = commitFiles(t.worktree, { [plan]: `${text}\n` });
  editOnCard(t, 'PROGRESS', (progress) => progress.replace(`..${end}`, `..${old.slice(0, end.length)}`));
  rmSync(t.storyFile);
}

describe('a plan from before plans had a proof line', { concurrency: 3 }, () => {
  for (const [what, worker] of [
    ['before any code is on the branch', 'engineer 1'],
    ['with code on the branch', 'reviewer 1'],
  ]) {
    test(`stops the card after a restart, ${what}, and no role starts`, async () => {
      const t = await killedWhile(worker);
      planWasWrittenBefore(t);
      const [before, { build }] = [rolesThatRan(t), t];
      await t.claim();
      t.build = build; // its session is still there to be closed
      assert.equal(await t.column(), 'Blocked');
      assert.match(t.needsYou().at(-1), OLD_PLAN);
      assert.deepEqual([rolesThatRan(t), t.m.stoppedCards.size], [before, 0]);
    });
  }

  test('stops a finished card that gets a comment, and no role starts', async () => {
    const t = await claimed();
    await t.finish();
    planWasWrittenBefore(t);
    t.m.finishedCards.clear();
    const [pullRequest] = t.github.state().prs;
    const comment = { id: 1, body: 'Rename it', created_at: '2026-01-01T00:00:00Z', user: { login: 'ana', type: 'User' } };
    t.github.setState({
      permissions: { ana: 'write' }, prs: [{ ...pullRequest, draft: false, comments: [comment], updatedAt: 'with the comment' }],
    });
    const before = rolesThatRan(t);
    const card = await t.ctx.board.getCard(t.task.id);
    const { takeNewComments } = prComments(t.o, t.m, t.ctx, cardSpeaker(t.o, t.m, t.ctx));
    assert.equal(await takeNewComments(card, prStore(t.o.paths.prs).get(card.id)), 'blocked');
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou().at(-1), OLD_PLAN);
    assert.deepEqual([rolesThatRan(t), t.m.finishedCards.size], [before, 0]);
  });

  test('that the Tech lead committed and temper never accepted leaves the Tech lead to go on', async () => {
    const t = await killedWhile('tech-lead card');
    commitFiles(t.worktree, { [`${SCRATCH}/plan.md`]: `### Task 1: Write it\n- Files: ${CODE}\n` });
    const { stopped } = await restored(t);
    assert.equal(nextStep(stopped.progress).role, 'tech-lead');
  });
});

test('a card with steps that ended does not get main before its install', async () => {
  const t = await stoppedCard({ 'engineer 1': [[FAILS], [HANG]] });
  const onMain = t.pushFiles({ 'lib/new-on-main.ts': 'export {};\n' });
  const { stopped } = await restored(t);
  await goesOnFrom(t, stopped);
  await t.pollUntil(() => rolesThatRan(t).length === 4, 'the Engineer to go on');
  assert.equal(git(t.worktree, 'rev-list', 'HEAD').includes(onMain), false);
});

test('settings and criteria that temper cannot read stop the card, and say why', async () => {
  const t = await stoppedCard(ENGINEER_DIES);
  const task = t.fake.state.tasks.find(({ id }) => id === t.task.id);
  const { description } = task;
  task.description = description.replace('C1:', 'first:');
  assert.match((await restore(t)).cannot.happened, /^temper cannot read what to build:/);
  task.description = description;
  t.pushFiles({ '.claude/temper.md': '- Gates: none\n' });
  const { cannot } = await restore(t);
  assert.match(cannot.happened, /^The repo is not ready for temper:\n```text\n.*no "- Install:" line/);
  assert.equal(cannot.wayOn, 'ready');
});

test('a question that was asked on another computer still reads back once the card has gone on here', async () => {
  const t = await stoppedCard({
    'engineer 1': [session(asksUser('engineer')), session(...GOOD_WORK['engineer 1'])], 'reviewer 1': [HANG],
  });
  const [, , asker] = sessionIds(t);
  rmSync(roleSessionFiles(t.o, asker).snapshots, { force: true });
  const { stopped } = await restored(t);
  assert.equal(stopped.wayOn, 'answer');
  await t.say('Answer: Name and price.');
  await goesOnFrom(t, stopped);
  await t.untilRunning('reviewer 1');
  const place = readProgress(progressOnCard(await t.ctx.board.comments(t.task), botId(t)));
  assert.equal(place.refused, undefined);
  const asked = place.events.find(({ kind }) => kind === 'asked');
  assert.deepEqual(asked.soFar.sessions, [asker]);
});

describe('a card with a branch that is not used yet, and no PROGRESS,', { concurrency: 4 }, () => {
  // As when temper ended right after it made the branch.
  const withUnusedBranch = async (...labels) => {
    const t = await buildRig({ card: { labels, column: 'In Progress' } });
    git(t.clone, 'branch', BRANCH, 'origin/main');
    return t;
  };

  test('goes on as the Chore that it is', async () => {
    const { stopped } = await restored(await withUnusedBranch('type:chore'));
    assert.deepEqual(kindsOf(stopped), ['built-as', 'stopped']);
    assert.deepEqual(nextStep(stopped.progress).builtAs, { type: 'chore', docsOnly: false });
  });

  test('goes on as the Story that it is', async () => {
    const { stopped } = await restored(await withUnusedBranch('type:story'));
    assert.deepEqual(kindsOf(stopped), ['stopped']);
  });

  for (const [what, labels, reason] of [
    ['a Spike', ['type:spike'], /^This card is a Spike: .* That comes with TEMPER-154, research cards/],
    ['a Story with docs-only', ['type:story', 'docs-only'], /^This card has two labels that don't go together\. type:story means/],
    ['a card without a type', [], /^This card has no type label\.$/],
  ]) {
    test(`is not taken for a Story when it is ${what}, and nothing is written on it`, async () => {
      const t = await withUnusedBranch(...labels);
      const { cannot } = await restore(t);
      assert.match(cannot?.happened ?? 'it was restored', reason);
      assert.deepEqual(t.comments(), []);
    });
  }
});

test('a started Story that got docs-only since goes on as a Story from its reports, without PROGRESS', async () => {
  const t = await stoppedCard(ENGINEER_DIES);
  editOnCard(t, 'PROGRESS', (text) => text.replace('card: KAN-1', 'card: KAN-2'));
  rmSync(t.storyFile);
  await t.usersBoard.label(t.task.id, 'docs-only');
  const { stopped } = await restored(t);
  assert.deepEqual(nextStep(stopped.progress).builtAs, { type: 'story', docsOnly: false });
});

test('a finished docs-only card in a repo without a QA file is held again', async () => {
  const writes = session(writeFile('README.md', '# a repo\n\nInstall it.'), commit('README.md'), report(3));
  const t = await claimed({
    card: { labels: ['type:chore', 'docs-only'] }, files: { '.claude/skills/qa/SKILL.md': undefined },
    work: { 'tech-writer card': writes },
  });
  await t.finish();
  t.ctx.host.fetch();
  const [card] = await t.ctx.board.listCards();
  const { finished, cannot } = await finishedAgain(t.o, t.ctx, card);
  assert.equal(cannot, undefined);
  assert.deepEqual(kindsOf(finished).slice(0, 1), ['built-as']);
});

test('a card with no branch of the team is not restored, and nothing is written on it', async () => {
  const t = await buildRig();
  assert.equal(await restore(t), null);
  t.pushFiles({ 'old.txt': 'old\n' }, 'feat/KAN-1-older-name');
  assert.equal(await restore(t), null);
  assert.deepEqual(t.comments(), []);
});

describe('why nothing is left of a card that the team has worked on', { concurrency: 4 }, () => {
  const whyNothing = async (t, ctx = t.ctx) => {
    const [card] = await t.ctx.board.listCards();
    return whyNothingIsLeft(t.o, ctx, card, await t.ctx.board.comments(card));
  };

  test('a repo that cannot be read is not called a branch that is gone', async () => {
    const t = await stoppedCard(ENGINEER_DIES);
    const { happened } = await whyNothing(t, { ...t.ctx, clone: join(t.base, 'not-there') });
    assert.match(happened, /^temper could not go on with the card:\n/);
    assert.doesNotMatch(happened, /is gone/);
  });

  test('a branch without any work of the team is not called gone', async () => {
    const t = await stoppedCard(ENGINEER_DIES);
    const { happened, choices } = await whyNothing(t);
    assert.equal(happened, 'temper has no work of the team to go on from.');
    assert.equal(choices[0].want, 'Finish it yourself');
    assert.match(choices[0].steps[0], new RegExp(`^Take the branch ${BRANCH} in your own clone`));
  });

  test('nothing is said when its pull request has ended', async () => {
    const t = await stoppedCard(ENGINEER_DIES);
    rmSync(t.o.paths.prs);
    t.github.setState({ prs: t.github.state().prs.map((pr) => ({ ...pr, state: 'MERGED' })) });
    assert.equal(await whyNothing(t), null);
  });

  test('nothing is said on a card that temper never wrote PROGRESS on', async () => {
    const t = await buildRig();
    assert.equal(await whyNothing(t), null);
  });
});
