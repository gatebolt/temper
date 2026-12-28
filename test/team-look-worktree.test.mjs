import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { makeWorktree } from '../lib/team/card-worktree.ts';
import { makeLookWorktree } from '../lib/team/look-worktree.ts';
import { cardRepo, commitFiles, git, write } from './helpers/card-repo.mjs';
import { sealProcessEnv } from './helpers/hermetic.mjs';

const NOTE = '.scratch/kan-12-export/notes/1.investigator.r1.md';
const REPORT = '.scratch/kan-12-export/handoffs/1.investigator.r1.md';

before(sealProcessEnv);

// A role at work: one commit of its own, and a file it has not committed.
function roleAtWork() {
  const { ctx, clone, base } = cardRepo();
  const role = makeWorktree(ctx, { ticket: 'KAN-12', slug: 'kan-12-export', branch: 'feat/KAN-12-export' });
  const tip = commitFiles(role.path, { 'src/app.js': 'export {};\n' });
  write(role.path, { 'src/draft.js': 'a draft\n' });
  return { ctx, clone, base, role, tip };
}

const stateOf = ({ clone, role }) => ({
  branches: git(clone, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/'),
  worktrees: git(clone, 'worktree', 'list', '--porcelain'),
  status: git(role.path, 'status', '--porcelain', '--untracked-files=all'),
});

test('the worktree of a look has the branch without the uncommitted files of the role', () => {
  const { ctx, clone, tip } = roleAtWork();
  const sessionId = randomUUID();
  const look = makeLookWorktree(ctx, sessionId, tip);
  assert.equal(look.path, join(clone, '.claude', 'worktrees', `look-${sessionId}`));
  assert.equal(git(look.path, 'rev-parse', 'HEAD'), tip);
  assert.equal(git(look.path, 'branch', '--show-current'), '');
  assert.ok(existsSync(join(look.path, 'src', 'app.js')));
  assert.equal(existsSync(join(look.path, 'src', 'draft.js')), false);
});

test('the note is on disk only, and what is read is what the look committed', () => {
  const { ctx, tip } = roleAtWork();
  const look = makeLookWorktree(ctx, randomUUID(), tip);
  look.writeNote(NOTE, 'Quiet session:');
  assert.equal(readFileSync(join(look.path, NOTE), 'utf8'), 'Quiet session:');
  assert.equal(git(look.path, 'rev-parse', 'HEAD'), tip);
  write(look.path, { [REPORT]: 'look: working\n' });
  assert.equal(look.read(REPORT), null);
  commitFiles(look.path, { [REPORT]: 'look: working\n' });
  assert.equal(look.read(REPORT), 'look: working\n');
});

test('a look that made commits and files leaves nothing, and changes nothing of the role', () => {
  const rig = roleAtWork();
  const before = stateOf(rig);
  const look = makeLookWorktree(rig.ctx, randomUUID(), rig.tip);
  commitFiles(look.path, { [REPORT]: 'look: stuck\n' });
  write(look.path, { 'notes.txt': 'a try\n' });
  look.remove();
  assert.equal(existsSync(look.path), false);
  assert.deepEqual(stateOf(rig), before);
});

test('a look is removed too when its folder is gone, or its session broke the .git of it', () => {
  const rig = roleAtWork();
  const before = stateOf(rig);
  for (const breakIt of [
    (folder) => rmSync(folder, { recursive: true }),
    (folder) => writeFileSync(join(folder, '.git'), 'gitdir: /nowhere\n'),
  ]) {
    const look = makeLookWorktree(rig.ctx, randomUUID(), rig.tip);
    breakIt(look.path);
    look.remove();
    assert.equal(existsSync(look.path), false);
    assert.deepEqual(stateOf(rig), before);
  }
});

test('removing a look follows no link', () => {
  const { ctx, base, tip } = roleAtWork();
  const outside = join(base, 'outside');
  write(outside, { file: 'x' });
  const look = makeLookWorktree(ctx, randomUUID(), tip);
  symlinkSync(outside, join(look.path, 'inside'));
  look.remove();
  const replaced = makeLookWorktree(ctx, randomUUID(), tip);
  rmSync(replaced.path, { recursive: true });
  symlinkSync(outside, replaced.path);
  replaced.remove();
  assert.equal(existsSync(replaced.path), false);
  assert.ok(existsSync(join(outside, 'file')));
});

test('a look is not removed through a link in place of the folder of the worktrees', () => {
  const { ctx, clone, base, tip } = roleAtWork();
  const look = makeLookWorktree(ctx, randomUUID(), tip);
  const moved = join(base, 'moved');
  renameSync(join(clone, '.claude', 'worktrees'), moved);
  symlinkSync(moved, join(clone, '.claude', 'worktrees'));
  assert.throws(() => look.remove(), /\.claude\/worktrees is a symlink, not a folder/);
  assert.ok(existsSync(join(look.path, 'src', 'app.js')));
});

test('a worktree that points at another repo is refused before it is read or written', () => {
  const { ctx, clone, tip } = roleAtWork();
  const look = makeLookWorktree(ctx, randomUUID(), tip);
  look.refuseUnsafe();
  writeFileSync(join(look.path, '.git'), `gitdir: ${join(clone, '.git')}\n`);
  for (const use of [() => look.refuseUnsafe(), () => look.read(REPORT), () => look.writeNote(NOTE, 'x')]) {
    assert.throws(use, /is no longer the git worktree that temper made/);
  }
});

test('a look that can not be made leaves nothing', () => {
  const rig = roleAtWork();
  const before = stateOf(rig);
  const sessionId = randomUUID();
  assert.throws(() => makeLookWorktree(rig.ctx, sessionId, 'f'.repeat(40)));
  assert.equal(existsSync(join(rig.clone, '.claude', 'worktrees', `look-${sessionId}`)), false);
  assert.deepEqual(stateOf(rig), before);
});
