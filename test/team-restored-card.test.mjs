import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { nextStep } from '../lib/team/core/decisions/next-step.ts';
import { readProgress } from '../lib/team/core/ticket/read-progress.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { restoreCard } from '../lib/team/restored-card.ts';
import { progressOnCard } from '../lib/team/ticket-writer.ts';
import { claimed, sessionIds } from './helpers/build-checks.mjs';
import {
  BRANCH, buildRig, closeBuildRigs, CODE, FAILS, GOOD_WORK, HANG, openBuildRigs, rolesThatRan,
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
    const { stopped, wasAt, notSaved } = await restored(t);
    const { files: _files, worktree: again, checked: lines, isInstalled: isDone, ...same } = stopped;
    const withoutReason = ({ progress, ...rest }) => ({
      ...rest,
      progress: JSON.parse(JSON.stringify(progress, (key, value) => (key === 'reason' ? '' : value))),
    });
    assert.deepEqual(withoutReason(same), withoutReason(held));
    assert.deepEqual([checked, isInstalled, isDone, wasAt.kind, notSaved], [[], true, false, 'stopped', null]);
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
    const { stopped, wasAt, notSaved } = await restored(t);
    assert.deepEqual([wasAt.worker, notSaved], [{ role: 'engineer', task: 1, round: 1 }, null]);
    assert.equal(git(t.worktree, 'show', `HEAD:${CODE}`), 'half');
    assert.equal(stopped.tipAtStop.commit, head(t));
    assert.equal(stopped.progress.events.at(-1).soFar.sessions.length, 1);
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
    writeFileSync(join(git(t.worktree, 'rev-parse', '--absolute-git-dir'), 'index.lock'), '');
    const { notSaved } = await restored(t);
    assert.match(notSaved, /^temper could not save what the Engineer \(task 1\) left unfinished: .*index\.lock/s);
  });
});

test('a new card that the Architect asked for is made once, after the install', async () => {
  const installs = join(tempDir('temper-installs-'), 'log');
  const t = await stoppedCard(
    { 'tech-lead card': [FAILS] },
    { files: { '.claude/temper.md': `- Install: echo x >> ${installs}\n- Gates: node --version\n` } },
  );
  const { stopped } = await restored(t);
  assert.equal(stopped.installCommand, `echo x >> ${installs}`);
  await goesOnFrom(t, { ...stopped, newCard: { title: 'Tidy the readme', work: 'it is out of date' } });
  await t.pollUntil(() => rolesThatRan(t).length === 3, 'the Tech lead to go on');
  assert.equal(readFileSync(installs, 'utf8'), 'x\nx\n');
  const made = t.fake.state.tasks.filter(({ title }) => title === 'Tidy the readme');
  assert.equal(made.length, 1);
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

test('a card with no branch of the team is not restored, and nothing is written on it', async () => {
  const t = await buildRig();
  assert.equal(await restore(t), null);
  t.pushFiles({ 'old.txt': 'old\n' }, 'feat/KAN-1-older-name');
  assert.equal(await restore(t), null);
  assert.deepEqual(t.comments(), []);
});
