import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { cardNames, makeWorktree } from '../lib/team/card-worktree.ts';
import { changedByCardAndBase, changesOfRole, baseChangesNotTaken, ownChanges } from '../lib/team/own-changes.ts';
import { changesBetween } from '../lib/team/worktree-snapshots.ts';
import { cardRepo, commitFiles, git } from './helpers/card-repo.mjs';
import { sealProcessEnv } from './helpers/hermetic.mjs';

const LINES = ['one', 'two', 'three', 'four', 'five'];
const textWith = (changes) => `${LINES.map((line) => changes[line] ?? line).join('\n')}\n`;
const FILES = { 'a.ts': textWith({}), 'b.ts': 'b\n', 'c.ts': 'c\n' };

beforeEach(sealProcessEnv);

function roundAtWork({ earlierWork = {} } = {}) {
  const { ctx, host, clone, pushFiles } = cardRepo({ files: FILES });
  const worktree = makeWorktree(ctx, cardNames({ ticket: 'KAN-12', title: 'Export csv' }));
  if (Object.keys(earlierWork).length > 0) commitFiles(worktree.path, earlierWork);
  const from = worktree.head();
  const atStart = worktree.baseInBranch();
  const pushToMain = (files) => {
    const sha = pushFiles(files);
    host.fetch();
    host.fetchInto(clone);
    return sha;
  };
  const role = (...args) => git(worktree.path, ...args);
  const own = (to = 'HEAD', byOthers = []) =>
    ownChanges(worktree.path, { from, to }, { atStart, now: worktree.baseInBranch() }, byOthers);
  const both = () => changedByCardAndBase(worktree.path, from, { atStart, now: worktree.baseInBranch() });
  return { worktree, from, atStart, pushToMain, role, own, both };
}

test('a file in which the role solved a conflict is its own, and a file that only came in from main is not', () => {
  const { worktree, pushToMain, role, own } = roundAtWork({ earlierWork: { 'a.ts': textWith({ one: 'mine' }) } });
  pushToMain({ 'a.ts': textWith({ one: 'theirs' }), 'b.ts': 'from main\n', 'new.ts': 'from main\n' });
  assert.throws(() => role('merge', '-q', 'origin/main'));
  commitFiles(worktree.path, { 'a.ts': textWith({ one: 'both' }) }, 'solve the conflict');
  assert.deepEqual(own(), [{ file: 'a.ts', status: 'M' }]);
});

test('a file that both the role and main changed is its own, though it merged with no conflict', () => {
  const { worktree, pushToMain, role, own } = roundAtWork();
  pushToMain({ 'a.ts': textWith({ one: 'theirs' }), 'b.ts': 'from main\n' });
  commitFiles(worktree.path, { 'a.ts': textWith({ five: 'mine' }) });
  role('merge', '-q', '--no-edit', 'origin/main');
  assert.deepEqual(own(), [{ file: 'a.ts', status: 'M' }]);
});

test('a change on main counts as not taken when the merge dropped it, though the card never changed that file', () => {
  const { worktree, atStart, pushToMain, role } = roundAtWork({ earlierWork: { 'a.ts': textWith({ one: 'mine' }) } });
  pushToMain({ 'a.ts': textWith({ one: 'theirs' }), 'b.ts': 'from main\n' });
  role('merge', '-q', '--no-edit', '-s', 'ours', 'origin/main');
  const base = { atStart, now: worktree.baseInBranch() };
  assert.deepEqual(baseChangesNotTaken(worktree.path, 'HEAD', base), ['a.ts', 'b.ts']);
});

test('a file from main that the role deleted after the merge is its own', () => {
  const { pushToMain, role, own } = roundAtWork();
  pushToMain({ 'b.ts': 'from main\n' });
  role('merge', '-q', 'origin/main');
  role('rm', '-q', 'b.ts');
  role('commit', '-q', '-m', 'delete it');
  assert.deepEqual(own(), [{ file: 'b.ts', status: 'D' }]);
});

test('earlier work that the role put back as it is on main is its own change, as main did not change that file', () => {
  const { worktree, pushToMain, role, own } = roundAtWork({ earlierWork: { 'c.ts': 'earlier\n', 'extra.ts': 'earlier\n' } });
  pushToMain({ 'b.ts': 'from main\n' });
  role('merge', '-q', '--no-edit', 'origin/main');
  role('rm', '-q', 'extra.ts');
  commitFiles(worktree.path, { 'c.ts': FILES['c.ts'] });
  assert.deepEqual(own(), [{ file: 'c.ts', status: 'M' }, { file: 'extra.ts', status: 'D' }]);
});

