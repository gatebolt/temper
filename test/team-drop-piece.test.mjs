import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createBoard } from '../lib/board.ts';
import { createClient } from '../lib/kaneo.ts';
import { statePaths } from '../lib/paths.ts';
import { advance } from '../lib/team/build-phases.ts';
import { cardTicket, savedStory } from '../lib/team/card-ticket.ts';
import { cardNames, makeWorktree } from '../lib/team/card-worktree.ts';
import { planPath } from '../lib/team/core/card-files.ts';
import { FIRST_SESSION } from '../lib/team/core/decisions/role-step.ts';
import { stopped, withDetails } from '../lib/team/core/decisions/stops.ts';
import { newStory } from '../lib/team/core/ticket/story.ts';
import { whatFailed } from '../lib/team/phase-in-words.ts';
import { reasonOf } from '../lib/team/session-result.ts';
import { cardRepo, commitFiles, git } from './helpers/card-repo.mjs';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { accepted } from './helpers/follow-card.ts';
import { sealProcessEnv } from './helpers/hermetic.mjs';
import { IMPORT_PLANNED, IN_THREE, moved, upTo } from './helpers/moved-pieces.ts';
import { answers, roleAfter } from './helpers/split-card.ts';
import { tempDir } from './helpers/temp-dir.ts';

const TOKEN = 'tok-owner';
const CARD = { ticket: 'KAN-1', title: 'Export and import' };
const NAMES = cardNames(CARD);
const PLAN = planPath(NAMES.slug);
const FILES = { 'lib/a.ts': 'one\n', 'lib/b.ts': 'one\n', 'lib/old.ts': 'old\n', 'lib/gone.ts': 'gone\n' };
const AT_TASK_2 = upTo('engineer 2 r1', IN_THREE, IMPORT_PLANNED);
const AT_PLAN_OF_IMPORT = upTo('tech-lead card r2', IN_THREE);
const BETWEEN = { kind: 'between', lastAtWork: 'the Engineer (task 2)' };
const TAKEN_OUT = 'chore(KAN-1): take the unfinished work of KAN-3 out';

const open = [];

beforeEach(sealProcessEnv);
afterEach(() => Promise.all(open.splice(0).map((fake) => fake.close())));

