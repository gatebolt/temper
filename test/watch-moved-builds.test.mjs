import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { bash, BRANCH, commit, HANG, teamScript, writeFile } from './helpers/build-rig.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { now } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { git, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const FILE = '.scratch/x.md';
const COMMITS = [writeFile(FILE, 'x'), commit(FILE)];

const poll = (t) => runCycle(t.opts);
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what);
const isHeld = (t) => memoOf(t.opts).stoppedCards.has(t.tasks.s.id);
const isLetGo = (t) => memoOf(t.opts).build === null;
const worktreeOf = (t) => join(t.clone(), '.claude', 'worktrees', 'kan-1-export-csv');
const inWorktree = (t) => git(['-C', worktreeOf(t), 'rev-parse', 'HEAD']);
const onGithub = (t) => t.onRemote(BRANCH);

async function architectAtWork(actions, { then = [[HANG]], cards = [] } = {}) {
  const t = await setup({ cards: [story(), ...cards], script: {
    ...teamScript('KAN-1', { work: { 'architect card': [[...actions, HANG], ...then] } }),
    ...teamScript('KAN-2', { work: { 'architect card': [HANG] } }),
  } });
  await pollUntil(t, () => t.calls().length === 1, 'the Architect to start');
  return t;
}

describe('a card that is moved to Done while a role works', () => {
  for (const [what, before] of [
    ['', async () => {}],
    [", after the watcher's key was swapped", (t) => memoOf(t.opts).keys.renewWatcherKey()],
  ]) {
    test(`gets no push of what the role committed since the last poll${what}, and Ready goes on and pushes it`, async () => {
      const t = await architectAtWork(COMMITS);
      await pollUntil(t, () => onGithub(t) !== null, 'the first commit on GitHub');
      const pushed = onGithub(t);
      await before(t);
      git(['-C', worktreeOf(t), 'commit', '-q', '--allow-empty', '-m', 'feat: the last commit']);
      await t.move('s', 'Done');
      await pollUntil(t, () => isLetGo(t), 'the role to stop');
      for (let polls = 0; polls < 3; polls += 1) await poll(t);
      assert.equal(onGithub(t), pushed);
      assert.deepEqual([t.columnNow('s'), isHeld(t), now(t)], ['Done', true, 'temper has stopped, as the card was moved to Done']);
      assert.match(t.comment('s', 'REPORTS'), /exit: .*stopped by temper/);
      assert.match(t.comment('s', 'STATUS'), /The newest commits are only in temper's clone, not on GitHub: temper pushes nothing/);
      await t.move('s', 'Ready');
      await pollUntil(t, () => t.calls().length === 2, 'the Architect to go on');
      await pollUntil(t, () => onGithub(t) === inWorktree(t), 'the push');
    });
  }

  test('and whose clone git config makes unsafe is held and says why, and the next card starts', async () => {
    const t = await architectAtWork([...COMMITS, bash('git config filter.x.clean cat')], { cards: [story({ key: 'b' })] });
    const isUnsafe = () => { try { return git(['-C', t.clone(), 'config', 'filter.x.clean']) === 'cat'; } catch { return false; } };
    await waitFor(isUnsafe, 'the config to change');
    await t.move('s', 'Done');
    await poll(t);
    assert.deepEqual([t.columnNow('s'), isHeld(t), t.needsYou('s')], ['Done', true, []]);
    assert.match(t.comment('s', 'STATUS'), /not on GitHub: [^\n]*filter\.x/);
    git(['-C', t.clone(), 'config', '--unset', 'filter.x.clean']);
    await pollUntil(t, () => sessionTickets(t).includes('KAN-2'), 'the next card to start');
  });
});

test('a card whose pull request is closed while its first role works is not held, and nothing of it is saved', async () => {
  const t = await architectAtWork(COMMITS);
  await pollUntil(t, () => t.ghState().prs.length === 1, 'the draft');
  const pushed = onGithub(t);
  git(['-C', worktreeOf(t), 'rm', '-q', '--cached', 'README.md']);
  t.setGh({ prs: t.ghState().prs.map((pr) => ({ ...pr, state: 'CLOSED' })) });
  await pollUntil(t, () => isLetGo(t), 'the role to stop');
  assert.deepEqual([t.columnNow('s'), isHeld(t), existsSync(worktreeOf(t))], ['Backlog', false, false]);
  assert.equal(onGithub(t), pushed);
  assert.equal(now(t), 'temper has stopped, as its pull request was closed');
});

test('a card whose used answer is on it, dragged to Blocked while a role works, is told nothing until temper restarts', async () => {
  const t = await setup({ cards: [story()], script: teamScript('KAN-1', { work: { 'architect card': [session(asksUser('architect')), [HANG]] } }) });
  await pollUntil(t, () => isHeld(t), 'the question');
  await t.say('s', 'Answer: Name and price.');
  await t.move('s', 'In Progress');
  await pollUntil(t, () => t.calls().length === 2, 'the Architect to go on');
  await t.move('s', 'Blocked');
  await pollUntil(t, () => isLetGo(t), 'the role to stop');
  const said = t.comments('s').length;
  for (let polls = 0; polls < 3; polls += 1) await poll(t);
  assert.deepEqual([t.columnNow('s'), isHeld(t), t.comments('s').length, t.needsYou('s').length], ['Blocked', true, said, 1]);
  t.opts = { ...t.opts };
  for (let polls = 0; polls < 3; polls += 1) await poll(t);
  assert.equal(t.needsYou('s').length, 2);
  assert.match(t.needsYou('s')[1], /temper has restarted since it asked, and lost its place/);
});
