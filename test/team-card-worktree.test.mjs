import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { cardNames, existingBranch, makeWorktree } from '../lib/team/card-worktree.ts';
import { cardRepo, commitFiles, git, write } from './helpers/card-repo.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { makeRepo } from './helpers/git-fixture.mjs';
import { sealProcessEnv } from './helpers/hermetic.mjs';

const CARD = { ticket: 'KAN-12', title: 'Export the list as CSV' };
const SLUG = 'kan-12-export-the-list-as-csv';
const NOTE_PATH = `.scratch/${SLUG}/notes/01-engineer.md`;
const INVOCATION = {
  ticket: 'KAN-12',
  role: 'engineer',
  sessionId: 'session-1',
  notePath: NOTE_PATH,
  note: {
    from: 'user',
    to: 'engineer',
    about: { role: null, task: 1, round: 1 },
    reason: 'answer',
    questions: ['Which option?'],
    answer: 'Use the second one.',
  },
};

before(sealProcessEnv);

function cardAtWork(options) {
  const repo = cardRepo(options);
  const worktree = makeWorktree(repo.ctx, cardNames(CARD));
  return { ...repo, worktree };
}

const subjects = (dir) => git(dir, 'log', '--format=%s', 'origin/main..HEAD').split('\n').filter(Boolean);
const status = (dir) => git(dir, 'status', '--porcelain');

function plantedProgram(base) {
  const program = fakeBin(join(base, 'planted'), 'planted');
  return { program, ran: () => existsSync(`${program}.calls`) };
}

test('a card is named after its ticket and title', () => {
  const { slug, branch } = cardNames(CARD);
  assert.equal(slug, SLUG);
  assert.equal(branch, 'feat/KAN-12-export-the-list-as-csv');
});

test('any title gives a name git accepts, and two cards never share one', () => {
  const { clone } = cardRepo();
  for (const title of ['修正する', 'x'.repeat(300), '../../.. ~^: @{', '']) {
    const names = cardNames({ ticket: 'KAN-1', title });
    git(clone, 'check-ref-format', '--branch', names.branch);
    assert.match(names.slug, /^kan-1-[a-z0-9-]{1,40}$/);
    assert.notEqual(names.slug, cardNames({ ticket: 'KAN-2', title }).slug);
  }
});

test("a card's branch is found in the clone or on GitHub, whatever its case, and no other card's", () => {
  const { ctx, clone, host, pushFiles } = cardRepo();
  assert.equal(existingBranch(ctx, 'KAN-12'), null);
  git(clone, 'branch', 'fix/kan-3-in-the-clone');
  pushFiles({ 'a.txt': 'a\n' }, 'feat/kan-12-on-github');
  pushFiles({ 'b.txt': 'b\n' }, 'feat/KAN-123-another');
  host.fetch();
  assert.equal(existingBranch(ctx, 'KAN-12'), 'feat/kan-12-on-github');
  assert.equal(existingBranch(ctx, 'KAN-3'), 'fix/kan-3-in-the-clone');
  assert.equal(existingBranch(ctx, 'KAN-1'), null);
});

test("the worktree starts at GitHub's newest main, on the card's own branch", () => {
  const { ctx, clone, pushFiles } = cardRepo();
  const newest = pushFiles({ 'new.txt': 'new\n' });
  const worktree = makeWorktree(ctx, cardNames(CARD));
  assert.equal(worktree.path, join(clone, '.claude', 'worktrees', SLUG));
  assert.equal(worktree.branch, 'feat/KAN-12-export-the-list-as-csv');
  assert.equal(worktree.head(), newest);
  assert.equal(worktree.isOnBranch(), true);
  assert.deepEqual(worktree.changedFiles(), []);
  assert.notEqual(git(clone, 'rev-parse', 'main'), newest);
});