// A card on a real branch, up to where a piece is planned or built, with its plan in the branch.
async function rig({ progress = AT_TASK_2, files = FILES } = {}) {
  const fake = await startFakeKaneo({ token: TOKEN, keyRequestsPerMinute: Infinity });
  open.push(fake);
  const project = fake.state.addProject({ slug: 'kan' });
  const client = createClient({ url: fake.url, token: TOKEN, perMinute: Infinity });
  const board = createBoard({ client, projectId: project.id, workspaceId: 'ws1' });
  await board.ensureColumns();
  fake.state.addTask({ projectId: project.id, title: CARD.title, column: 'In Progress', labels: ['type:story'] });
  const [card] = await board.listCards();

  const { ctx, host, clone, pushFiles } = cardRepo({ files });
  const worktree = makeWorktree(ctx, NAMES);
  const planned = commitFiles(worktree.path, { [PLAN]: 'the accepted plan\n' });
  const atPlan = (event) => ('endCommit' in event ? { ...event, startCommit: planned, endCommit: planned } : event);
  const posts = [];
  const post = (line) => posts.push(line);
  const paths = statePaths(tempDir('temper-drop-piece-'));
  const o = { now: Date.now, secrets: () => [], paths, home: paths.state, client, kaneo: { url: 'http://kaneo.test' }, post, noteOnce: post, keys: { botUser: () => null } };
  const build = {
    o, card, worktree, branch: NAMES.branch, onTeam: { base: 'main', slug: NAMES.slug },
    progress: { plan: progress.plan, events: progress.events.map(atPlan) }, phase: BETWEEN,
    m: { stoppedCards: new Map(), finishedCards: new Map() }, steps: { say() {}, progressWritten() {}, cardIs() {} },
    backup: null, openRound: null, atStop: null, tipAtLastStop: null, answersBefore: null, unsaved: null, prUrl: null,
    column: 'In Progress', lastKnownColumn: 'In Progress',
  };
  const add = (...events) => {
    build.progress = { ...build.progress, events: [...build.progress.events, ...events] };
  };
  const soFarSince = (startCommit) => {
    const { model, reason } = roleAfter(build.progress);
    return { startCommit, sessions: ['s1'], failedTries: [], model, reason };
  };
  const t = {
    worktree, build, clone, board, posts, add, soFarSince,
    head: () => worktree.head(),
    commit: (changed) => commitFiles(worktree.path, changed),
    text: (file) => (existsSync(join(worktree.path, file)) ? readFileSync(join(worktree.path, file), 'utf8') : null),
    subjects: () => git(worktree.path, 'log', '--format=%s').split('\n'),
    round(role, task, changed) {
      const startCommit = t.head();
      const endCommit = t.commit(changed);
      add({ kind: 'round', ...accepted({ ...FIRST_SESSION, role, task, round: 1 }), startCommit, endCommit });
    },
    stopped(changed) {
      const startCommit = t.head();
      t.commit(changed);
      add({ kind: 'stopped', soFar: soFarSince(startCommit) });
    },
    othersCommit(changed) {
      const from = t.head();
      add({ kind: 'others-committed', from, to: t.commit(changed) });
    },
    mergeMain(changed) {
      pushFiles(changed);
      host.fetch();
      host.fetchInto(clone);
      assert.deepEqual(worktree.mergeBase().conflicts, []);
      add({ kind: 'base-merged' });
    },
    leaveOut(how) {
      build.progress = moved(build.progress, 'KAN-3', 'left-out', how);
    },
    // As a new start of temper: STATUS is what the file beside the card has.
    startAgain(ticketBoard = board) {
      build.ticket = cardTicket(o, ticketBoard, card, savedStory(o, card.ticket) ?? newStory(0));
    },
    async drop() {
      const { phase, changes } = await advance({ ...build, phase: BETWEEN, ending: null }, {});
      if (phase.kind === 'closing') return { needs: changes.ending.needs };
      build.progress = changes.progress;
      return { event: changes.progress.events.at(-1) };
    },
    async close(needs, board = t.board) {
      const { phase } = await advance({ ...build, phase: { kind: 'closing' }, ending: { kind: 'block', needs } }, { board, projectId: project.id, workspaceId: 'ws1', cards: [card] });
      assert.equal(phase.kind, 'finished');
    },
    savedNow: () => savedStory(o, card.ticket)?.now,
    // The NEEDS YOU of a step that failed, as the build makes it and the closing puts it on the card.
    async needsYouAfter(err) {
      await t.close(stopped(withDetails(whatFailed(BETWEEN), [reasonOf(err, o)]), NAMES.branch));
      return fake.state.comments.findLast(({ content }) => content.includes('NEEDS YOU')).content;
    },
    askedOnCard: () => fake.state.comments.filter(({ content }) => content.includes('You took KAN-3 (Import) out')).length,
    steps: () => build.ticket.story().steps.map(({ text }) => text),
  };
  t.startAgain();
  return t;
}

const isClean = ({ worktree }) => git(worktree.path, 'status', '--porcelain') === '';

test('a failing test that is all there is of the piece is taken out of the branch again', async () => {
  const t = await rig();
  const from = t.head();
  t.stopped({ 'test/import.test.ts': 'fails\n' });
  t.leaveOut();
  const { event } = await t.drop();
  assert.equal(t.text('test/import.test.ts'), null);
  assert.deepEqual(event, { kind: 'piece-dropped', ticket: 'KAN-3', tasks: [2, 3], undone: { from, to: t.head() } });
  assert.deepEqual([t.subjects()[0], isClean(t)], [TAKEN_OUT, true]);
  assert.equal(t.steps().at(-1), 'temper stopped work on KAN-3 (Import). Not built any more: task 2, 3');
});

test('a piece of which nothing was begun needs no commit', async () => {
  const t = await rig();
  const before = t.head();
  t.leaveOut();
  const { event } = await t.drop();
  assert.deepEqual([event.tasks, event.undone, t.head()], [[2, 3], null, before]);
});

test('a renamed file, a deleted one and one with brackets and spaces in its name are as they were', async () => {
  const [bracketed, alike] = ['lib/[id] page.ts', 'lib/i page.ts'];
  const t = await rig({ files: { ...FILES, [bracketed]: 'page\n', [alike]: 'alike\n' } });
  const from = t.head();
  git(t.worktree.path, 'mv', 'lib/old.ts', 'lib/new.ts');
  git(t.worktree.path, 'rm', '-q', 'lib/gone.ts');
  t.commit({ [bracketed]: 'changed\n' });
  t.add({ kind: 'stopped', soFar: t.soFarSince(from) });
  t.othersCommit({ [alike]: 'theirs\n' });
  t.leaveOut();
  await t.drop();
  assert.deepEqual(
    ['lib/old.ts', 'lib/new.ts', 'lib/gone.ts', bracketed, alike].map(t.text),
    ['old\n', null, 'gone\n', 'page\n', 'theirs\n'],
  );
  assert.equal(isClean(t), true);
});

