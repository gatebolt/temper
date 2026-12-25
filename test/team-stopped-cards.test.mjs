import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { goOnWith } from '../lib/team/stopped-cards.ts';
import { writePause } from '../lib/vm/pause.ts';
import { cardSpeaker } from '../lib/watch/card-speaker.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { claimed, count, rewriteOnGithub, sessionIds, WHY } from './helpers/build-checks.mjs';
import {
  bash, BRANCH, cleanReview, closeBuildRigs, CODE, commit, COST, FAILS, GOOD_WORK, HANG, openBuildRigs, report, rolesThatRan,
  teamScript, TEST, writeFile,
} from './helpers/build-rig.mjs';
import { commitFiles, git, write } from './helpers/card-repo.mjs';
import { codeOf, noteFileOf, RUN_TEST, session, sessionsBy, testOf } from './helpers/fix-sessions.mjs';
import { gate } from './helpers/role-rig.mjs';
import { stopWatchers, watch } from './helpers/team-watcher.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { waitFor } from './helpers/wait-for.mjs';
import { fake, setup, story } from './helpers/watch-setup.mjs';

before(openBuildRigs);
after(closeBuildRigs);
afterEach(stopWatchers);

const READY = 'ready';
const ANSWER = 'All of them, in the order of the table.';
const answer = (...answers) => ({ answers });

const exampleOf = (role) => ROLE_SPECS[role].examples[0].text;
const edit = (role, pattern, text) => [pattern.exec(exampleOf(role))[0], text];
const asksUser = (role) =>
  report(0, edit(role, /^to: .*/m, 'to: user'), edit(role, /(?<=\nsummary: .*\n)[^]*(?=\ndone\n$)/, 'question: Which columns?'));
const ENGINEER_ASKS = [session(asksUser('engineer')), session(...GOOD_WORK['engineer 1'])];

const held = (t) => t.m.stoppedCards.get(t.task.id);
const localFilesOf = (t, sessionId) => readdirSync(t.o.paths.cards).filter((name) => name.startsWith(sessionId));

async function stops(t, reason) {
  await t.finish();
  assert.equal(await t.column(), 'Blocked');
  assert.match(t.needsYou().at(-1), reason);
  assert.equal(t.build.isOver(), true);
}