test('no worktree is made where something else could be written', () => {
  const linkedFolder = cardRepo();
  mkdirSync(join(linkedFolder.base, 'outside'));
  symlinkSync(join(linkedFolder.base, 'outside'), join(linkedFolder.clone, '.claude'));
  assert.throws(() => makeWorktree(linkedFolder.ctx, cardNames(CARD)), /\.claude as a symlink/);

  const linkedWorktree = cardRepo();
  const outside = join(linkedWorktree.base, 'outside');
  mkdirSync(outside);
  mkdirSync(join(linkedWorktree.clone, '.claude', 'worktrees'), { recursive: true });
  symlinkSync(outside, join(linkedWorktree.clone, '.claude', 'worktrees', SLUG));
  assert.throws(() => makeWorktree(linkedWorktree.ctx, cardNames(CARD)), /already there/);
  assert.deepEqual(readdirSync(outside), []);
});

test('leaving the branch is noticed, also with HEAD at the same commit', () => {
  const { worktree } = cardAtWork();
  git(worktree.path, 'checkout', '-q', '--detach');
  assert.equal(worktree.isOnBranch(), false);
  git(worktree.path, 'checkout', '-q', '-b', 'feat/KAN-12-mine');
  assert.equal(worktree.isOnBranch(), false);
});

test('changed files are the modified, staged, deleted and new ones, apart from .scratch/ and ignored files', () => {
  const { worktree } = cardAtWork({
    files: {
      '.gitignore': 'ignored.txt\n',
      'edited.txt': 'a\n',
      'gone.txt': 'b\n',
      'moved.txt': 'c\n',
      'same.txt': 'd\n',
    },
  });
  assert.deepEqual(worktree.changedFiles(), []);
  write(worktree.path, {
    'edited.txt': 'changed\n',
    'staged.txt': 's\n',
    'deep/é "new".txt': 'n\n',
    'ignored.txt': 'i\n',
    '.scratch/x.md': 'x\n',
  });
  git(worktree.path, 'add', 'staged.txt');
  git(worktree.path, 'mv', 'moved.txt', 'renamed.txt');
  rmSync(join(worktree.path, 'gone.txt'));
  assert.deepEqual(worktree.changedFiles().sort(), [
    'deep/é "new".txt',
    'edited.txt',
    'gone.txt',
    'moved.txt',
    'renamed.txt',
    'staged.txt',
  ]);
});

test('looking for changed files runs no program that a nested repo names', () => {
  const { base, worktree } = cardAtWork();
  const { program, ran } = plantedProgram(base);
  const nested = makeRepo(join(worktree.path, 'nested'), {
    files: { '.gitattributes': '* filter=x\n', 'a.txt': 'old\n' },
  });
  git(worktree.path, 'update-index', '--add', '--cacheinfo', `160000,${git(nested, 'rev-parse', 'HEAD')},nested`);
  git(worktree.path, 'commit', '-q', '-m', 'add a nested repo');
  git(nested, 'config', 'filter.x.clean', program);
  write(nested, { 'a.txt': 'new\n' });
  assert.deepEqual(worktree.changedFiles(), []);
  assert.equal(ran(), false);
});

test('a file and the list of files are read as committed', () => {
  const { worktree } = cardAtWork({ files: { 'README.md': 'old\n', 'src/é.ts': 'x\n' } });
  write(worktree.path, { 'README.md': 'not committed\n', 'new.ts': 'n\n' });
  assert.equal(worktree.read('README.md'), 'old\n');
  assert.equal(worktree.read('new.ts'), null);
  assert.deepEqual(worktree.files(), new Set(['README.md', 'src/é.ts']));
});

test('a note is committed alone as the user, though .scratch/ is ignored and a role left other files staged', () => {
  const { worktree } = cardAtWork({ files: { '.gitignore': '.scratch/\n', 'README.md': '# r\n' } });
  write(worktree.path, { 'left.txt': 'left\n' });
  git(worktree.path, 'add', 'left.txt');
  worktree.commitNote(INVOCATION);
  assert.equal(git(worktree.path, 'show', '--format=', '--name-only', 'HEAD'), NOTE_PATH);
  assert.match(worktree.read(NOTE_PATH), /^Answer:\n[^]*answer: Use the second one\.$/);
  assert.equal(git(worktree.path, 'log', '-1', '--format=%an <%ae>'), 'The user <user@example.com>');
  assert.match(subjects(worktree.path)[0], /^chore\(KAN-12\): /);
  assert.deepEqual(worktree.changedFiles(), ['left.txt']);
});