for (const [what, was, became] of [
  ['a file that became a folder', { config: 'one\n' }, { 'config/a.ts': 'a\n', 'config/b.ts': 'b\n' }],
  ['a folder that became a file', { 'config/a.ts': 'a\n', 'config/b.ts': 'b\n' }, { config: 'one\n' }],
]) {
  test(`${what} is as it was`, async () => {
    const t = await rig({ files: { ...FILES, ...was } });
    const from = t.head();
    git(t.worktree.path, 'rm', '-q', ...Object.keys(was));
    t.commit(became);
    t.add({ kind: 'stopped', soFar: t.soFarSince(from) });
    t.leaveOut();
    assert.equal((await t.drop()).event?.kind, 'piece-dropped');
    for (const [file, text] of Object.entries(was)) assert.equal(t.text(file), text, file);
    assert.deepEqual([t.worktree.isCodeChanged(from, 'HEAD'), isClean(t)], [false, true]);
  });
}

test('an undo whose commit cannot be made leaves nothing staged or changed, and is done at the next go', async () => {
  const t = await rig();
  t.stopped({ 'lib/a.ts': 'half done\n', 'test/import.test.ts': 'fails\n' });
  t.leaveOut();
  const before = t.head();
  git(t.clone, 'config', 'user.name', '<>');
  await assert.rejects(t.drop(), /name consists only of disallowed characters/);
  assert.deepEqual([t.head(), isClean(t), t.text('lib/a.ts')], [before, true, 'half done\n']);
  git(t.clone, 'config', 'user.name', 'The user');
  assert.equal((await t.drop()).event.kind, 'piece-dropped');
  assert.deepEqual([isClean(t), t.text('lib/a.ts')], [true, 'one\n']);
});

test('a file that a finished task of the piece changed before keeps the work of that task', async () => {
  const t = await rig();
  t.round('engineer', 2, { 'lib/a.ts': 'two\n' });
  t.round('reviewer', 2, { '.scratch/review.md': 'clean\n' });
  t.stopped({ 'lib/a.ts': 'three\n' });
  t.leaveOut();
  const { event } = await t.drop();
  assert.deepEqual([event.tasks, t.text('lib/a.ts')], [[3], 'two\n']);
});

test('of a task that was split after a full memory, everything since its first session comes out', async () => {
  const t = await rig();
  const soFar = t.soFarSince(t.head());
  const tip = t.commit({ 'lib/first.ts': 'first session\n' });
  t.add({ kind: 'memory-full', worker: { role: 'engineer', task: 2, round: 1 }, soFar, tip, tokens: null, next: 'split' });
  const answered = answers(roleAfter(t.build.progress), { plan: 'plan.md' });
  t.add({ ...answered, startCommit: tip, endCommit: tip });
  t.round('engineer', 2, { 'lib/second.ts': 'second session\n' });
  t.leaveOut();
  const { event } = await t.drop();
  assert.deepEqual([event.undone.from, t.text('lib/first.ts'), t.text('lib/second.ts')], [soFar.startCommit, null, null]);
});

test('accepted work on another task since then stays', async () => {
  const t = await rig();
  t.round('engineer', 2, { 'lib/a.ts': 'half done\n' });
  t.round('engineer', 1, { 'lib/b.ts': 'fixed\n' });
  t.leaveOut();
  await t.drop();
  assert.deepEqual([t.text('lib/a.ts'), t.text('lib/b.ts')], ['one\n', 'fixed\n']);
});

test('what came in from main since then stays', async () => {
  const t = await rig();
  t.round('engineer', 2, { 'lib/a.ts': 'half done\n' });
  t.mergeMain({ 'lib/b.ts': 'from main\n' });
  t.leaveOut();
  await t.drop();
  assert.deepEqual([t.text('lib/a.ts'), t.text('lib/b.ts')], ['one\n', 'from main\n']);
});

