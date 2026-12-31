import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import {
  branchesOfCard,
  cardNames,
  existingBranch,
  makeWorktree,
  openWorktree,
} from '../lib/team/card-worktree.ts';
import { reasonOf } from '../lib/team/session-result.ts';
import { worktreeProblem } from '../lib/team/temper-steps.ts';
import {
  cardRepo,
  commitFiles,
  git,
  plantedProgram,
  plantNestedRepo,
  recurseIntoNestedRepos,
  write,
} from './helpers/card-repo.mjs';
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
    reason: 'wip-saved',
    commit: '9b2e0d1',
  },
  retryNotes: [],
};
const REFUSED = {
  reason: 'handoff-refused',
  to: 'engineer',
  about: { role: 'engineer', task: 1, round: 1 },
  why: 'tests is missing',
};

before(sealProcessEnv);

function cardAtWork(options) {
  const repo = cardRepo(options);
  const worktree = makeWorktree(repo.ctx, cardNames(CARD));
  return { ...repo, worktree };
}

const subjects = (dir) => git(dir, 'log', '--format=%s', 'origin/main..HEAD').split('\n').filter(Boolean);
const status = (dir) => git(dir, 'status', '--porcelain');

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
  assert.equal(existingBranch(ctx, { ticket: 'KAN-12', type: 'story', description: '' }), null);
  git(clone, 'branch', 'fix/kan-3-in-the-clone');
  pushFiles({ 'a.txt': 'a\n' }, 'feat/kan-12-on-github');
  pushFiles({ 'b.txt': 'b\n' }, 'feat/KAN-123-another');
  host.fetch();
  assert.equal(existingBranch(ctx, { ticket: 'KAN-12', type: 'story', description: '' }), 'feat/kan-12-on-github');
  assert.equal(existingBranch(ctx, { ticket: 'KAN-3', type: 'story', description: '' }), 'fix/kan-3-in-the-clone');
  assert.equal(existingBranch(ctx, { ticket: 'KAN-1', type: 'story', description: '' }), null);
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