test("a file that the role changed before the merge was its own then, although it took main's version since", () => {
  const { worktree, pushToMain, role, own } = roundAtWork();
  pushToMain({ 'b.ts': 'from main\n' });
  const beforeMerge = commitFiles(worktree.path, { 'a.ts': 'mine\n', 'b.ts': 'mine\n' });
  role('merge', '-q', '--no-edit', '-X', 'theirs', 'origin/main');
  assert.deepEqual(own(beforeMerge), [{ file: 'a.ts', status: 'M' }, { file: 'b.ts', status: 'M' }]);
  assert.deepEqual(own(), [{ file: 'a.ts', status: 'M' }]);
});

test("the card's earlier work that the role gave up for main's version is its own change", () => {
  const { pushToMain, role, own } = roundAtWork({ earlierWork: { 'a.ts': textWith({ one: 'mine' }) } });
  pushToMain({ 'a.ts': textWith({ one: 'theirs' }), 'b.ts': 'from main\n' });
  role('merge', '-q', '--no-edit', '-X', 'theirs', 'origin/main');
  assert.deepEqual(own(), [{ file: 'a.ts', status: 'M' }]);
});

test("the card's earlier work that the role threw away by going back to an older main is its own change", () => {
  const { worktree, atStart: olderMain, pushToMain, role } = roundAtWork();
  pushToMain({ 'a.ts': textWith({ one: 'theirs' }) });
  role('merge', '-q', 'origin/main');
  const from = commitFiles(worktree.path, { 'a.ts': textWith({ one: 'theirs', five: 'mine' }) });
  const atStart = worktree.baseInBranch();
  role('reset', '-q', '--hard', olderMain);
  commitFiles(worktree.path, { '.scratch/report.md': 'done\n' });
  const base = { atStart, now: worktree.baseInBranch() };
  assert.equal(base.now, olderMain);
  assert.deepEqual(ownChanges(worktree.path, { from, to: 'HEAD' }, base), [{ file: 'a.ts', status: 'M' }]);
});

test('when main did not come in, every change is its own, although main moved on GitHub', () => {
  const { worktree, from, atStart, pushToMain, own } = roundAtWork();
  pushToMain({ 'b.ts': 'the same\n' });
  commitFiles(worktree.path, { 'a.ts': 'mine\n', 'b.ts': 'the same\n' });
  assert.equal(worktree.baseInBranch(), atStart);
  assert.deepEqual(own(), changesBetween(worktree.path, from, 'HEAD'));
  assert.deepEqual(own().map(({ file }) => file), ['a.ts', 'b.ts']);
});

test("a role that moves the clone's own main refs to its commit gets the same result, as the mirror is asked", () => {
  const { worktree, pushToMain, role, own } = roundAtWork();
  const newestMain = pushToMain({ 'b.ts': 'from main\n' });
  role('merge', '-q', 'origin/main');
  commitFiles(worktree.path, { 'c.ts': 'mine\n' });
  for (const ref of ['refs/heads/main', 'refs/remotes/origin/main']) role('update-ref', ref, 'HEAD');
  assert.equal(worktree.baseInBranch(), newestMain);
  assert.deepEqual(own(), [{ file: 'c.ts', status: 'M' }]);
});

test('the card and main both changed a file only when the card did before the round, and main came in since', () => {
  const { worktree, pushToMain, role, both } = roundAtWork({ earlierWork: { 'a.ts': textWith({ one: 'mine' }), 'c.ts': 'mine\n' } });
  pushToMain({ 'a.ts': textWith({ five: 'theirs' }), 'b.ts': 'from main\n' });
  assert.deepEqual(both(), []);
  role('merge', '-q', '--no-edit', 'origin/main');
  commitFiles(worktree.path, { 'b.ts': 'edited after the merge\n' });
  assert.deepEqual(both(), ['a.ts']);
});

test('going back to an older main brings in no change of main', () => {
  const { worktree, atStart: olderMain, pushToMain, role } = roundAtWork();
  pushToMain({ 'a.ts': textWith({ one: 'theirs' }) });
  role('merge', '-q', 'origin/main');
  const from = commitFiles(worktree.path, { 'a.ts': textWith({ one: 'theirs', five: 'mine' }) });
  const atStart = worktree.baseInBranch();
  role('reset', '-q', '--hard', olderMain);
  assert.deepEqual(changedByCardAndBase(worktree.path, from, { atStart, now: worktree.baseInBranch() }), []);
});