test('no note is no commit', () => {
  const { worktree } = cardAtWork();
  worktree.commitNote({ ...INVOCATION, note: null, notePath: null });
  assert.deepEqual(subjects(worktree.path), []);
});

test('a note is never written through a symlink that a role left', () => {
  const linkedFolder = cardAtWork();
  const outside = join(linkedFolder.base, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(linkedFolder.worktree.path, '.scratch'));
  assert.throws(() => linkedFolder.worktree.commitNote(INVOCATION), /symlink/);
  assert.deepEqual(readdirSync(outside), []);

  const linkedFile = cardAtWork();
  const victim = join(linkedFile.base, 'victim.txt');
  write(linkedFile.base, { 'victim.txt': 'keep me\n' });
  mkdirSync(join(linkedFile.worktree.path, NOTE_PATH, '..'), { recursive: true });
  symlinkSync(victim, join(linkedFile.worktree.path, NOTE_PATH));
  linkedFile.worktree.commitNote(INVOCATION);
  assert.equal(readFileSync(victim, 'utf8'), 'keep me\n');
  assert.match(linkedFile.worktree.read(NOTE_PATH), /^Answer:/);
});

test("merging the base brings in GitHub's newest main, and makes no commit when there is nothing new", () => {
  const { worktree, pushFiles } = cardAtWork();
  const mine = commitFiles(worktree.path, { 'mine.txt': 'mine\n' });
  assert.deepEqual(worktree.mergeBase(), { conflicts: [] });
  assert.equal(worktree.head(), mine);
  const newest = pushFiles({ 'theirs.txt': 'theirs\n' });
  assert.deepEqual(worktree.mergeBase(), { conflicts: [] });
  assert.equal(git(worktree.path, 'rev-parse', 'HEAD^1', 'HEAD^2'), `${mine}\n${newest}`);
  assert.deepEqual(worktree.files(), new Set(['README.md', 'mine.txt', 'theirs.txt']));
  assert.equal(status(worktree.path), '');
});

test('a merge that conflicts names each file once and leaves the worktree as it was', () => {
  const { worktree, pushFiles } = cardAtWork({ files: { 'é a.txt': 'old\n', 'b.txt': 'old\n', 'c.txt': 'old\n' } });
  const mine = commitFiles(worktree.path, { 'é a.txt': 'mine\n', 'b.txt': 'mine\n' });
  pushFiles({ 'é a.txt': 'theirs\n', 'b.txt': 'theirs\n', 'c.txt': 'theirs\n' });
  assert.deepEqual(worktree.mergeBase(), { conflicts: ['b.txt', 'é a.txt'] });
  assert.equal(worktree.head(), mine);
  assert.equal(status(worktree.path), '');
  assert.equal(
    git(worktree.path, 'rev-parse', '-q', '--verify', 'HEAD:c.txt'),
    git(worktree.path, 'hash-object', 'c.txt'),
  );
});

test('a merge that fails with no conflict throws its reason', () => {
  const { worktree, pushFiles } = cardAtWork();
  pushFiles({ 'theirs.txt': 'theirs\n' });
  write(worktree.path, { 'theirs.txt': 'in the way\n' });
  assert.throws(() => worktree.mergeBase(), { stderr: /would be overwritten/ });
});

