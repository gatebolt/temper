import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { HostError } from '../lib/githost/host-error.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { commitFiles } from './helpers/card-repo.mjs';
import { BRANCH, HANG } from './helpers/build-rig.mjs';
import { kill } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { count, git, setup, story } from './helpers/watch-setup.mjs';

const URL = 'https://github.com/o/app/pull/1';
const poll = (t) => runCycle(t.opts);
const worktreeOf = (t) => join(t.clone(), '.claude', 'worktrees', 'kan-1-export-csv');
const hasBranch = (t) => git(['-C', t.clone(), 'branch', '--list', BRANCH]) !== '';
const inFile = (t, name) => {
  const file = join(t.state, name);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
};
const isKept = (t) => [hasBranch(t), existsSync(worktreeOf(t))];

// Its pull request is merged, and GitHub fails when temper compares the branch with it. `github.fails` ends that.
async function mergedWhileGithubFails() {
  const t = await setup({ cards: [story({ column: 'In Review' })], script: { '*': [HANG] } });
  await poll(t);
  git(['-C', t.clone(), 'worktree', 'add', '-q', '-b', BRANCH, worktreeOf(t), 'origin/main']);
  commitFiles(worktreeOf(t), { 'built.txt': 'built\n' });
  git(['-C', t.clone(), 'push', '-q', t.repos['o/app'].remote, BRANCH]);
  mkdirSync(t.state, { recursive: true });
  const { id: cardId, projectId } = t.tasks.s;
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([
    { cardId, projectId, repo: 'o/app', number: 1, url: URL, branch: BRANCH, kind: 'ticket', phase: 'review' }]));
  t.setGh({ prs: [{ number: 1, head: BRANCH, state: 'MERGED' }] });
  const host = t.hosts['o/app'];
  const { hasEveryCommit } = host;
  const github = { fails: true, asked: 0 };
  host.hasEveryCommit = (...args) => {
    github.asked += 1;
    if (github.fails) throw new HostError('HTTP 502');
    return hasEveryCommit(...args);
  };
  await poll(t);
  assert.deepEqual([t.columnNow('s'), inFile(t, 'prs.json'), isKept(t)], ['Done', [], [true, true]]);
  assert.match(t.events(), new RegExp(`${BRANCH} and its worktree are kept: temper could not compare it with GitHub: HTTP 502, and tries again\n`));
  return { t, github };
}

function assertCleanedUp(t) {
  assert.deepEqual([isKept(t), inFile(t, 'to-clean.json')], [[false, false], []]);
}

test('the next poll cleans up', async () => {
  const { t, github } = await mergedWhileGithubFails();
  github.fails = false;
  await poll(t);
  assertCleanedUp(t);
  assert.equal(t.columnNow('s'), 'Done');
});

test('it is tried at each poll while GitHub fails, and noted once more at most', async () => {
  const { t, github } = await mergedWhileGithubFails();
  for (let i = 0; i < 3; i += 1) await poll(t);
  assert.equal(github.asked, 4);
  assert.deepEqual(isKept(t), [true, true]);
  assert.equal(count(t.events(), 'are kept:'), 2, t.events());
  github.fails = false;
  await poll(t);
  assertCleanedUp(t);
});

test('the first poll after a restart cleans up', async () => {
  const { t, github } = await mergedWhileGithubFails();
  await kill(t);
  github.fails = false;
  await poll(t);
  assertCleanedUp(t);
});

test('a branch that has moved since the merge is never deleted', async () => {
  const { t, github } = await mergedWhileGithubFails();
  commitFiles(worktreeOf(t), { 'mine.txt': 'mine\n' });
  git(['-C', t.clone(), 'push', '-q', t.repos['o/app'].remote, BRANCH]);
  github.fails = false;
  await poll(t);
  await poll(t);
  assert.deepEqual([isKept(t), inFile(t, 'to-clean.json'), github.asked], [[true, true], [], 1]);
  assert.equal(count(t.events(), `${BRANCH} and its worktree are kept: the branch has moved since its pull request ended\n`), 1, t.events());
});

test('a branch that is gone by then leaves nothing to do', async () => {
  const { t } = await mergedWhileGithubFails();
  git(['-C', t.clone(), 'worktree', 'remove', worktreeOf(t)]);
  git(['-C', t.clone(), 'branch', '-q', '-D', BRANCH]);
  await poll(t);
  assert.deepEqual(inFile(t, 'to-clean.json'), []);
  assert.equal(count(t.events(), 'are kept:'), 1, t.events());
});

test('the card back in Ready is built again from main, not followed as an open pull request', async () => {
  const { t, github } = await mergedWhileGithubFails();
  github.fails = false;
  git(['--git-dir', t.repos['o/app'].remote, 'branch', '-q', '-D', BRANCH]);
  await t.move('s', 'Ready');
  await waitFor(async () => (await poll(t), t.calls().length > 0), 'the Architect to start', { tries: 40 });
  assert.doesNotMatch(t.events(), /following \S+ again/);
  assert.equal(existsSync(join(worktreeOf(t), 'built.txt')), false);
  assert.deepEqual([t.columnNow('s'), inFile(t, 'to-clean.json')], ['In Progress', []]);
});

for (const column of ['In Progress', 'Blocked']) {
  test(`the worktree of a card in ${column} is left alone until the card is elsewhere`, async () => {
    const { t, github } = await mergedWhileGithubFails();
    writeFileSync(join(worktreeOf(t), 'mine.txt'), 'not committed\n');
    await t.move('s', column);
    await kill(t);
    github.fails = false;
    await poll(t);
    assert.deepEqual(isKept(t), [true, true]);
    assert.equal(inFile(t, 'to-clean.json').length, 1);
    await t.move('s', 'Done');
    await poll(t);
    assertCleanedUp(t);
  });
}