test('a file that the card and main both changed stays one, after each merge of main and with either version', () => {
  const { worktree, pushToMain, role } = roundAtWork({ earlierWork: { 'a.ts': 'mine\n', 'c.ts': 'mine\n' } });
  pushToMain({ 'a.ts': 'theirs\n' });
  role('merge', '-q', '--no-edit', '-X', 'theirs', 'origin/main');
  pushToMain({ 'b.ts': 'from main\n' });
  role('merge', '-q', '--no-edit', 'origin/main');
  const base = worktree.baseInBranch();
  assert.deepEqual(changedByCardAndBase(worktree.path, worktree.head(), { atStart: base, now: base }), ['a.ts']);
});

test('what others committed while the round was paused is not its own, but what the role did before and after is', () => {
  const { worktree, own } = roundAtWork();
  const commit = (files) => commitFiles(worktree.path, files);
  const firstStop = commit({ 'before.ts': 'by the role\n', 'a.ts': textWith({ one: 'by the role' }) });
  const firstGoOn = commit({ 'user.ts': 'by the user\n', 'a.ts': textWith({ one: 'by the role', five: 'by the user' }) });
  const secondStop = commit({ 'between.ts': 'by the role\n' });
  const secondGoOn = commit({ 'b.ts': 'by the user\n' });
  commit({ 'after.ts': 'by the role\n' });
  const byOthers = [{ from: firstStop, to: firstGoOn }, { from: secondStop, to: secondGoOn }];
  assert.deepEqual(own('HEAD', byOthers).map(({ file }) => file), ['a.ts', 'after.ts', 'before.ts', 'between.ts']);
});

test('main that others merged in while the round was paused is not its own', () => {
  const { worktree, pushToMain, role, own } = roundAtWork();
  const from = commitFiles(worktree.path, { 'before.ts': 'by the role\n' });
  pushToMain({ 'b.ts': 'from main\n' });
  role('merge', '-q', '--no-edit', 'origin/main');
  assert.deepEqual(own('HEAD', [{ from, to: worktree.head() }]), [{ file: 'before.ts', status: 'A' }]);
});

