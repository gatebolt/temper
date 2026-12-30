import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { cardNames, makeWorktree } from '../lib/team/card-worktree.ts';
import { changedByCardAndMain, mainChangesNotTaken, ownChanges, withMergesOfMain } from '../lib/team/own-changes.ts';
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
  const both = () => changedByCardAndMain(worktree.path, from, { atStart, now: worktree.baseInBranch() });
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
  const main = { atStart, now: worktree.baseInBranch() };
  assert.deepEqual(mainChangesNotTaken(worktree.path, 'HEAD', main), ['a.ts', 'b.ts']);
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
  const main = { atStart, now: worktree.baseInBranch() };
  assert.equal(main.now, olderMain);
  assert.deepEqual(ownChanges(worktree.path, { from, to: 'HEAD' }, main), [{ file: 'a.ts', status: 'M' }]);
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
  assert.deepEqual(changedByCardAndMain(worktree.path, from, { atStart, now: worktree.baseInBranch() }), []);
});

test('a file that the card and main both changed stays one, after each merge of main and with either version', () => {
  const { worktree, pushToMain, role } = roundAtWork({ earlierWork: { 'a.ts': 'mine\n', 'c.ts': 'mine\n' } });
  pushToMain({ 'a.ts': 'theirs\n' });
  role('merge', '-q', '--no-edit', '-X', 'theirs', 'origin/main');
  pushToMain({ 'b.ts': 'from main\n' });
  role('merge', '-q', '--no-edit', 'origin/main');
  const main = worktree.baseInBranch();
  assert.deepEqual(changedByCardAndMain(worktree.path, worktree.head(), { atStart: main, now: main }), ['a.ts']);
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

test('its own merges of main are told apart from its own commits, before, between and after them', () => {
  const { worktree, from, pushToMain, role, own } = roundAtWork({ earlierWork: { 'a.ts': textWith({ one: 'mine' }) } });
  const mergeMain = (file, text) => {
    const before = worktree.head();
    pushToMain({ [file]: text });
    role('merge', '-q', '--no-edit', 'origin/main');
    return { from: before, to: worktree.head() };
  };
  commitFiles(worktree.path, { 'before.ts': 'by the role\n' });
  const first = mergeMain('a.ts', textWith({ five: 'theirs' }));
  const byUser = { from: first.to, to: commitFiles(worktree.path, { 'user.ts': 'by the user\n' }) };
  commitFiles(worktree.path, { 'between.ts': 'by the role\n' });
  const second = mergeMain('b.ts', 'from main\n');
  commitFiles(worktree.path, { 'after.ts': 'by the role\n' });
  const notByRole = withMergesOfMain(worktree.path, from, worktree.baseInBranch(), [byUser]);
  assert.deepEqual(notByRole, [first, byUser, second]);
  assert.deepEqual(own('HEAD', notByRole).map(({ file }) => file), ['after.ts', 'before.ts', 'between.ts']);
});

test('a merge of main by temper, while the round was paused, is counted once', () => {
  const { worktree, from, pushToMain, role } = roundAtWork();
  const before = commitFiles(worktree.path, { 'before.ts': 'by the role\n' });
  pushToMain({ 'b.ts': 'from main\n' });
  role('merge', '-q', '--no-edit', 'origin/main');
  const byTemper = { from: before, to: worktree.head() };
  assert.deepEqual(withMergesOfMain(worktree.path, from, worktree.baseInBranch(), [byTemper]), [byTemper]);
});

test('a run from before others committed has only changes of the role behind it', () => {
  const { worktree, own } = roundAtWork();
  const from = commitFiles(worktree.path, { 'before.ts': 'by the role\n' });
  const to = commitFiles(worktree.path, { 'user.ts': 'by the user\n' });
  assert.deepEqual(own(from, [{ from, to }]), [{ file: 'before.ts', status: 'A' }]);
});

test('what the newest merges of main brought goes back to the first commit that is no merge of main', () => {
  const { worktree, from, pushToMain, role } = roundAtWork();
  const brought = () => worktree.broughtByMain(from);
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
  assert.equal(worktree.broughtByMain(newest), null);
  role('checkout', '-q', '-b', 'side');
  commitFiles(worktree.path, { 'c.ts': 'aside\n' });
  role('checkout', '-q', '-');
  role('merge', '-q', '--no-ff', '--no-edit', 'side');
  assert.equal(brought(), null);
});