test('killed before the event was written, it is done again with no second commit', async () => {
  const t = await rig();
  t.stopped({ 'lib/a.ts': 'half done\n' });
  t.leaveOut();
  const before = t.build.progress;
  const { event } = await t.drop();
  t.build.progress = before;
  assert.deepEqual((await t.drop()).event, event);
  assert.equal(t.subjects().filter((subject) => subject === TAKEN_OUT).length, 1);
});

test('a draft of the next plan is put back to the text that temper accepted last', async () => {
  const t = await rig({ progress: AT_PLAN_OF_IMPORT });
  t.stopped({ [PLAN]: 'a draft\n' });
  t.leaveOut({ wasBeingPlanned: true });
  const { event } = await t.drop();
  assert.deepEqual([event.tasks, event.undone, t.text(PLAN)], [[], null, 'the accepted plan\n']);
  assert.equal(t.steps().at(-1), 'temper stopped work on KAN-3 (Import). It had no unfinished task');
});

const RETRIED = [{ kind: 'stopped', soFar: null }, { kind: 'retried' }];

describe('a file of others where the undo would put a file or a folder back', () => {
  async function stopsForFile(t, file) {
    const before = t.head();
    const text = t.text(file);
    const failure = await t.drop().then(({ event }) => assert.fail(`it gave ${event?.kind}`), (err) => err);
    assert.deepEqual([t.head(), isClean(t), t.text(file)], [before, true, text]);
    const needsYou = await t.needsYouAfter(failure);
    assert.ok(needsYou.includes(`The files: ${file}\n`), needsYou);
    assert.match(needsYou, /Move or rename these files on the branch, commit that and push it/);
  }

  test('stays in the folder that the task made of a file, until the user has moved it', async () => {
    const t = await rig({ files: { ...FILES, config: 'one\n' } });
    const from = t.head();
    git(t.worktree.path, 'rm', '-q', 'config');
    t.commit({ 'config/a.ts': 'a\n' });
    t.add({ kind: 'stopped', soFar: t.soFarSince(from) });
    t.othersCommit({ 'config/theirs.ts': 'theirs\n' });
    t.leaveOut();
    await stopsForFile(t, 'config/theirs.ts');

    const beforeTheMove = t.head();
    git(t.worktree.path, 'mv', 'config/theirs.ts', 'lib/theirs.ts');
    git(t.worktree.path, 'commit', '-q', '-m', 'move it');
    t.add(...RETRIED, { kind: 'others-committed', from: beforeTheMove, to: t.head() });
    assert.equal((await t.drop()).event?.kind, 'piece-dropped');
    assert.deepEqual(['config', 'config/a.ts', 'lib/theirs.ts'].map(t.text), ['one\n', null, 'theirs\n']);
  });

  test('stays where the task made a file of a folder, also once the user was asked about it', async () => {
    const t = await rig({ files: { ...FILES, 'config/a.ts': 'a\n' } });
    const from = t.head();
    git(t.worktree.path, 'rm', '-q', 'config/a.ts');
    t.commit({ config: 'half done\n' });
    t.add({ kind: 'stopped', soFar: t.soFarSince(from) });
    t.othersCommit({ config: 'half done, and theirs\n' });
    t.leaveOut();
    await t.close((await t.drop()).needs);
    t.add(...RETRIED);
    await stopsForFile(t, 'config');
  });
});