describe('what the role did itself in a round in which it merged main', () => {
  function roundWithMerges() {
    const t = roundAtWork({ earlierWork: { 'a.ts': textWith({ one: 'mine' }) } });
    const { worktree, from, atStart, pushToMain, role } = t;
    const mergeMain = (files) => {
      pushToMain(files);
      role('merge', '-q', '--no-edit', 'origin/main');
      return worktree.head();
    };
    const byRole = (byOthers = [], to = 'HEAD') =>
      changesOfRole(worktree.path, { from, to }, { atStart, now: worktree.baseInBranch() }, byOthers).map(({ file }) => file);
    return { ...t, mergeMain, byRole, commit: (files) => commitFiles(worktree.path, files) };
  }

  test('is what it committed before, between and after the merges, and not a file that main and the card had changed', () => {
    const { commit, mergeMain, byRole } = roundWithMerges();
    commit({ 'before.ts': 'by the role\n' });
    const merged = mergeMain({ 'a.ts': textWith({ five: 'theirs' }) });
    const byUser = { from: merged, to: commit({ 'user.ts': 'by the user\n' }) };
    commit({ 'between.ts': 'by the role\n' });
    mergeMain({ 'b.ts': 'from main\n' });
    commit({ 'after.ts': 'by the role\n' });
    assert.deepEqual(byRole([byUser]), ['after.ts', 'before.ts', 'between.ts']);
  });

  test('is nothing after two merges in a row that both changed a file of the card', () => {
    const { mergeMain, byRole } = roundWithMerges();
    mergeMain({ 'a.ts': textWith({ five: 'theirs' }) });
    mergeMain({ 'a.ts': textWith({ five: 'theirs again' }) });
    assert.deepEqual(byRole(), []);
  });

  test('is also what it put into the merge, in a file that main did not change', () => {
    const { worktree, mergeMain, role, byRole } = roundWithMerges();
    mergeMain({ 'a.ts': textWith({ five: 'theirs' }) });
    writeFileSync(join(worktree.path, 'hidden.ts'), 'by the role\n');
    role('add', 'hidden.ts');
    role('commit', '-q', '--amend', '--no-edit');
    assert.deepEqual(byRole(), ['hidden.ts']);
  });

  test('is also what it added in the merge to a file that main changed too', () => {
    const { worktree, mergeMain, role, byRole } = roundWithMerges();
    mergeMain({ 'a.ts': textWith({ five: 'theirs' }) });
    writeFileSync(join(worktree.path, 'a.ts'), textWith({ one: 'mine', three: 'by the role', five: 'theirs' }));
    role('commit', '-aq', '--amend', '--no-edit');
    assert.deepEqual(byRole(), ['a.ts']);
  });

  test('is nothing when the card had moved a file that main changed', () => {
    const { worktree, atStart, pushToMain, role } = roundAtWork();
    role('mv', 'a.ts', 'moved.ts');
    role('commit', '-qm', 'move it');
    const start = worktree.head();
    pushToMain({ 'a.ts': textWith({ five: 'theirs' }) });
    role('merge', '-q', '--no-edit', 'origin/main');
    const base = { atStart, now: worktree.baseInBranch() };
    assert.deepEqual(changesOfRole(worktree.path, { from: start, to: 'HEAD' }, base, []), []);
  });

  test('is found in a shallow clone too', () => {
    const { worktree, atStart, mergeMain } = roundWithMerges();
    const from = mergeMain({ 'a.ts': textWith({ five: 'theirs' }) });
    const base = { atStart: worktree.baseInBranch(), now: null };
    mergeMain({ 'a.ts': textWith({ five: 'theirs again' }) });
    base.now = worktree.baseInBranch();
    const shallow = join(worktree.path, '..', 'shallow');
    git(worktree.path, 'clone', '-q', '--depth=3', `file://${worktree.path}`, shallow);
    assert.throws(() => git(shallow, 'cat-file', '-e', atStart));
    assert.deepEqual(changesOfRole(shallow, { from, to: 'HEAD' }, base, []), []);
  });

  test('is looked for without running a merge program that a role set up', () => {
    const { worktree, from, atStart, mergeMain, role } = roundWithMerges();
    mergeMain({ 'a.ts': textWith({ five: 'theirs' }) });
    const base = { atStart, now: worktree.baseInBranch() };
    const ran = join(worktree.path, '..', 'ran');
    role('config', 'merge.own.driver', `touch '${ran}'`);
    const attributes = role('rev-parse', '--path-format=absolute', '--git-path', 'info/attributes').trim();
    mkdirSync(dirname(attributes), { recursive: true });
    writeFileSync(attributes, '* merge=own\n');
    assert.deepEqual(changesOfRole(worktree.path, { from, to: 'HEAD' }, base, []), []);
    assert.equal(existsSync(ran), false);
  });

  test('is also what it merged from a branch of its own', () => {
    const { commit, role, byRole } = roundWithMerges();
    role('checkout', '-q', '-b', 'side');
    commit({ 'aside.ts': 'by the role\n' });
    role('checkout', '-q', '-');
    role('merge', '-q', '--no-ff', '--no-edit', 'side');
    assert.deepEqual(byRole(), ['aside.ts']);
  });

  test('leaves out a merge of main by temper, while the round was paused', () => {
    const { commit, mergeMain, byRole } = roundWithMerges();
    const from = commit({ 'before.ts': 'by the role\n' });
    const to = mergeMain({ 'a.ts': textWith({ five: 'theirs' }) });
    assert.deepEqual(byRole([{ from, to }]), ['before.ts']);
  });
});

test('a run from before others committed has only changes of the role behind it', () => {
  const { worktree, own } = roundAtWork();
  const from = commitFiles(worktree.path, { 'before.ts': 'by the role\n' });
  const to = commitFiles(worktree.path, { 'user.ts': 'by the user\n' });
  assert.deepEqual(own(from, [{ from, to }]), [{ file: 'before.ts', status: 'A' }]);
});

test('what the newest merges of main brought goes back to the first commit that is no merge of main', () => {
  const { worktree, from, pushToMain, role } = roundAtWork();
  const brought = () => worktree.broughtByBase(from);
  const mergeMain = (text) => {
    pushToMain({ 'b.ts': text });
    assert.deepEqual(worktree.mergeBase().conflicts, []);
  };
  assert.equal(brought(), null);
  commitFiles(worktree.path, { 'a.ts': textWith({ five: 'mine' }) });
  const before = worktree.head();
  assert.equal(brought(), null);
  mergeMain('from main\n');
  mergeMain('more from main\n');
  const newest = worktree.head();
  assert.deepEqual(brought(), { from: before, to: newest });
  assert.equal(worktree.broughtByBase(newest), null);
  role('checkout', '-q', '-b', 'side');
  commitFiles(worktree.path, { 'c.ts': 'aside\n' });
  role('checkout', '-q', '-');
  role('merge', '-q', '--no-ff', '--no-edit', 'side');
  assert.equal(brought(), null);
});