async function goesOn(t, said) {
  t.m.stoppedCards.set(t.task.id, goOnWith(held(t), said));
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

const withInstall = (command) => ({ '.claude/temper.md': `- Install: ${command}\n- Gates: node --version\n` });

test('a card that asked the user goes on with the answers: same branch, story, pull request, costs, and one install', async () => {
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
  assert.equal(git(t.worktree, 'merge-base', 'HEAD', before), before);
  assert.equal(readFileSync(installs, 'utf8'), 'x\n');
  assert.equal(t.github.state().prs.length, 1);
  assert.equal(t.comments().filter((text) => text.includes('**STATUS**')).length, 1);
  assert.ok(t.comment('STATUS').includes(`Cost so far:** $${(8 * COST).toFixed(2)}`), t.comment('STATUS'));
  assert.equal(t.m.stoppedCards.size, 0);
  for (const id of sessionIds(t)) assert.deepEqual(localFilesOf(t, id), []);
});

test('a card whose install failed installs again, though GitHub has no branch of it yet', async () => {
  const fixed = join(tempDir('temper-installs-'), 'fixed');
  const t = await claimed({ files: withInstall(`test -e ${fixed}`), work: { 'architect card': [HANG] } });
  await stops(t, /The install failed/);
  assert.doesNotMatch(t.needsYou()[0], /only in temper's clone/);
  await goesOn(t, READY);
  await stops(t, /The install failed/);
  writeFileSync(fixed, '');
  await goesOn(t, READY);
  await t.untilRunning('architect card');
  assert.match(t.comment('STATUS'), /temper installed the packages/);
  assert.equal(sessionsBy(t, 'architect', 'card').length, 1);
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
});

for (const [asker, work] of [
  ['tech-lead', { 'tech-lead card': [session(asksUser('tech-lead')), session(...GOOD_WORK['tech-lead card'])], 'engineer 1': [HANG] }],
  ['engineer', { 'engineer 1': ENGINEER_ASKS, 'reviewer 1': [HANG] }],
]) {
  test(`commits that the user pushed meanwhile are taken, and are not held against the ${asker}`, async () => {
    const t = await claimed({ work });
    await stops(t, /asks you/);
    const theirs = userPushes(t, { 'lib/user.ts': 'export const theirs = 1;\n' });
    await goesOn(t, answer(ANSWER));
    const next = asker === 'engineer' ? 'reviewer 1' : 'engineer 1';
    await t.untilRunning(next);
    assert.equal(git(t.worktree, 'merge-base', 'HEAD', theirs), theirs);
    assert.deepEqual(rolesThatRan(t).slice(-2), [`${asker} ${asker === 'engineer' ? 1 : 'card'}`, next]);
    assert.equal(rolesThatRan(t).filter((worker) => worker.startsWith(asker)).length, 2);
  });
}

test('a role that died goes on in the same round, with its files saved and its earlier test run as proof', async () => {
  const [writeTest, runTest, writeCode, , , itsReport] = GOOD_WORK['engineer 1'];
  const t = await claimed({ work: {
    'engineer 1': [session(writeTest, runTest).slice(0, -1).concat(FAILS), session(writeCode, runTest, commit(CODE, TEST), itsReport)],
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

test('a question that was asked while the push was refused is put to the user next, and never asked twice', async () => {
  const t = await claimed({ work: { 'reviewer 1': [HANG] } });
  const { closed, open } = gate(t);
  t.script(teamScript('KAN-1', { work: { 'engineer 1': [[closed, ...ENGINEER_ASKS[0]], ENGINEER_ASKS[1]], 'reviewer 1': [HANG] } }));
  await t.untilRunning('engineer 1');
  const mine = git(t.host.remote, 'rev-parse', BRANCH);
  rewriteOnGithub(t);
  open();
  await waitFor(() => !t.build.isRunning(), 'the Engineer to end');
  git(t.worktree, 'commit', '-q', '--allow-empty', '-m', 'chore: something to push');
  await stops(t, /could not be pushed to GitHub/);
  assert.equal(held(t).wayOn, 'ready');
  git(t.host.remote, 'update-ref', `refs/heads/${BRANCH}`, mine);

  await goesOn(t, READY);
  await stops(t, /The Engineer \(task 1\) asks you:\n```text\nWhich columns\?/);
  assert.equal(rolesThatRan(t).length, 3);
  await goesOn(t, answer(ANSWER));
  await t.untilRunning('reviewer 1');
  assert.ok(noteFileOf(t, sessionsBy(t, 'engineer', 1)[1]).includes(ANSWER));
});

test('a card that reached its cost limit goes on with a new budget', async () => {
  const t = await claimed({ limits: { cardCostLimitUsd: 2 * COST } });
  await stops(t, /cost limit: cost \$0\.50 of \$0\.50/);
  await goesOn(t, READY);
  await stops(t, /cost limit: cost \$0\.50 of \$0\.50/);
  assert.deepEqual(rolesThatRan(t).slice(2), ['engineer 1', 'reviewer 1']);
});

test('a new card that could not be made is made when the card goes on', async () => {
  const PLAN = '.scratch/kan-1-export-csv/plan.md';
  const work = { 'architect card': [
    session(...GOOD_WORK['architect card']), session(report(4)),
  ], 'tech-lead card': session(writeFile(PLAN, `### Task 1: Write ${CODE}
- Model: Sonnet — an ordinary change
- Files: ${CODE}, ${TEST}
- Tests: ${TEST}
- Criteria: C1, C2`), commit(PLAN), report()),
  'engineer 1': [
    session(writeFile(TEST, testOf(1)), bash(RUN_TEST), writeFile(CODE, codeOf(1)), bash(RUN_TEST), commit(CODE, TEST), report()),
    session(report(5)), [HANG],
  ], 'reviewer 1': session(report(0)) };
  const t = await claimed({ work });
  const { board } = t.ctx;
  const { createCard } = board;
  board.createCard = async () => {
    throw new KaneoError({ status: 400, code: 'BAD_REQUEST', message: 'no such type' });
  };
  await stops(t, /could not make and link the new card/);
  board.createCard = createCard;
  await goesOn(t, READY);
  await t.pollUntil(() => sessionsBy(t, 'engineer', 1).length === 3, 'the Engineer to go on');
  assert.deepEqual((await t.usersBoard.listCards()).map(({ column }) => column), ['In Progress', 'Grilling']);
});

test('landing knows that temper holds a stopped card, and a card that a stopping watcher leaves is not held', async () => {
  const t = await claimed({ work: { 'engineer 1': ENGINEER_ASKS } });
  await stops(t, /asks you/);
  const isHeld = () => cardSpeaker(t.o, t.m, t.ctx).isHeld(t.task);
  assert.equal(isHeld(), true);
  await goesOn(t, READY);
  await t.build.stop(t.ctx, WHY);
  assert.equal(await t.column(), 'Blocked');
  assert.equal(held(t), undefined);
  assert.equal(isHeld(), false);
  for (const id of sessionIds(t)) assert.deepEqual(localFilesOf(t, id), []);
});

test('a card that is built anew lets go of what was held of it', async () => {
  const t = await claimed({ work: { 'architect card': [[bash('pwd'), FAILS], [HANG]] } });
  await stops(t, /The Architect .* stopped before it was done/);
  const [first] = sessionIds(t);
  assert.notDeepEqual(localFilesOf(t, first), []);
  await t.usersBoard.moveCard(t.task.id, 'Ready');
  git(t.clone, 'worktree', 'remove', '--force', t.worktree);
  git(t.clone, 'branch', '-D', BRANCH);
  assert.notEqual(await t.claim(), null);
  assert.equal(held(t), undefined);
  assert.deepEqual(localFilesOf(t, first), []);
});

describe('the watcher, while a card is held,', () => {
  async function withHeldCard({ commits = [] } = {}) {
    const t = await setup({ cards: [story(), story({ key: 'b' })] });
    const work = { 'architect card': [bash('pwd'), ...commits, FAILS] };
    write(t.base, { 'script.json': JSON.stringify({
      ...teamScript('KAN-1', { work }), ...teamScript('KAN-2', { work: { 'architect card': [HANG] } }),
    }) });
    const { stoppedCards } = memoOf(t.opts);
    const isHeld = () => stoppedCards.has(t.tasks.s.id);
    const filesOnVm = () => {
      const [first] = t.calls().map(({ argv }) => argv[argv.indexOf('--session-id') + 1]);
      return readdirSync(join(t.state, 'cards')).filter((name) => name.startsWith(first));
    };
    await waitFor(async () => (await runCycle(t.opts), isHeld()), 'the card to be held');
    assert.notDeepEqual(filesOnVm(), []);
    return { t, isHeld, filesOnVm };
  }

  test('builds the next card', async () => {
    const { t, isHeld } = await withHeldCard();
    await waitFor(async () => (await runCycle(t.opts), t.calls().length === 2), 'the next card');
    assert.deepEqual([t.columnNow('s'), t.columnNow('b'), isHeld()], ['Blocked', 'In Progress', true]);
  });

  test('acknowledges a pause, and stops without a word on the held card', async () => {
    const { t } = await withHeldCard();
    const comments = t.comments('s');
    const pause = writePause(t.home, 'update');
    await waitFor(async () => (await runCycle(t.opts)) === 'idle', 'the watcher to be idle');
    assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
    await watch(t).stop();
    assert.deepEqual(t.comments('s'), comments);
    assert.equal(t.columnNow('s'), 'Blocked');
  });

  for (const [what, end] of [
    ['is deleted', (t) => { fake.state.tasks.splice(fake.state.tasks.findIndex(({ id }) => id === t.tasks.s.id), 1); }],
    ['is moved to Done with no pull request', (t) => t.move('s', 'Done')],
  ]) {
    test(`lets go of it when it ${what}`, async () => {
      const { t, isHeld, filesOnVm } = await withHeldCard();
      writePause(t.home, 'user');
      await runCycle(t.opts);
      assert.equal(isHeld(), true);
      await end(t);
      await runCycle(t.opts);
      assert.equal(isHeld(), false);
      assert.deepEqual(filesOnVm(), []);
    });
  }

  test('keeps it in Done for as long as its pull request is open, and lets go when that is merged', async () => {
    const { t, isHeld, filesOnVm } = await withHeldCard({ commits: [writeFile('.scratch/x.md', 'x'), commit('.scratch/x.md')] });
    writePause(t.home, 'user');
    assert.equal(t.ghState().prs.length, 1);
    await t.move('s', 'Done');
    await runCycle(t.opts);
    assert.equal(isHeld(), true);
    t.setGh({ prs: t.ghState().prs.map((pr) => ({ ...pr, state: 'MERGED' })) });
    await runCycle(t.opts);
    assert.equal(isHeld(), false);
    assert.deepEqual(filesOnVm(), []);
    assert.equal(existsSync(join(t.clone(), '.claude', 'worktrees', 'kan-1-export-csv')), false);
  });
});
