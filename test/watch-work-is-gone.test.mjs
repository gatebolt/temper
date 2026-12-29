import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { runCycle } from '../lib/watch/cycle.ts';
import { CANNOT_TELL } from '../lib/team/core/ticket/built-so-far.ts';
import { BRANCH, FAILS, GATE, HANG, teamScript } from './helpers/build-rig.mjs';
import { setPullRequest } from './helpers/finished-card.mjs';
import { kill, now, rolesThatRan } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { fake, git, setup, story } from './helpers/watch-setup.mjs';

const KILLED = 'temper was killed';
const ENGINEER_DIES = { 'engineer 1': [FAILS] };
const ARCHITECT_DIES = { 'architect card': [FAILS] };

const poll = (t) => runCycle(t.opts);
const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await poll(t); };

// temper moved the card to Blocked, and was killed before it said why.
async function stoppedWithoutAWord(work) {
  const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1', { work }) });
  const isBlocked = () => t.columnNow('s') === 'Blocked';
  t.opts.fetch = async (url, init) => {
    if (isBlocked()) throw new Error(KILLED);
    return globalThis.fetch(url, init);
  };
  await waitFor(() => poll(t).then(() => false, isBlocked), 'the move to Blocked', { tries: 400 });
  assert.deepEqual(t.needsYou('s'), []);
  await kill(t);
  t.opts.fetch = globalThis.fetch;
  return t;
}

function deleteBranchEverywhere(t) {
  const worktree = join(t.clone(), '.claude', 'worktrees', 'kan-1-export-csv');
  git(['-C', t.clone(), 'worktree', 'remove', '--force', worktree]);
  git(['-C', t.clone(), 'branch', '-D', BRANCH]);
  if (t.onRemote(BRANCH) !== null) git(['--git-dir', t.repos['o/app'].remote, 'update-ref', '-d', `refs/heads/${BRANCH}`]);
}

describe('a card that stopped without a word, and whose branch is gone', { concurrency: 1 }, () => {
  for (const [what, prepare] of [
    ['', () => {}],
    [', also when the answer of Kaneo is lost', () => { fake.state.loseCommentAnswerTo = 'POST'; }],
  ]) {
    test(`says so in one NEEDS YOU${what}`, async () => {
      const t = await stoppedWithoutAWord(ENGINEER_DIES);
      deleteBranchEverywhere(t);
      rmSync(join(t.state, 'prs.json'), { force: true });
      t.setGh({ prs: [] });
      prepare();
      await poll(t).catch(() => {});
      await polls(t, 4);
      await kill(t);
      await polls(t, 2);
      assert.equal(t.needsYou('s').length, 1);
      assert.match(t.needsYou('s')[0], new RegExp(`The branch ${BRANCH} is gone, and the team's work with it\\.`));
      assert.ok(t.needsYou('s')[0].includes(`\n**Built so far:** ${CANNOT_TELL}\n`), t.needsYou('s')[0]);
      assert.deepEqual([t.columnNow('s'), t.calls().length], ['Blocked', 3]);
      assert.equal(now(t), 'temper has stopped, and the card waits for you');
    });
  }

  test('before its first step was done says that', async () => {
    const t = await stoppedWithoutAWord(ARCHITECT_DIES);
    deleteBranchEverywhere(t);
    await polls(t, 3);
    assert.equal(t.needsYou('s').length, 1);
    const said = `temper stopped before the team's first step was done, and the branch ${BRANCH} is gone.`;
    assert.ok(t.needsYou('s')[0].includes(said), t.needsYou('s')[0]);
    assert.match(t.needsYou('s')[0], /\n1\. Put that right\n2\. Move the card to Ready\n\nThen: temper starts on the card\./);
  });

  test('while a role was at work does not say any more that it is', async () => {
    const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1', { work: { 'architect card': [HANG] } }) });
    await waitFor(async () => (await poll(t), rolesThatRan(t).length === 1), 'the Architect to start', { tries: 400 });
    await kill(t);
    assert.equal(now(t), 'the Architect is at work');
    await t.move('s', 'Blocked');
    deleteBranchEverywhere(t);
    await polls(t, 2);
    assert.equal(t.needsYou('s').length, 1);
    assert.equal(now(t), 'temper has stopped, and the card waits for you');
    assert.deepEqual(t.labelsNow('s'), ['type:story']);
  });

  test('as its pull request was merged goes to Done, and says nothing', async () => {
    const t = await stoppedWithoutAWord(ENGINEER_DIES);
    deleteBranchEverywhere(t);
    setPullRequest(t, { state: 'MERGED' });
    await polls(t, 3);
    assert.deepEqual([t.columnNow('s'), t.needsYou('s')], ['Done', []]);
  });
});