test('clearing .scratch/ keeps its files on disk and in history, out of HEAD, once', () => {
  const { worktree } = cardAtWork();
  worktree.commitNote(INVOCATION);
  const withNote = worktree.head();
  write(worktree.path, { [NOTE_PATH]: 'changed since\n', 'left.txt': 'left\n' });
  git(worktree.path, 'add', '-A');
  worktree.clearScratch();
  const cleared = worktree.head();
  assert.deepEqual(worktree.files(), new Set(['README.md']));
  assert.equal(readFileSync(join(worktree.path, NOTE_PATH), 'utf8'), 'changed since\n');
  assert.match(git(worktree.path, 'show', `${withNote}:${NOTE_PATH}`), /^Answer:/);
  assert.deepEqual(worktree.changedFiles(), ['left.txt']);
  worktree.clearScratch();
  assert.equal(worktree.head(), cleared);
});

test("temper's commits run no hook, neither the repo's own nor a planted one", () => {
  const hook = '#!/bin/sh\ntouch "$(git rev-parse --show-toplevel)/hook-ran"\nexit 1\n';
  const { clone, worktree, pushFiles } = cardAtWork();
  for (const folder of [join(clone, '.git', 'hooks'), join(worktree.path, '.scratch', 'hooks')]) {
    for (const name of [
      'pre-commit',
      'prepare-commit-msg',
      'commit-msg',
      'post-commit',
      'pre-merge-commit',
      'post-merge',
      'post-checkout',
      'post-index-change',
      'reference-transaction',
    ])
      fakeBin(folder, name, hook);
  }
  git(clone, 'config', 'core.hooksPath', '.scratch/hooks');
  worktree.commitNote(INVOCATION);
  pushFiles({ 'theirs.txt': 'theirs\n' });
  assert.deepEqual(worktree.mergeBase(), { conflicts: [] });
  worktree.clearScratch();
  assert.equal(subjects(worktree.path).length, 3);
  assert.equal(existsSync(join(worktree.path, 'hook-ran')), false);
});

const OPERATIONS = {
  head: (worktree) => worktree.head(),
  isOnBranch: (worktree) => worktree.isOnBranch(),
  changedFiles: (worktree) => worktree.changedFiles(),
  commitNote: (worktree) => worktree.commitNote(INVOCATION),
  mergeBase: (worktree) => worktree.mergeBase(),
  clearScratch: (worktree) => worktree.clearScratch(),
  read: (worktree) => worktree.read('README.md'),
  files: (worktree) => worktree.files(),
};

test('a clone or worktree whose config names a program, or that reads its config elsewhere, is refused', () => {
  const { base, ctx, clone, worktree } = cardAtWork();
  const { program, ran } = plantedProgram(base);
  const refuseAll = () => {
    for (const [name, run] of Object.entries(OPERATIONS))
      assert.throws(() => run(worktree), /git config has filter\.x/, name);
  };
  git(clone, 'config', 'filter.x.clean', program);
  refuseAll();
  assert.throws(() => existingBranch(ctx, 'KAN-12'), /git config has filter\.x/);
  assert.throws(() => makeWorktree(ctx, cardNames({ ticket: 'KAN-13', title: 'x' })), /git config has filter\.x/);
  git(clone, 'config', '--unset', 'filter.x.clean');
  git(clone, 'config', 'extensions.worktreeConfig', 'true');
  git(worktree.path, 'config', '--worktree', 'filter.x.clean', program);
  refuseAll();
  git(worktree.path, 'config', '--worktree', '--unset', 'filter.x.clean');
  assert.equal(worktree.isOnBranch(), true);
  write(clone, { '.git/commondir': base });
  for (const [name, run] of Object.entries(OPERATIONS)) assert.throws(() => run(worktree), /commondir/, name);
  assert.equal(ran(), false);
});

test("a worktree that lost its .git is refused, so nothing is done to the clone's own main", () => {
  const { base, clone, worktree } = cardAtWork();
  const main = git(clone, 'rev-parse', 'main');
  renameSync(join(worktree.path, '.git'), join(base, 'taken'));
  for (const [name, run] of Object.entries(OPERATIONS))
    assert.throws(() => run(worktree), /no longer a git worktree/, name);
  assert.equal(git(clone, 'rev-parse', 'main'), main);
});