test('a worktree that cannot be made leaves no branch behind, and a branch that was there stays', () => {
  const { ctx, clone } = cardRepo();
  write(clone, { '.git/worktrees': 'in the way\n' });
  assert.throws(() => makeWorktree(ctx, cardNames(CARD)));
  assert.equal(existingBranch(ctx, { ticket: 'KAN-12', type: 'story', description: '' }), null);
  rmSync(join(clone, '.git', 'worktrees'));
  git(clone, 'branch', cardNames(CARD).branch);
  assert.throws(() => makeWorktree(ctx, cardNames(CARD)), { stderr: /already exists/ });
  assert.equal(existingBranch(ctx, { ticket: 'KAN-12', type: 'story', description: '' }), cardNames(CARD).branch);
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

test('a file and the list of files are read as committed', () => {
  const { worktree } = cardAtWork({ files: { 'README.md': 'old\n', 'src/é.ts': 'x\n' } });
  write(worktree.path, { 'README.md': 'not committed\n', 'new.ts': 'n\n' });
  assert.equal(worktree.read('README.md'), 'old\n');
  assert.equal(worktree.read('new.ts'), null);
  assert.deepEqual(worktree.filesAt('HEAD'), new Set(['README.md', 'src/é.ts']));
});

test('the sizes at a commit are those of plain files only, and not of what is on disk', () => {
  const { base, worktree } = cardAtWork({ files: { 'README.md': 'old\n', 'gone.txt': 'gone\n' } });
  write(base, { 'outside.txt': 'much longer than the link itself\n' });
  symlinkSync(join(base, 'outside.txt'), join(worktree.path, 'link.txt'));
  git(worktree.path, 'add', 'link.txt');
  git(worktree.path, 'rm', '-q', 'gone.txt');
  const commit = commitFiles(worktree.path, { 'src/a é b.ts': 'é\n', 'bin/run': '#!/bin/sh\n' });
  write(worktree.path, { 'README.md': 'much longer, and not committed\n', 'new.txt': 'new\n' });
  assert.deepEqual(
    worktree.fileSizesAt(commit),
    new Map([
      ['README.md', 4],
      ['bin/run', 10],
      ['src/a é b.ts', 3],
    ]),
  );
});

test('a file is read on disk as it is now, and a link, a folder or nothing at all is no file', () => {
  const { base, worktree } = cardAtWork();
  write(base, { 'outside.txt': 'secret\n' });
  write(worktree.path, { 'README.md': 'not committed\n', 'folder/a.txt': 'a\n' });
  symlinkSync(join(base, 'outside.txt'), join(worktree.path, 'link.txt'));
  assert.equal(worktree.readOnDisk('README.md'), 'not committed\n');
  for (const file of ['link.txt', 'folder', 'never.txt']) assert.equal(worktree.readOnDisk(file), null, file);
});

test('the last text of a file is the one it had when it was last in the branch, up to a commit', () => {
  const { worktree } = cardAtWork();
  commitFiles(worktree.path, { 'plan.md': 'first\n' });
  const second = commitFiles(worktree.path, { 'plan.md': 'second\n' });
  git(worktree.path, 'rm', '-q', 'plan.md');
  git(worktree.path, 'commit', '-q', '-m', 'take it out');
  const removed = worktree.head();
  commitFiles(worktree.path, { 'plan.md': 'third\n' });
  assert.equal(worktree.lastText('plan.md', second), 'second\n');
  assert.equal(worktree.lastText('plan.md', removed), 'second\n');
  assert.equal(worktree.lastText('plan.md', worktree.head()), 'third\n');
  assert.equal(worktree.lastText('never.md', removed), null);
});

test('a note is committed alone as the user, though .scratch/ is ignored and a role left other files staged', () => {
  const { worktree } = cardAtWork({ files: { '.gitignore': '.scratch/\n', 'README.md': '# r\n' } });
  write(worktree.path, { 'left.txt': 'left\n' });
  git(worktree.path, 'add', 'left.txt');
  worktree.commitNote(INVOCATION);
  assert.equal(git(worktree.path, 'show', '--format=', '--name-only', 'HEAD'), NOTE_PATH);
  assert.match(worktree.read(NOTE_PATH), /^WIP saved:\n[^]*commit: 9b2e0d1$/);
  assert.equal(git(worktree.path, 'log', '-1', '--format=%an <%ae>'), 'The user <user@example.com>');
  assert.match(subjects(worktree.path)[0], /^chore\(KAN-12\): /);
  assert.deepEqual(worktree.changedFiles(), ['left.txt']);
});

test('the same note committed twice is one commit, and is on disk again', () => {
  const { worktree } = cardAtWork();
  worktree.commitNote(INVOCATION);
  const once = worktree.head();
  rmSync(join(worktree.path, NOTE_PATH));
  worktree.commitNote(INVOCATION);
  assert.equal(worktree.head(), once);
  assert.match(readFileSync(join(worktree.path, NOTE_PATH), 'utf8'), /^WIP saved:/);
});

test('the reason for starting again is committed above the note', () => {
  const { worktree } = cardAtWork();
  worktree.commitNote({ ...INVOCATION, retryNotes: [REFUSED] });
  assert.match(worktree.read(NOTE_PATH), /^Handoff refused:\n[^]*why: tests is missing\n\nWIP saved:\n/);
});

test('the reason for starting again is committed when there is no note', () => {
  const { worktree } = cardAtWork();
  worktree.commitNote({ ...INVOCATION, note: null, retryNotes: [REFUSED] });
  assert.match(worktree.read(NOTE_PATH), /^Handoff refused:\n[^]*why: tests is missing$/);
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
  assert.match(linkedFile.worktree.read(NOTE_PATH), /^WIP saved:/);
});

test("merging the base brings in GitHub's newest main, and makes no commit when there is nothing new", () => {
  const { worktree, pushFiles } = cardAtWork();
  const mine = commitFiles(worktree.path, { 'mine.txt': 'mine\n' });
  assert.deepEqual(worktree.mergeBase(), { conflicts: [] });
  assert.equal(worktree.head(), mine);
  const newest = pushFiles({ 'theirs.txt': 'theirs\n' });
  assert.deepEqual(worktree.mergeBase(), { conflicts: [] });
  assert.equal(git(worktree.path, 'rev-parse', 'HEAD^1', 'HEAD^2'), `${mine}\n${newest}`);
  assert.deepEqual(worktree.filesAt('HEAD'), new Set(['README.md', 'mine.txt', 'theirs.txt']));
  assert.deepEqual(worktree.filesAt(newest), new Set(['README.md', 'theirs.txt']), "main's, without the card's own");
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

test('a merge that conflicts in no one file says what git said, and is not taken for done', () => {
  const files = Object.fromEntries([1, 2, 3, 4].map((n) => [`d/${n}.txt`, `the text of file ${n}\n`.repeat(5)]));
  const { worktree, pushFiles } = cardAtWork({ files });
  mkdirSync(join(worktree.path, 'e'));
  mkdirSync(join(worktree.path, 'f'));
  for (const [n, folder] of [
    [1, 'e'],
    [2, 'e'],
    [3, 'f'],
    [4, 'f'],
  ])
    git(worktree.path, 'mv', `d/${n}.txt`, `${folder}/${n}.txt`);
  git(worktree.path, 'commit', '-q', '-m', 'split the folder');
  const mine = worktree.head();
  pushFiles({ 'd/new.txt': 'new\n' });
  const { conflicts } = worktree.mergeBase();
  assert.equal(conflicts.length, 1);
  assert.match(conflicts[0], /^CONFLICT \(directory rename split\): .*\bd\b.*[^\n]$/);
  assert.equal(worktree.head(), mine);
});

test("the .gitattributes on GitHub's main decide how files merge, never a role's", () => {
  const start = { 'log.md': 'start\n', 'lock.txt': '1\n2\n3\n4\n5\n', 'code.txt': 'start\n' };
  const attributes = 'log.md merge=union\nlock.txt -merge\n';
  const { worktree, pushFiles } = cardAtWork({ files: { ...start, '.gitattributes': attributes } });
  commitFiles(worktree.path, { 'log.md': 'start\nmine\n' });
  pushFiles({ 'log.md': 'start\ntheirs\n' });
  assert.deepEqual(worktree.mergeBase(), { conflicts: [] });
  assert.deepEqual(worktree.read('log.md').split('\n').sort(), ['', 'mine', 'start', 'theirs']);
  commitFiles(worktree.path, {
    '.gitattributes': '* merge=union\n',
    'lock.txt': 'mine\n2\n3\n4\n5\n',
    'code.txt': 'mine\n',
  });
  pushFiles({ 'lock.txt': '1\n2\n3\n4\ntheirs\n', 'code.txt': 'theirs\n' });
  assert.deepEqual(worktree.mergeBase(), { conflicts: ['code.txt', 'lock.txt'] });
});

test('an attribute cannot name a program: a merge driver planted in the mirror is refused', () => {
  const { base, host, worktree, pushFiles } = cardAtWork({
    files: { '.gitattributes': '* merge=x\n', 'a.txt': 'old\n' },
  });
  const { program, ran } = plantedProgram(base);
  commitFiles(worktree.path, { 'a.txt': 'mine\n' });
  pushFiles({ 'a.txt': 'theirs\n' });
  assert.deepEqual(worktree.mergeBase(), { conflicts: ['a.txt'] });
  git(host.mirror, 'config', 'merge.x.driver', program);
  assert.throws(() => worktree.mergeBase(), /config the watcher didn't write \(merge\.x\.driver\)/);
  assert.equal(ran(), false);
});

test('a merge that git could not finish can be tried again', () => {
  const { clone, worktree, pushFiles } = cardAtWork();
  commitFiles(worktree.path, { 'mine.txt': 'mine\n' });
  pushFiles({ 'theirs.txt': 'theirs\n' });
  const lock = join(clone, '.git', 'refs', 'heads', `${worktree.branch}.lock`);
  writeFileSync(lock, '');
  assert.throws(() => worktree.mergeBase(), { stderr: /cannot lock ref/ });
  rmSync(lock);
  assert.deepEqual(worktree.mergeBase(), { conflicts: [] });
  assert.equal(worktree.read('theirs.txt'), 'theirs\n');
});

test('a conflict is reported although a role recorded how git is to resolve it', () => {
  const { worktree, pushFiles } = cardAtWork({ files: { 'b.txt': 'old\n' } });
  const mine = commitFiles(worktree.path, { 'b.txt': 'mine\n' });
  pushFiles({ 'b.txt': 'theirs\n' });
  git(worktree.path, 'config', 'rerere.enabled', 'true');
  git(worktree.path, 'config', 'rerere.autoupdate', 'true');
  assert.deepEqual(worktree.mergeBase(), { conflicts: ['b.txt'] });
  assert.throws(() => git(worktree.path, 'merge', '-q', 'origin/main'));
  commitFiles(worktree.path, { 'b.txt': 'both\n' });
  git(worktree.path, 'reset', '-q', '--hard', mine);
  assert.deepEqual(worktree.mergeBase(), { conflicts: ['b.txt'] });
  assert.equal(status(worktree.path), '');
});

// A card whose branch is on GitHub, and the user's own clone with that branch checked out.
function finishedCard(options) {
  const repo = cardAtWork(options);
  const { base, clone, host, worktree } = repo;
  const pushed = commitFiles(worktree.path, { 'mine.txt': 'mine\n' });
  host.pushBranch(clone, worktree.branch);
  const usersClone = join(base, 'elsewhere');
  git(usersClone, 'fetch', '-q', 'origin');
  git(usersClone, 'checkout', '-q', worktree.branch);
  const userPushes = (...flags) => git(usersClone, 'push', '-q', ...flags, 'origin', worktree.branch);
  return { ...repo, pushed, usersClone, userPushes };
}

function assertLeftAsItWas({ clone, worktree }, head) {
  assert.equal(worktree.head(), head);
  assert.equal(git(clone, 'rev-parse', worktree.branch), head);
  assert.equal(status(worktree.path), '');
}

test("GitHub's newest branch comes into the worktree by fast-forward: a merge of main and the user's commit", () => {
  const { worktree, pushed, usersClone, userPushes } = finishedCard();
  git(usersClone, 'checkout', '-q', 'main');
  const newestMain = commitFiles(usersClone, { 'theirs.txt': 'theirs\n' });
  git(usersClone, 'push', '-q', 'origin', 'main');
  git(usersClone, 'checkout', '-q', worktree.branch);
  git(usersClone, 'merge', '-q', '--no-ff', '-m', 'merge main', 'main');
  const merge = git(usersClone, 'rev-parse', 'HEAD');
  const usersCommit = commitFiles(usersClone, { 'user.txt': 'by the user\n' });
  userPushes();
  assert.equal(worktree.takeFromGithub(), null);
  assert.equal(worktree.head(), usersCommit);
  assert.equal(git(worktree.path, 'rev-parse', 'HEAD^', 'HEAD^^1', 'HEAD^^2'), `${merge}\n${pushed}\n${newestMain}`);
  assert.equal(readFileSync(join(worktree.path, 'user.txt'), 'utf8'), 'by the user\n');
  assert.equal(worktree.isOnBranch(), true);
  assert.equal(status(worktree.path), '');
});

test('a worktree that has all that GitHub has stays as it is, also with commits that GitHub lacks', () => {
  const card = finishedCard();
  assert.equal(card.worktree.takeFromGithub(), null);
  assertLeftAsItWas(card, card.pushed);
  const newer = commitFiles(card.worktree.path, { 'newer.txt': 'not pushed yet\n' });
  assert.equal(card.worktree.takeFromGithub(), null);
  assertLeftAsItWas(card, newer);
});

test('two branches that each have commits the other lacks are not joined, and nothing changes', () => {
  const eachHasItsOwn = {
    'a commit on both sides': ({ worktree, usersClone, userPushes }) => {
      commitFiles(worktree.path, { 'newer.txt': 'not pushed yet\n' });
      commitFiles(usersClone, { 'user.txt': 'by the user\n' });
      userPushes();
    },
    'a branch the user rebased': ({ usersClone, userPushes, pushFiles, worktree }) => {
      git(usersClone, 'checkout', '-q', 'main');
      pushFiles({ 'theirs.txt': 'theirs\n' });
      git(usersClone, 'checkout', '-q', worktree.branch);
      git(usersClone, 'rebase', '-q', 'main');
      userPushes('--force');
    },
    'a branch the user began anew': ({ usersClone, userPushes }) => {
      const tree = git(usersClone, 'rev-parse', 'HEAD^{tree}');
      git(usersClone, 'reset', '-q', '--hard', git(usersClone, 'commit-tree', tree, '-m', 'no parent'));
      userPushes('--force');
    },
  };
  for (const [name, change] of Object.entries(eachHasItsOwn)) {
    const card = finishedCard();
    change(card);
    const head = card.worktree.head();
    assert.deepEqual(
      card.worktree.takeFromGithub(),
      {
        cannot: `The branch ${card.worktree.branch} on GitHub and temper's own copy of it each have commits that the other lacks.`,
        isBranchGone: false,
      },
      name,
    );
    assertLeftAsItWas(card, head);
  }
});

test('a branch that is gone from GitHub cannot be taken from there', () => {
  const card = finishedCard();
  card.userPushes('--delete');
  assert.deepEqual(card.worktree.takeFromGithub(), {
    cannot: `The branch ${card.worktree.branch} is no longer on GitHub.`,
    isBranchGone: true,
  });
  assertLeftAsItWas(card, card.pushed);
});

test('nothing is taken from GitHub over uncommitted changes, which are named, apart from .scratch/', () => {
  const { worktree, pushed, usersClone, userPushes } = finishedCard();
  const usersCommit = commitFiles(usersClone, { 'user.txt': 'by the user\n' });
  userPushes();
  write(worktree.path, { 'README.md': 'changed\n', 'new.txt': 'new\n', '.scratch/log.txt': 'log\n' });
  assert.deepEqual(worktree.takeFromGithub(), {
    cannot: "These files in the card's worktree are changed but not committed:\n```text\nREADME.md\nnew.txt\n```",
    isBranchGone: false,
  });
  assert.equal(worktree.head(), pushed);
  assert.equal(readFileSync(join(worktree.path, 'README.md'), 'utf8'), 'changed\n');
  git(worktree.path, 'checkout', '-q', '--', 'README.md');
  rmSync(join(worktree.path, 'new.txt'));
  assert.equal(worktree.takeFromGithub(), null);
  assert.equal(worktree.head(), usersCommit);
});

test('GitHub that cannot be reached is thrown, and the next try takes the branch', () => {
  const card = finishedCard();
  const usersCommit = commitFiles(card.usersClone, { 'user.txt': 'by the user\n' });
  card.userPushes();
  const away = `${card.host.remote}.away`;
  renameSync(card.host.remote, away);
  assert.throws(() => card.worktree.takeFromGithub(), { name: 'HostError', kind: 'transient' });
  assertLeftAsItWas(card, card.pushed);
  renameSync(away, card.host.remote);
  assert.equal(card.worktree.takeFromGithub(), null);
  assertLeftAsItWas(card, usersCommit);
});

test('taking the newest branch from GitHub runs no program that a nested repo names', () => {
  const { base, clone, worktree, usersClone, userPushes } = finishedCard();
  const { program, ran } = plantedProgram(base);
  const usersCommit = commitFiles(usersClone, { 'user.txt': 'by the user\n' });
  userPushes();
  plantNestedRepo(worktree.path, '.scratch/nested', program);
  recurseIntoNestedRepos(clone, '.scratch/nested');
  assert.equal(worktree.takeFromGithub(), null);
  assert.equal(worktree.head(), usersCommit);
  assert.equal(ran(), false);
});

test("clearing .scratch/ puts back main's own files there, and does nothing when none differ", () => {
  const files = { 'README.md': '# r\n', '.scratch/spec.md': 'spec\n', '.scratch/old.md': 'old\n' };
  const { clone, worktree, pushFiles } = cardAtWork({ files });
  const start = worktree.head();
  worktree.clearScratch();
  assert.equal(worktree.head(), start);
  git(worktree.path, 'rm', '-q', '.scratch/old.md');
  commitFiles(worktree.path, { '.scratch/spec.md': 'changed\n', '.scratch/mine.md': 'mine\n', 'a.txt': 'a\n' });
  pushFiles({ '.scratch/later.md': 'not merged yet\n' });
  worktree.clearScratch();
  assert.equal(git(worktree.path, 'diff', '--name-only', start, 'HEAD'), 'a.txt');
  assert.equal(readFileSync(join(worktree.path, '.scratch/spec.md'), 'utf8'), 'changed\n');
  assert.equal(existsSync(join(worktree.path, '.scratch/mine.md')), true);
  commitFiles(worktree.path, { '.scratch/more.md': 'more\n' });
  for (const ref of ['refs/heads/main', 'refs/remotes/origin/main']) git(clone, 'update-ref', ref, worktree.head());
  worktree.clearScratch();
  assert.equal(worktree.read('.scratch/more.md'), null, "the clone's own refs, which a role can move, are not used");
});

test('clearing .scratch/ keeps its files on disk and in history, out of HEAD, once', () => {
  const { worktree } = cardAtWork();
  worktree.commitNote(INVOCATION);
  const withNote = worktree.head();
  write(worktree.path, { [NOTE_PATH]: 'changed since\n', 'left.txt': 'left\n' });
  git(worktree.path, 'add', '-A');
  worktree.clearScratch();
  const cleared = worktree.head();
  assert.deepEqual(worktree.filesAt('HEAD'), new Set(['README.md']));
  assert.equal(readFileSync(join(worktree.path, NOTE_PATH), 'utf8'), 'changed since\n');
  assert.match(git(worktree.path, 'show', `${withNote}:${NOTE_PATH}`), /^WIP saved:/);
  assert.deepEqual(worktree.changedFiles(), ['left.txt']);
  worktree.clearScratch();
  assert.equal(worktree.head(), cleared);
});

test('unfinished work is saved in one commit as the user, with new, changed, staged and deleted files', () => {
  const { worktree } = cardAtWork({ files: { '.gitignore': '*.log\n', 'gone.txt': 'x\n', 'edited.txt': 'x\n' } });
  write(worktree.path, {
    'edited.txt': 'mine\n', 'staged.txt': 's\n', 'a [1]*.txt': 'odd\n', 'run.log': 'ignored\n', '.scratch/draft.md': 'draft\n',
  });
  rmSync(join(worktree.path, 'gone.txt'));
  git(worktree.path, 'add', 'staged.txt');
  const saved = worktree.saveUnfinished('the Engineer (task 1)', null);
  assert.equal(saved, worktree.head());
  assert.deepEqual(subjects(worktree.path), ['chore(KAN-12): save the unfinished work of the Engineer (task 1)']);
  assert.equal(git(worktree.path, 'log', '-1', '--format=%an <%ae>'), 'The user <user@example.com>');
  assert.deepEqual(git(worktree.path, 'show', '--format=', '--name-status', 'HEAD').split('\n'), [
    'A\ta [1]*.txt', 'M\tedited.txt', 'D\tgone.txt', 'A\tstaged.txt',
  ]);
  assert.deepEqual(worktree.changedFiles(), []);
});

test('with nothing unfinished there is no commit, also when a staged change was undone on disk', () => {
  const { worktree } = cardAtWork();
  const before = worktree.head();
  assert.equal(worktree.saveUnfinished('the Engineer (task 1)', null), null);
  write(worktree.path, { 'README.md': 'staged\n' });
  git(worktree.path, 'add', 'README.md');
  write(worktree.path, { 'README.md': '# a repo\n' });
  assert.equal(worktree.saveUnfinished('the Engineer (task 1)', null), null);
  assert.equal(worktree.head(), before);
  assert.deepEqual(worktree.changedFiles(), []);
});

const MARKED = '<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> origin/main\n';

const markedWith = (size) => MARKED.replace(/([<=>])\1{6}/g, (marker) => marker[0].repeat(size));
const markerSize = (size) => ({ '.gitattributes': size === null ? '' : `*.md conflict-marker-size=${size}\n` });

// Main and the card both changed the README. `mainFiles` come in with the merge.
function mergeInConflict({ files, myFiles = {}, mainFiles = {}, marked = MARKED } = {}) {
  const repo = cardAtWork({ files: { 'README.md': '# a repo\n', ...files } });
  const { host, clone, worktree, pushFiles } = repo;
  const mine = commitFiles(worktree.path, { 'README.md': 'mine\n', ...myFiles });
  const newest = pushFiles({ 'README.md': 'theirs\n', ...mainFiles });
  host.fetch();
  host.fetchInto(clone);
  return {
    ...repo, mine, newest,
    merge() {
      assert.throws(() => git(worktree.path, 'merge', '-q', 'origin/main'));
      assert.equal(readFileSync(join(worktree.path, 'README.md'), 'utf8'), marked);
    },
  };
}

for (const [atStart, mine, theirs, written] of [
  [3, 3, 3, 3], [12, 12, 12, 12],
  [7, 7, 12, 7], [7, 12, 7, 12], [12, 12, 7, 12], [12, 7, 12, 7], [10, 10, 12, 10], [10, 12, 10, 12],
  [3, 3, 12, 3], [3, 12, 3, 12], [12, 12, 3, 12], [12, 3, 12, 3],
  [null, null, 12, 7], [null, 12, null, 12], [null, null, 3, 7], [null, 3, null, 3],
  [12, 12, null, 12], [12, null, 12, 7], [3, 3, null, 3], [3, null, 3, 7],
]) {
  const sizes = `${atStart ?? 'none'} at the start, ${mine ?? 'none'} on the branch, ${theirs ?? 'none'} on main`;
  test(`staged markers are still a conflict, whatever size the repo asks for: ${sizes}`, () => {
    const { worktree, mine: before, merge } = mergeInConflict({
      files: markerSize(atStart), myFiles: markerSize(mine), mainFiles: markerSize(theirs), marked: markedWith(written),
    });
    merge();
    git(worktree.path, 'add', 'README.md');
    assertTakenBack(worktree, before);
  });
}

function assertTakenBack(worktree, before) {
  worktree.undoConflict();
  assert.equal(worktree.head(), before);
  assert.equal(worktree.readOnDisk('README.md'), 'mine\n');
  assert.deepEqual(worktree.changedFiles(), []);
}

for (const [what, mainFiles] of [['in conflict too', markerSize(12)], ['edited after the merge', {}]]) {
  test(`staged markers are still a conflict with a .gitattributes that was ${what}`, () => {
    const options = { files: markerSize(5), myFiles: markerSize(3), mainFiles, marked: markedWith(3) };
    const { worktree, mine, merge } = mergeInConflict(options);
    merge();
    write(worktree.path, markerSize(12));
    git(worktree.path, 'add', '.gitattributes', 'README.md');
    assertTakenBack(worktree, mine);
  });
}

for (const [what, marked, writeAgain] of [
  ['git merge', markedWith(3), () => {}],
  ['git checkout --conflict', '<<< ours\nmine\n===\ntheirs\n>>> theirs\n',
    ({ path }) => git(path, 'checkout', '-q', '--conflict=merge', '--', 'README.md')],
]) {
  test(`staged markers of ${what} without the line between the two sides are still a conflict`, () => {
    const { worktree, mine, merge } = mergeInConflict({ files: markerSize(3), marked: markedWith(3) });
    merge();
    writeAgain(worktree);
    assert.equal(worktree.readOnDisk('README.md'), marked);
    solveWithoutCommit(worktree, marked.replace('===\n', ''));
    write(worktree.path, markerSize(12));
    git(worktree.path, 'add', '.gitattributes');
    assertTakenBack(worktree, mine);
  });
}

test('staged markers are still a conflict in a file that each side gave another name', () => {
  const lines = (changed) => `${'same\n'.repeat(20)}${changed}\n${'same\n'.repeat(20)}`;
  const { host, clone, worktree, pushFiles } = cardAtWork({
    files: { '.gitattributes': 'old.md conflict-marker-size=3\n', 'old.md': lines('start') },
  });
  const { path } = worktree;
  git(path, 'mv', 'old.md', 'mine.txt');
  const mine = commitFiles(path, { 'mine.txt': lines('mine') });
  git(path, 'checkout', '-q', '--detach', 'origin/main');
  git(path, 'mv', 'old.md', 'theirs.txt');
  commitFiles(path, { 'theirs.txt': lines('theirs') });
  git(path, 'push', '-q', host.remote, 'HEAD:refs/heads/main');
  git(path, 'checkout', '-q', worktree.branch);
  host.fetch();
  host.fetchInto(clone);
  assert.throws(() => git(path, 'merge', '-q', 'origin/main'));
  assert.match(readFileSync(join(path, 'mine.txt'), 'utf8'), /^<<<< HEAD:mine\.txt$/m);
  git(path, 'add', '-A');
  worktree.undoConflict();
  assert.equal(worktree.head(), mine);
  assert.deepEqual(worktree.changedFiles(), []);
});

test('staged markers are still a conflict in a file that is not UTF-8', () => {
  const utf16 = (text) => Buffer.from(`\ufeff${text}`, 'utf16le');
  const { worktree } = cardAtWork();
  write(worktree.path, { 'a.txt': utf16(MARKED) });
  git(worktree.path, 'add', 'a.txt');
  assert.throws(() => worktree.undoConflict(), /MERGE_HEAD missing/);
});

test('a file too large to look for markers in is not taken for solved', () => {
  const { worktree } = cardAtWork();
  write(worktree.path, { 'large.txt': MARKED });
  truncateSync(join(worktree.path, 'large.txt'), 600 * 1024 * 1024);
  assert.throws(() => worktree.undoConflict(), /large\.txt is too large/);
});

// Compressed data has such lines by chance.
const BINARY = Buffer.from('\0\x01\x02\n< \x03\n=\n> \x04\n', 'latin1');

test('a binary file with lines like short markers is no conflict, and is saved', () => {
  const { worktree } = cardAtWork();
  write(worktree.path, { 'photo.heic': BINARY });
  worktree.undoConflict();
  worktree.saveUnfinished('the Engineer (task 1)', null);
  assert.deepEqual(readFileSync(join(worktree.path, 'photo.heic')), BINARY);
  assert.deepEqual([...worktree.filesAt('HEAD')], ['README.md', 'photo.heic']);
});

test('a merge that is solved stays solved when main brings a binary file with lines like short markers', () => {
  const { worktree, newest, merge } = mergeInConflict({ mainFiles: { 'photo.heic': BINARY } });
  merge();
  solveWithoutCommit(worktree, 'both\n');
  worktree.undoConflict();
  worktree.saveUnfinished('the Engineer (task 1)', null);
  assert.equal(worktree.baseInBranch(), newest);
  assert.equal(worktree.read('README.md'), 'both\n');
});

const SCRATCH_FILE = '.scratch/x.md';

function scratchFileInConflict() {
  const repo = mergeInConflict({
    files: { [SCRATCH_FILE]: 'start\n' },
    myFiles: { [SCRATCH_FILE]: 'mine\n' },
    mainFiles: { [SCRATCH_FILE]: 'theirs\n' },
  });
  const { worktree, merge } = repo;
  merge();
  assert.equal(worktree.readOnDisk(SCRATCH_FILE), MARKED);
  solveWithoutCommit(worktree, 'both\n');
  return repo;
}

for (const [what, leave] of [
  ['left in conflict', () => {}],
  ['staged with its markers', ({ path }) => git(path, 'add', '-f', SCRATCH_FILE)],
]) {
  test(`a merge with a .scratch/ file ${what} is taken back`, () => {
    const { worktree, mine } = scratchFileInConflict();
    leave(worktree);
    assertTakenBack(worktree, mine);
    assert.equal(worktree.saveUnfinished('the Engineer (task 1)', null), null);
    assert.equal(worktree.read(SCRATCH_FILE), 'mine\n');
  });
}

test('a .scratch/ file staged with its markers and solved on disk only is not saved, and git says why', () => {
  const { worktree } = scratchFileInConflict();
  git(worktree.path, 'add', '-f', SCRATCH_FILE);
  write(worktree.path, { [SCRATCH_FILE]: 'both\n' });
  assert.throws(() => worktree.undoConflict(), /\.scratch\/x\.md' not uptodate/);
  assert.equal(worktree.readOnDisk(SCRATCH_FILE), 'both\n');
});

test("a role's note in .scratch/ that quotes a conflict is none when no merge is under way, also when staged", () => {
  const { worktree } = cardAtWork();
  write(worktree.path, { '.scratch/plan.md': MARKED, '.scratch/staged.md': MARKED });
  git(worktree.path, 'add', '-f', '.scratch/staged.md');
  worktree.undoConflict();
  assert.equal(worktree.readOnDisk('.scratch/staged.md'), MARKED);
});

test("a role's note in .scratch/ that quotes a conflict and is not staged leaves a solved merge as it is", () => {
  const { worktree, newest, merge } = mergeInConflict();
  merge();
  solveWithoutCommit(worktree, 'both\n');
  write(worktree.path, { '.scratch/plan.md': MARKED });
  worktree.undoConflict();
  worktree.saveUnfinished('the Engineer (task 1)', null);
  assert.equal(worktree.baseInBranch(), newest);
});

test('short markers with the line ends of Windows and no line between the two sides are still a conflict', () => {
  const { worktree } = cardAtWork();
  write(worktree.path, { 'a.txt': '<<< HEAD\r\nmine\r\ntheirs\r\n>>> origin/main\r\n' });
  assert.throws(() => worktree.undoConflict(), /MERGE_HEAD missing/);
});

test('text that only looks like conflict markers is no conflict', () => {
  const { worktree } = cardAtWork();
  write(worktree.path, {
    'diff.txt': '1c1\n< a\n---\n> b\n',
    'closed-first.txt': '>>>>>>> b\n=======\n<<<<<<< a\n',
    'sizes.txt': '<<< a\n=====\n>>>> b\n',
    'prose.txt': '< HEAD of the list\n> quote\n',
  });
  worktree.undoConflict();
  assert.deepEqual(worktree.changedFiles(), ['closed-first.txt', 'diff.txt', 'prose.txt', 'sizes.txt']);
});

test('conflict markers are looked for in a large file without holding up the watcher', () => {
  const { worktree } = cardAtWork();
  const ofTwoMegabytes = (piece) => piece.repeat(2_000_000 / piece.length);
  for (const text of [
    ofTwoMegabytes('< a\n'), ofTwoMegabytes('> b\n'), ofTwoMegabytes('> b\n') + ofTwoMegabytes('< a\n'),
    ofTwoMegabytes('<'), ofTwoMegabytes(`${'<'.repeat(999)}\n`), ofTwoMegabytes('< a > b '),
  ]) {
    write(worktree.path, { 'large.txt': text });
    const start = performance.now();
    worktree.undoConflict();
    const seconds = (performance.now() - start) / 1000;
    assert.ok(seconds < 10, `${JSON.stringify(text.slice(0, 8))}… took ${seconds.toFixed(1)} s`);
  }
});

test('a merge that is solved but not committed is saved as a merge, so that main still counts as merged', () => {
  const { worktree, newest, merge } = mergeInConflict();
  merge();
  solveWithoutCommit(worktree, 'both\n=======\n');
  worktree.undoConflict();
  worktree.saveUnfinished('the Engineer (task 1)', null);
  assert.equal(worktree.baseInBranch(), newest);
  assert.equal(worktree.read('README.md'), 'both\n=======\n');
  assert.deepEqual(worktree.changedFiles(), []);
});

function solveWithoutCommit(worktree, text) {
  write(worktree.path, { 'README.md': text });
  git(worktree.path, 'add', 'README.md');
}

for (const [what, leave, files] of [
  ['in conflict', () => {}],
  ['staged with its markers', ({ worktree }) => git(worktree.path, 'add', 'README.md')],
  ['staged with its markers, and git takes it for binary', ({ worktree }) => git(worktree.path, 'add', 'README.md'),
    { '.gitattributes': 'README.md -diff\n' }],
]) {
  test(`a merge with a file still ${what} is taken back, and the other unfinished files stay`, () => {
    const repo = mergeInConflict({ files, mainFiles: { 'theirs.txt': 'theirs\n' } });
    const { worktree, mine, merge } = repo;
    write(worktree.path, { 'left.txt': 'left\n' });
    merge();
    leave(repo);
    worktree.undoConflict();
    assert.equal(worktree.head(), mine);
    assert.equal(worktree.readOnDisk('README.md'), 'mine\n');
    assert.deepEqual(worktree.changedFiles(), ['left.txt']);
    merge();
  });
}

test('a conflict that is no merge is not taken back, and that is said', () => {
  const { worktree } = cardAtWork({ files: { 'a.txt': 'a\n' } });
  write(worktree.path, { 'a.txt': MARKED });
  git(worktree.path, 'add', 'a.txt');
  assert.throws(() => worktree.undoConflict(), /MERGE_HEAD missing/);
  assert.deepEqual(worktree.changedFiles(), ['a.txt']);
});

test('markers in a file that was there before the merge are still a conflict after it is taken back', () => {
  const { worktree, merge } = mergeInConflict();
  write(worktree.path, { 'left.txt': MARKED });
  merge();
  assert.throws(() => worktree.undoConflict(), /still have conflict markers: left\.txt/);
});

test('the tip is the newest commit of the branch, also when the worktree is elsewhere or gone', () => {
  const { worktree } = cardAtWork();
  const newest = commitFiles(worktree.path, { 'a.txt': 'a\n' });
  git(worktree.path, 'checkout', '-q', '--detach', 'HEAD~1');
  assert.equal(worktree.tip(), newest);
  rmSync(worktree.path, { recursive: true });
  assert.equal(worktree.tip(), newest);
});

test('code has changed between two commits only when a file outside .scratch/ differs', () => {
  const { worktree } = cardAtWork();
  const start = worktree.head();
  const noted = commitFiles(worktree.path, { '.scratch/x.md': 'x\n' });
  const changed = commitFiles(worktree.path, { 'a.txt': 'a\n' });
  assert.deepEqual([worktree.isCodeChanged(start, noted), worktree.isCodeChanged(noted, changed)], [false, true]);
});

test('a draft in .scratch/ is saved with the other files in one commit, though git ignores it, and alone among its neighbours', () => {
  const { worktree } = cardAtWork({ files: { '.gitignore': '.scratch/\n' } });
  const draft = `.scratch/${SLUG}/plan.md`;
  write(worktree.path, { [draft]: 'a draft\n', [`.scratch/${SLUG}/other.md`]: 'x\n', 'left.txt': 'left\n' });
  assert.equal(worktree.saveUnfinished('the Tech lead', draft), worktree.head());
  assert.deepEqual(git(worktree.path, 'show', '--format=', '--name-only', 'HEAD').split('\n'), [draft, 'left.txt']);
  assert.equal(subjects(worktree.path).length, 1);
});

test('more file names than fit in one command are saved', () => {
  const { worktree } = cardAtWork();
  const folder = Array.from({ length: 3 }, () => 'long'.repeat(50)).join('/');
  const files = Object.fromEntries(Array.from({ length: 4_000 }, (_, n) => [`${folder}/${n}.txt`, '']));
  assert.ok(Object.keys(files).join(' ').length > 2 * 1024 * 1024);
  write(worktree.path, files);
  worktree.deleteHalfWritten();
  assert.notEqual(worktree.saveUnfinished('the Engineer (task 1)', null), null);
  assert.deepEqual(worktree.changedFiles(), []);
});

test('a tracked folder replaced by a link is not saved, and the reason names its file', () => {
  const { base, worktree } = cardAtWork({ files: { 'docs/a.md': 'a\n' } });
  const before = worktree.head();
  renameSync(join(worktree.path, 'docs'), join(base, 'moved'));
  symlinkSync(join(base, 'moved'), join(worktree.path, 'docs'));
  assert.throws(() => worktree.saveUnfinished('the Engineer (task 1)', null), (err) => {
    assert.equal(reasonOf(err, { secrets: () => [] }), "error: 'docs/a.md' is beyond a symbolic link");
    return true;
  });
  assert.equal(worktree.head(), before);
});

test('a new nested repo is not saved, and the card says that it is not committed', () => {
  const { worktree } = cardAtWork();
  const before = worktree.head();
  makeRepo(join(worktree.path, 'nested'), { files: { 'a.txt': 'a\n' } });
  assert.equal(worktree.saveUnfinished('the Engineer (task 1)', null), null);
  assert.equal(worktree.head(), before);
  assert.equal(
    worktreeProblem(worktree, 'the Engineer (task 1)'),
    'After the Engineer (task 1), these files are changed but not committed:\n```text\nnested/\n```',
  );
});

test('a nested repo with a new commit is saved as that commit, and no program that it names runs', () => {
  const { base, worktree } = cardAtWork();
  const { program, ran } = plantedProgram(base);
  const nested = plantNestedRepo(worktree.path, 'nested', program);
  git(worktree.path, 'commit', '-q', '-m', 'add it');
  const moved = git(nested, 'commit-tree', '-m', 'moved', 'HEAD^{tree}');
  git(nested, 'update-ref', 'HEAD', moved);
  assert.deepEqual(worktree.changedFiles(), ['nested']);
  assert.notEqual(worktree.saveUnfinished('the Engineer (task 1)', null), null);
  assert.equal(git(worktree.path, 'rev-parse', 'HEAD:nested'), moved);
  assert.equal(ran(), false);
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
  write(worktree.path, { 'left.txt': 'left\n' });
  assert.notEqual(worktree.saveUnfinished('QA', null), null);
  assert.equal(subjects(worktree.path).length, 4);
  assert.equal(existsSync(join(worktree.path, 'hook-ran')), false);
});

test('a lock that a killed git command left is removed, and the work can be saved', () => {
  const { worktree } = cardAtWork();
  worktree.removeIndexLock();
  write(worktree.path, { 'left.txt': 'left\n' });
  writeFileSync(git(worktree.path, 'rev-parse', '--path-format=absolute', '--git-path', 'index.lock'), '');
  assert.throws(() => worktree.saveUnfinished('the Engineer (task 1)', null), /index\.lock/);
  worktree.removeIndexLock();
  assert.notEqual(worktree.saveUnfinished('the Engineer (task 1)', null), null);
});

const HALF_WRITTEN = 'lib/new.ts.tmp.39930.3c31d88ea228';

test('a file that Claude Code left half written is deleted, and the other unfinished files are saved', () => {
  const { worktree } = cardAtWork();
  write(worktree.path, { [HALF_WRITTEN]: 'half', 'left.txt': 'left\n' });
  worktree.deleteHalfWritten();
  worktree.saveUnfinished('the Engineer (task 1)', null);
  assert.equal(existsSync(join(worktree.path, HALF_WRITTEN)), false);
  assert.deepEqual(git(worktree.path, 'show', '--format=', '--name-only', 'HEAD').split('\n'), ['left.txt']);
});

test('a half-written file is deleted too in a repo whose git looks into nested repos, and runs nothing of theirs', () => {
  const { base, clone, worktree } = cardAtWork();
  const { program, ran } = plantedProgram(base);
  plantNestedRepo(worktree.path, 'nested', program);
  commitFiles(worktree.path, { '.gitmodules': '[submodule "nested"]\n path=nested\n url=x\n' });
  recurseIntoNestedRepos(clone, 'nested');
  write(worktree.path, { [HALF_WRITTEN]: 'half' });
  rmSync(`${program}.calls`, { force: true });
  worktree.deleteHalfWritten();
  assert.equal(existsSync(join(worktree.path, HALF_WRITTEN)), false);
  assert.equal(ran(), false);
});

for (const [what, plant, file = HALF_WRITTEN] of [
  ['is tracked', (folder, name) => commitFiles(folder, { [name]: 'mine' })],
  ['is staged', (folder, name) => {
    write(folder, { [name]: 'mine' });
    git(folder, 'add', name);
  }],
  ['is in the last commit, and was only taken out of the index', (folder, name) => {
    commitFiles(folder, { [name]: 'mine' });
    git(folder, 'rm', '-q', '--cached', name);
  }],
  ['is named in a new file that is not committed', (folder, name) =>
    write(folder, { [name]: 'mine', 'list.txt': 'see new.ts.tmp.39930.3c31d88ea228\n' })],
  ['is named in the design', (folder, name) => {
    commitFiles(folder, { [`.scratch/${SLUG}/design.md`]: `- ${name} — new — a sample\n` });
    write(folder, { [name]: 'mine' });
  }],
  ['is named in a draft of the plan that git ignores', (folder, name) => {
    commitFiles(folder, { '.gitignore': '.scratch/\n' });
    write(folder, { [name]: 'mine', [`.scratch/${SLUG}/plan.md`]: `- Files: ${name}\n` });
  }],
  ['is named in a file that cannot be read', (folder, name) => {
    write(folder, { [name]: 'mine', 'secret.txt': `${name}\n` });
    chmodSync(join(folder, 'secret.txt'), 0o000);
  }],
  ['is named only in text that is staged', (folder, name) => {
    write(folder, { [name]: 'mine', 'list.txt': `${name}\n` });
    git(folder, 'add', 'list.txt');
    write(folder, { 'list.txt': 'changed since\n' });
  }],
  ['is named in a new nested repo', (folder, name) => {
    write(folder, { [name]: 'mine' });
    makeRepo(join(folder, 'nested'), { files: { 'list.txt': `${name}\n` } });
  }],
  ['is named in a submodule', (folder, name) => {
    write(folder, { [name]: 'mine' });
    const nested = makeRepo(join(folder, 'nested'), { files: { 'list.txt': `${name}\n` } });
    git(folder, 'update-index', '--add', '--cacheinfo', `160000,${git(nested, 'rev-parse', 'HEAD')},nested`);
  }],
  ['is what a link leads to', (folder, name) => {
    write(folder, { [name]: 'mine' });
    symlinkSync(name, join(folder, 'latest'));
  }],
  ['has 11 digits at its end', (folder, name) => write(folder, { [name]: 'mine' }), 'new.ts.tmp.39930.3c31d88ea22'],
  ['has 13 digits at its end', (folder, name) => write(folder, { [name]: 'mine' }), 'new.ts.tmp.39930.3c31d88ea2280'],
  ['has no number of a process', (folder, name) => write(folder, { [name]: 'mine' }), 'new.ts.tmp.x.3c31d88ea228'],
  ['has more after its name', (folder, name) => write(folder, { [name]: 'mine' }), `${HALF_WRITTEN}.ts`],
  ['is in .scratch/', (folder, name) => write(folder, { [name]: 'mine' }), '.scratch/new.md.tmp.39930.3c31d88ea228'],
]) {
  test(`a file that looks half written stays when it ${what}`, () => {
    const { worktree } = cardAtWork();
    plant(worktree.path, file);
    worktree.deleteHalfWritten();
    assert.equal(readFileSync(join(worktree.path, file), 'utf8'), 'mine');
  });
}

// In a process of its own, as a search that never ends would hold up every other test.
function foundWithin(seconds, folder) {
  const code = `import { halfWrittenFiles } from ${JSON.stringify(new URL('../lib/team/half-written.ts', import.meta.url).href)};
console.log(JSON.stringify(halfWrittenFiles(${JSON.stringify(folder)}, '.scratch')));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: seconds * 1000 }));
}

test('a half-written file is deleted soon beside packages that link to each other in a circle', () => {
  const { worktree } = cardAtWork();
  const packages = ['one', 'two', 'three'];
  write(worktree.path, { [HALF_WRITTEN]: 'half' });
  for (const name of packages) {
    const links = join(worktree.path, 'packages', name, 'node_modules');
    mkdirSync(links, { recursive: true });
    for (const other of packages.filter((one) => one !== name)) symlinkSync(join('..', '..', other), join(links, other));
  }
  assert.deepEqual(foundWithin(15, worktree.path), [HALF_WRITTEN]);
  worktree.deleteHalfWritten();
  assert.equal(existsSync(join(worktree.path, HALF_WRITTEN)), false);
});

test('two half-written files are deleted together, and both stay when one of them is named', () => {
  const { worktree } = cardAtWork();
  const other = 'lib/other.ts.tmp.39930.71cfbaff5726';
  const areThere = () => [HALF_WRITTEN, other].map((file) => existsSync(join(worktree.path, file)));
  write(worktree.path, { [HALF_WRITTEN]: 'half', [other]: 'half', 'list.txt': `${other}\n` });
  worktree.deleteHalfWritten();
  assert.deepEqual(areThere(), [true, true]);
  rmSync(join(worktree.path, 'list.txt'));
  worktree.deleteHalfWritten();
  assert.deepEqual(areThere(), [false, false]);
});

test('a link or a repo with the name of a half-written file stays, and so does what it leads to', () => {
  const { base, worktree } = cardAtWork();
  write(base, { 'theirs.txt': 'theirs' });
  const link = 'link.ts.tmp.39930.3c31d88ea228';
  const nested = 'nested.tmp.39930.3c31d88ea228';
  symlinkSync(join(base, 'theirs.txt'), join(worktree.path, link));
  makeRepo(join(worktree.path, nested), { files: { 'a.txt': 'a\n' } });
  worktree.deleteHalfWritten();
  assert.equal(readFileSync(join(worktree.path, link), 'utf8'), 'theirs');
  assert.equal(existsSync(join(worktree.path, nested, 'a.txt')), true);
});

const OPERATIONS = {
  head: (worktree) => worktree.head(),
  isOnBranch: (worktree) => worktree.isOnBranch(),
  changedFiles: (worktree) => worktree.changedFiles(),
  commitNote: (worktree) => worktree.commitNote(INVOCATION),
  mergeBase: (worktree) => worktree.mergeBase(),
  takeFromGithub: (worktree) => worktree.takeFromGithub(),
  clearScratch: (worktree) => worktree.clearScratch(),
  undoFiles: (worktree) => worktree.undoFiles([], 'HEAD', 'undo nothing'),
  isCodeChanged: (worktree) => worktree.isCodeChanged('HEAD', 'HEAD'),
  removeIndexLock: (worktree) => worktree.removeIndexLock(),
  deleteHalfWritten: (worktree) => worktree.deleteHalfWritten(),
  undoConflict: (worktree) => worktree.undoConflict(),
  saveUnfinished: (worktree) => worktree.saveUnfinished('the Engineer (task 1)', null),
  read: (worktree) => worktree.read('README.md'),
  filesAt: (worktree) => worktree.filesAt('HEAD'),
  readOnDisk: (worktree) => worktree.readOnDisk('README.md'),
  lastText: (worktree) => worktree.lastText('README.md', 'HEAD'),
  baseInBranch: (worktree) => worktree.baseInBranch(),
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
  assert.throws(() => existingBranch(ctx, { ticket: 'KAN-12', type: 'story', description: '' }), /git config has filter\.x/);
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
    assert.throws(() => run(worktree), /no longer the git worktree/, name);
  assert.equal(git(clone, 'rev-parse', 'main'), main);
});

test('a worktree whose .git names another repo is refused, and nothing is committed there', () => {
  const pointAt = {
    'the mirror': ({ worktree, host }) => {
      const planted = join(worktree.path, '.scratch', 'planted');
      write(planted, { commondir: `${host.mirror}\n`, HEAD: 'ref: refs/remotes/origin/main\n' });
      write(worktree.path, { '.git': `gitdir: ${planted}\n` });
    },
    'the clone itself': ({ worktree, clone }) => write(worktree.path, { '.git': `gitdir: ${join(clone, '.git')}\n` }),
    'the mirror, in its own git folder': ({ clone, host }) =>
      write(join(clone, '.git', 'worktrees', SLUG), { commondir: `${host.mirror}\n` }),
  };
  for (const [name, plant] of Object.entries(pointAt)) {
    const repo = cardAtWork();
    const { clone, host, worktree } = repo;
    const mains = () => [git(clone, 'rev-parse', 'main'), git(host.mirror, 'rev-parse', 'refs/remotes/origin/main')];
    const before = mains();
    plant(repo);
    for (const run of Object.values(OPERATIONS)) assert.throws(() => run(worktree), /no longer the git worktree/, name);
    assert.deepEqual(mains(), before, name);
  }
});

test("a clone whose .git is another repo's is refused", () => {
  const { base, ctx, clone, host } = cardRepo();
  renameSync(join(clone, '.git'), join(base, 'taken'));
  symlinkSync(host.mirror, join(clone, '.git'));
  assert.throws(() => makeWorktree(ctx, cardNames(CARD)), /\.git of another repo/);
});

test("temper commits on the card's own branch only", () => {
  const { clone, worktree, pushFiles } = cardAtWork();
  commitFiles(worktree.path, { '.scratch/x.md': 'x\n' });
  pushFiles({ 'theirs.txt': 'theirs\n' });
  git(clone, 'checkout', '-q', '--detach');
  git(worktree.path, 'checkout', '-q', 'main');
  const main = git(clone, 'rev-parse', 'main');
  const operations = [
    'commitNote', 'mergeBase', 'takeFromGithub', 'clearScratch', 'removeIndexLock', 'deleteHalfWritten', 'undoConflict',
    'saveUnfinished', 'undoFiles',
  ];
  for (const name of operations)
    assert.throws(() => OPERATIONS[name](worktree), /not on feat\/KAN-12/, name);
  assert.equal(git(clone, 'rev-parse', 'main'), main);
});

test('no operation runs a program that a nested repo names', () => {
  for (const name of ['nested', '.scratch/nested']) {
    for (const inModules of [false, true]) {
      const { base, clone, worktree, pushFiles } = cardAtWork({ files: { 'b.txt': 'old\n' } });
      const { program, ran } = plantedProgram(base);
      const gitFolder = inModules ? join(clone, '.git', 'modules', name) : undefined;
      const nested = plantNestedRepo(worktree.path, name, program, { gitFolder });
      commitFiles(worktree.path, {
        'b.txt': 'mine\n',
        '.gitmodules': `[submodule "${name}"]\n path=${name}\n url=x\n`,
      });
      recurseIntoNestedRepos(clone, name);
      pushFiles({ 'b.txt': 'theirs\n' });
      for (const [operation, run] of Object.entries(OPERATIONS)) {
        run(worktree);
        assert.equal(ran(), false, `${operation}, ${name}, ${gitFolder}`);
      }
      assert.deepEqual(worktree.mergeBase(), { conflicts: ['b.txt'] });
      assert.deepEqual(worktree.changedFiles(), []);
      assert.equal(readFileSync(join(nested, 'a.txt'), 'utf8'), 'new\n');
    }
  }
});

test('taking back a merge runs no program that a nested repo names', () => {
  const { base, clone, worktree, merge } = mergeInConflict();
  const { program, ran } = plantedProgram(base);
  plantNestedRepo(worktree.path, 'nested', program);
  commitFiles(worktree.path, { '.gitmodules': '[submodule "nested"]\n path=nested\n url=x\n' });
  recurseIntoNestedRepos(clone, 'nested');
  merge();
  // The role's own git may have run it.
  rmSync(`${program}.calls`, { force: true });
  worktree.undoConflict();
  assert.equal(ran(), false);
  assert.equal(worktree.readOnDisk('README.md'), 'mine\n');
});

test('undoing files runs no program that a nested repo names, also when that repo is undone itself', () => {
  const { base, clone, worktree } = cardAtWork({ files: { 'b.txt': 'old\n' } });
  const { program, ran } = plantedProgram(base);
  const before = worktree.head();
  plantNestedRepo(worktree.path, 'nested', program);
  commitFiles(worktree.path, { 'b.txt': 'mine\n', '.gitmodules': '[submodule "nested"]\n path=nested\n url=x\n' });
  recurseIntoNestedRepos(clone, 'nested');
  worktree.undoFiles(['b.txt'], before, 'undo b.txt');
  assert.deepEqual([worktree.readOnDisk('b.txt'), ran()], ['old\n', false]);
  worktree.undoFiles(['.gitmodules', 'nested'], before, 'undo the nested repo');
  assert.deepEqual([worktree.isCodeChanged(before, 'HEAD'), ran()], [false, false]);
});

test('merging two versions of a nested repo runs no program that it names for fetching what it lacks', () => {
  const repo = cardRepo();
  const { program, ran } = plantedProgram(repo.base);
  repo.pushNestedRepo('nested', '3'.repeat(40));
  const worktree = makeWorktree(repo.ctx, cardNames(CARD));
  const nested = plantNestedRepo(worktree.path, 'nested', program);
  git(worktree.path, 'update-index', '--cacheinfo', `160000,${'1'.repeat(40)},nested`);
  git(worktree.path, 'commit', '-q', '-m', 'mine');
  repo.pushNestedRepo('nested', '2'.repeat(40));
  git(nested, 'config', 'core.repositoryFormatVersion', '1');
  git(nested, 'config', 'extensions.partialClone', 'origin');
  git(nested, 'config', 'remote.origin.promisor', 'true');
  git(nested, 'config', 'protocol.ext.allow', 'always');
  git(nested, 'config', 'remote.origin.url', `ext::${program} x`);
  assert.equal(ran(), false, 'before the merge');
  assert.deepEqual(worktree.mergeBase(), { conflicts: ['nested'] });
  assert.equal(ran(), false);
});

test('.scratch that is itself a nested repo is cleared, also when .gitmodules says to ignore it', () => {
  const { base, worktree } = cardAtWork();
  const { program, ran } = plantedProgram(base);
  plantNestedRepo(worktree.path, '.scratch', program);
  commitFiles(worktree.path, { '.gitmodules': '[submodule "x"]\n path=.scratch\n url=x\n ignore=all\n' });
  assert.equal(worktree.filesAt('HEAD').has('.scratch'), true);
  worktree.clearScratch();
  assert.equal(worktree.filesAt('HEAD').has('.scratch'), false);
  assert.equal(ran(), false);
});

test('fetching into the clone runs no program that a nested repo of the clone names', () => {
  const { base, ctx, clone, worktree, pushFiles } = cardAtWork();
  const { program, ran } = plantedProgram(base);
  plantNestedRepo(clone, 'nested', program, { gitFolder: join(clone, '.git', 'modules', 'nested') });
  write(clone, { '.gitmodules': '[submodule "nested"]\n path=nested\n url=x\n' });
  recurseIntoNestedRepos(clone, 'nested');
  pushFiles({ 'theirs.txt': 'theirs\n' });
  assert.deepEqual(worktree.mergeBase(), { conflicts: [] });
  makeWorktree(ctx, cardNames({ ticket: 'KAN-13', title: 'x' }));
  assert.equal(ran(), false);
});

const adminOf = (clone) => join(clone, '.git', 'worktrees', SLUG);
const reopened = (t) => {
  const opened = openWorktree(t.ctx, cardNames(CARD));
  assert.ok(!('cannot' in opened), opened.cannot);
  return opened;
};

test('a worktree is opened again as it was, with what is not committed', () => {
  const t = cardAtWork();
  const sha = commitFiles(t.worktree.path, { 'mine.txt': 'mine\n' });
  write(t.worktree.path, { 'half.txt': 'half\n' });
  const opened = reopened(t);
  assert.deepEqual([opened.path, opened.head(), opened.changedFiles()], [t.worktree.path, sha, ['half.txt']]);
});

test('a worktree whose folder is gone is made again from its branch', () => {
  const t = cardAtWork();
  const sha = commitFiles(t.worktree.path, { 'mine.txt': 'mine\n' });
  rmSync(t.worktree.path, { recursive: true });
  const opened = reopened(t);
  assert.deepEqual([opened.path, opened.head(), opened.changedFiles()], [t.worktree.path, sha, []]);
});

test('a worktree that git had not finished is made again, and no file counts as deleted', () => {
  const t = cardAtWork();
  const sha = commitFiles(t.worktree.path, { 'mine.txt': 'mine\n' });
  git(t.clone, 'worktree', 'remove', t.worktree.path);
  git(t.clone, 'worktree', 'add', '-q', '--no-checkout', '--lock', '--reason', 'initializing', t.worktree.path, t.worktree.branch);
  const opened = reopened(t);
  assert.deepEqual([opened.head(), opened.changedFiles(), existsSync(join(adminOf(t.clone), 'locked'))], [sha, [], false]);
});

test('a worktree that the user locked is left alone when its folder is gone', () => {
  const t = cardAtWork();
  git(t.clone, 'worktree', 'lock', t.worktree.path);
  rmSync(t.worktree.path, { recursive: true });
  assert.throws(() => reopened(t), /locked/);
  assert.ok(git(t.clone, 'worktree', 'list').includes(SLUG));
});

test("a branch that only GitHub has is opened from GitHub's newest commit", () => {
  const { ctx, host, pushFiles, clone } = cardRepo();
  const sha = pushFiles({ 'theirs.txt': 'theirs\n' }, 'feat/KAN-12-export-the-list-as-csv');
  host.fetch();
  const opened = reopened({ ctx });
  assert.deepEqual([opened.head(), opened.isOnBranch(), opened.changedFiles()], [sha, true, []]);
  assert.equal(git(clone, 'branch', '--show-current'), 'main');
});

test('a branch that is nowhere is said to be gone', () => {
  const { ctx } = cardRepo();
  assert.deepEqual(openWorktree(ctx, cardNames(CARD)), {
    cannot: 'The branch feat/KAN-12-export-the-list-as-csv is no longer on GitHub.',
    isBranchGone: true,
  });
});

for (const [what, spoil] of [
  ['is a link', ({ base, worktree }) => {
    renameSync(worktree.path, join(base, 'moved'));
    symlinkSync(join(base, 'moved'), worktree.path);
  }],
  ['is on another branch', ({ worktree }) => git(worktree.path, 'checkout', '-q', '-b', 'elsewhere')],
  ['is no worktree', ({ clone, worktree }) => {
    git(clone, 'worktree', 'remove', worktree.path);
    write(worktree.path, { 'left.txt': 'left\n' });
  }],
  ['has lost its .git', ({ worktree }) => rmSync(join(worktree.path, '.git'))],
]) {
  test(`a folder that ${what} is not used, and stays as it is`, () => {
    const t = cardAtWork();
    spoil(t);
    const before = readdirSync(t.worktree.path);
    const { cannot, isBranchGone } = openWorktree(t.ctx, cardNames(CARD));
    assert.ok(cannot?.includes(t.worktree.path), cannot);
    assert.equal(isBranchGone, false);
    assert.deepEqual(readdirSync(t.worktree.path), before);
  });
}

test('a planning file is put back on disk, and committed only when the branch last had another text', () => {
  const { worktree } = cardAtWork();
  const file = `.scratch/${SLUG}/plan.md`;
  commitFiles(worktree.path, { [file]: 'proven\n' });
  worktree.clearScratch();
  const cleared = worktree.head();
  rmSync(join(worktree.path, file), { force: true });
  worktree.putBack(file, 'proven\n');
  assert.deepEqual([worktree.readOnDisk(file), worktree.head()], ['proven\n', cleared]);

  commitFiles(worktree.path, { [file]: 'newer\n' });
  worktree.putBack(file, 'proven\n');
  assert.deepEqual([worktree.readOnDisk(file), worktree.lastText(file, 'HEAD')], ['proven\n', 'proven\n']);
  assert.deepEqual([subjects(worktree.path)[0], status(worktree.path)], [`chore(KAN-12): put ${file} back`, '']);
});

test("a card's branches say where they are, whose reports they hold, and whether anything was done on them", () => {
  const { ctx, clone, host, pushFiles } = cardRepo();
  git(clone, 'branch', 'feat/KAN-12-unused');
  const report = '.scratch/kan-12-built/handoffs/card.architect.r1.a1.md';
  pushFiles({ [report]: 'done\n' }, 'feat/KAN-12-built');
  host.fetch();
  const found = branchesOfCard(ctx, { ticket: 'KAN-12', type: 'story', description: '' }).map(({ names, isInClone, isUnused, has }) => [
    names, isInClone, isUnused, has(`.scratch/${names.slug}/handoffs/`),
  ]);
  assert.deepEqual(found, [
    [{ ticket: 'KAN-12', slug: 'kan-12-unused', branch: 'feat/KAN-12-unused' }, true, true, false],
    [{ ticket: 'KAN-12', slug: 'kan-12-built', branch: 'feat/KAN-12-built' }, false, false, true],
  ]);
});