describe('a file that has other work in it too', () => {
  const saidAbout = (file, t) => t.steps().filter((text) => text.startsWith('temper leaves') && text.includes(file));

  async function withSharedFiles(...files) {
    const t = await rig();
    t.stopped({ 'test/import.test.ts': 'fails\n', ...Object.fromEntries(files.map((file) => [file, 'half done\n'])) });
    t.othersCommit(Object.fromEntries(files.map((file) => [file, 'half done, and theirs\n'])));
    return t;
  }

  test('Blocks the card once, with that file named, and then stays as the user left it', async () => {
    const t = await withSharedFiles('lib/a.ts');
    t.leaveOut();
    const before = t.head();
    const { needs } = await t.drop();
    await t.close(needs);
    assert.equal(needs.wayOn, 'ready');
    assert.match(needs.happened, /You took KAN-3 \(Import\) out while a task of it was half done\.[^]*lib\/a\.ts/);
    assert.doesNotMatch(needs.happened, /import\.test/);
    assert.deepEqual(needs.choices[0].steps, [
      'Take out of these files what belongs to KAN-3 (Import)', 'Commit that on the branch and push it', 'Move the card to Ready',
    ]);
    assert.deepEqual([t.head(), t.askedOnCard(), saidAbout('lib/a.ts', t).length], [before, 1, 1]);

    t.add(...RETRIED);
    t.othersCommit({ 'lib/a.ts': 'theirs\n' });
    t.startAgain();
    const { event } = await t.drop();
    assert.equal(event.kind, 'piece-dropped');
    assert.deepEqual([t.text('lib/a.ts'), t.text('test/import.test.ts')], ['theirs\n', null]);
    assert.equal(saidAbout('lib/a.ts', t).length, 1);
  });

  test('has no secret of its name in STATUS, also one with markup in it, and is told once', async () => {
    const t = await withSharedFiles('lib/hunter*2.ts');
    t.build.o.secrets = () => ['hunter*2'];
    t.leaveOut();
    await t.close((await t.drop()).needs);
    const told = saidAbout('', t);
    assert.equal(told.length, 1);
    assert.match(told[0], /^temper leaves lib\/\\\*\\\*\\\*\.ts to you/);
    t.add(...RETRIED);
    t.startAgain();
    assert.equal((await t.drop()).event?.kind, 'piece-dropped');
  });

  test('is asked about again when the card stopped before the question was on it', async () => {
    const t = await withSharedFiles('lib/a.ts');
    t.leaveOut();
    await t.drop();
    t.add(...RETRIED);
    t.startAgain();
    assert.match((await t.drop()).needs?.happened ?? 'not asked', /lib\/a\.ts/);
    assert.deepEqual(saidAbout('lib/a.ts', t), []);
  });

  test('is told with a STATUS that says temper stopped, though Kaneo refused that part before', async () => {
    const t = await withSharedFiles('lib/a.ts');
    t.leaveOut();
    const { needs } = await t.drop();
    let isRefusing = true;
    const refused = (write) => (...args) => (isRefusing ? Promise.reject(new Error('it is too long')) : write(...args));
    t.startAgain({ ...t.board, comment: refused(t.board.comment), editComment: refused(t.board.editComment) });
    const moveCard = async (...args) => {
      isRefusing = false;
      await t.board.moveCard(...args);
    };
    await t.close(needs, { ...t.board, moveCard });
    assert.equal(saidAbout('lib/a.ts', t).length, 1);
    assert.equal(t.savedNow(), 'temper has stopped, and the card waits for you');
  });

  test('is asked about again when Kaneo did not take the question', async () => {
    const t = await withSharedFiles('lib/a.ts');
    t.leaveOut();
    const { needs } = await t.drop();
    const moveCard = () => Promise.reject(new Error('Kaneo is away'));
    await assert.rejects(t.close(needs, { ...t.board, moveCard }), /Kaneo is away/);
    t.startAgain();
    assert.match((await t.drop()).needs?.happened ?? 'not asked', /lib\/a\.ts/);
  });

  test('is asked about too when the other work came from main', async () => {
    const lines = (first, last) => `${first}\n${'same\n'.repeat(8)}${last}\n`;
    const t = await rig({ files: { ...FILES, 'lib/a.ts': lines('one', 'two') } });
    t.round('engineer', 2, { 'lib/a.ts': lines('half done', 'two') });
    t.mergeMain({ 'lib/a.ts': lines('one', 'from main') });
    t.leaveOut();
    assert.match((await t.drop()).needs.happened, /lib\/a\.ts/);
    assert.equal(t.text('lib/a.ts'), lines('half done', 'from main'));
  });

  test('is still asked about when the card was moved to Ready for another reason', async () => {
    const t = await withSharedFiles('lib/a.ts');
    t.leaveOut();
    t.add(...RETRIED);
    assert.match((await t.drop()).needs.happened, /lib\/a\.ts/);
  });

  test('is not asked about again when the user has put another one of them right as a whole', async () => {
    const t = await withSharedFiles('lib/a.ts', 'lib/b.ts');
    t.leaveOut();
    const { needs } = await t.drop();
    assert.match(needs.happened, /lib\/a\.ts\nlib\/b\.ts/);
    await t.close(needs);
    t.add(...RETRIED);
    t.othersCommit({ 'lib/b.ts': FILES['lib/b.ts'] });
    assert.equal((await t.drop()).event?.kind, 'piece-dropped');
    assert.deepEqual([t.text('lib/a.ts'), t.text('lib/b.ts')], ['half done, and theirs\n', 'one\n']);
  });
});
