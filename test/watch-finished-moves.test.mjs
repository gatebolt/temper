import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { prStore } from '../lib/prs.ts';
import { memoOf } from '../lib/watch/options.ts';
import { BRANCH, CODE } from './helpers/build-rig.mjs';
import { commitFiles } from './helpers/card-repo.mjs';
import { heldCard, setPullRequest } from './helpers/finished-card.mjs';
import { now, pullRequests, rolesThatRan } from './helpers/team-watcher.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { waitFor } from './helpers/wait-for.mjs';
import { count, fake, git, story } from './helpers/watch-setup.mjs';

const READY_TO_MERGE = 'the pull request is ready to merge';
const FOLLOWS = '🔀 temper: Moved to In Progress\n\nFollowing the pull request again';

const worktreeOf = (t) => join(t.clone(), '.claude', 'worktrees', 'kan-1-export-csv');
const recordOf = (t) => prStore(join(t.state, 'prs.json')).get(t.tasks.s.id);
const polls = async (poll, times) => { for (let i = 0; i < times; i += 1) await poll(); };
const restart = (t) => { t.opts = { ...t.opts }; };

function pushToMain(t, files) {
  const { seed } = t.repos['o/app'];
  commitFiles(seed, files);
  git(['-C', seed, 'push', '-q', 'origin', 'main']);
}

describe('a card that the user moves while landing runs its gates', () => {
  // The branch has a commit that only landing would push.
  async function movedDuringTheGates(column, { isRed = false } = {}) {
    const marks = tempDir('temper-gate-');
    const [started, open] = ['started', 'open'].map((name) => join(marks, name));
    const held = await heldCard({
      card: { column: 'In Progress', labels: ['ready-to-land'] }, phase: 'building', isDraft: true, gates: 'node gate.mjs',
      files: { 'gate.mjs': `import { existsSync, writeFileSync } from 'node:fs';
writeFileSync('${started}', '');
while (!existsSync('${open}')) await new Promise((resolve) => setTimeout(resolve, 10));
if (${isRed} && existsSync('${CODE}')) process.exitCode = 1;
` },
    });
    const { t, poll } = held;
    const last = commitFiles(worktreeOf(t), { 'lib/last.ts': 'export const last = 1;\n' });
    memoOf(t.opts).finishedCards.get(t.tasks.s.id).tipAtHandOver = { commit: last };
    const before = t.onRemote(BRANCH);
    const polling = poll();
    await waitFor(() => existsSync(started), 'the gates to run');
    await t.move('s', column);
    writeFileSync(open, '');
    await polling;
    assert.equal(t.onRemote(BRANCH), before, 'nothing is pushed');
    assert.equal(pullRequests(t)[0].draft, true);
    assert.deepEqual([t.columnNow('s'), t.labelsNow('s').includes('ready-to-land'), t.needsYou('s')], [column, false, []]);
    assert.equal(now(t), `temper has stopped, as the card was moved to ${column}`);
    return { ...held, last };
  }

  for (const column of ['Backlog', 'Done', 'In Review', 'Ready']) {
    test(`to ${column} stays there, unpushed, and lands after Ready`, async () => {
      const { t, pollUntil, last } = await movedDuringTheGates(column);
      if (column !== 'Ready') await t.move('s', 'Ready');
      await pollUntil(() => now(t) === READY_TO_MERGE, 'the card to land');
      assert.equal(t.onRemote(BRANCH), last);
      assert.equal(pullRequests(t)[0].draft, false);
      assert.deepEqual([t.columnNow('s'), t.needsYou('s'), rolesThatRan(t)], ['In Review', [], []]);
    });
  }

  for (const column of ['Backlog', 'Done', 'Ready']) {
    test(`to ${column} stays there though a gate is red, and is not Blocked`, async () => {
      await movedDuringTheGates(column, { isRed: true });
    });
  }
});

describe('a finished card in Done with its pull request open', () => {
  for (const [what, happens] of [
    ['main conflicts', (t) => pushToMain(t, { [CODE]: 'something else\n' })],
    ['main has moved on', (t) => pushToMain(t, { 'other.txt': 'x' })],
    ['CI is red', (t) => setPullRequest(t, { checks: ['fail'] })],
    ['CI is green', () => {}],
  ]) {
    test(`is left alone while ${what}`, async () => {
      const { t, poll } = await heldCard({ card: { column: 'Done' }, phase: 'ci' });
      happens(t);
      const seen = () => [t.columnNow('s'), t.onRemote(BRANCH), t.comments('s'), recordOf(t), pullRequests(t)];
      const before = seen();
      await polls(poll, 3);
      assert.deepEqual(seen(), before);
      assert.equal(memoOf(t.opts).finishedCards.has(t.tasks.s.id), true);
    });
  }

  for (const state of ['MERGED', 'CLOSED']) {
    test(`stays there once that is ${state}, and its worktree and branch go`, async () => {
      const { t, poll } = await heldCard({ card: { column: 'Done' } });
      setPullRequest(t, { state });
      await polls(poll, 2);
      assert.equal(t.columnNow('s'), 'Done');
      assert.equal(existsSync(worktreeOf(t)), false);
      assert.equal(git(['-C', t.clone(), 'branch', '--list', BRANCH]), '');
      assert.deepEqual([recordOf(t), memoOf(t.opts).finishedCards.size], [null, 0]);
      assert.deepEqual(t.comments('s').filter((text) => text.includes('Moved to')), []);
    });
  }
});

describe('a card whose pull request is followed, moved to Ready', () => {
  async function waitsForChecks(options) {
    const held = await heldCard(options);
    setPullRequest(held.t, { checks: ['pending'] });
    await held.t.move('s', 'Ready');
    return held;
  }
  async function isFollowedToReview({ t, pollUntil }) {
    setPullRequest(t, { checks: ['pass'] });
    await pollUntil(() => now(t) === READY_TO_MERGE, 'the pull request to be ready');
    assert.deepEqual([t.columnNow('s'), t.needsYou('s'), rolesThatRan(t)], ['In Review', [], []]);
    assert.equal(count(t.comments('s').join('\n'), FOLLOWS), 1);
  }

  for (const [when, happens] of [['', () => {}], [' after a restart', restart]]) {
    for (const phase of ['ci', 'review', 'blocked']) {
      test(`from the phase ${phase} is followed again${when}, and neither claimed nor Blocked`, async () => {
        const held = await waitsForChecks({ phase });
        const { t, poll } = held;
        happens(t);
        await poll();
        assert.deepEqual([t.columnNow('s'), recordOf(t).phase], ['In Progress', 'ci']);
        assert.equal(now(t), 'the pull request is ready, and temper waits for its checks');
        await poll();
        await isFollowedToReview(held);
      });
    }
  }

  for (const [what, request] of [['at STATUS', 'PUT comment'], ['at the move', 'PUT task']]) {
    test(`is followed again at the next poll when Kaneo fails ${what}`, async () => {
      const held = await waitsForChecks();
      const { t, poll } = held;
      await isFollowedToReview(held);
      setPullRequest(t, { checks: ['pending'] });
      await t.move('s', 'Ready');
      fake.state.failOnce.push(request);
      await poll();
      assert.deepEqual([t.columnNow('s'), t.needsYou('s'), rolesThatRan(t)], ['Ready', [], []]);
      await poll();
      assert.equal(t.columnNow('s'), 'In Progress');
      setPullRequest(t, { checks: ['pass'] });
      await held.pollUntil(() => t.columnNow('s') === 'In Review', 'the pull request to be ready');
    });
  }

  test('stays where the user moves it while temper follows it again', async () => {
    const { t, poll } = await waitsForChecks();
    let isMoved = false;
    t.fetch = async (url, init) => {
      if (!isMoved && now(t) === 'the pull request is ready, and temper waits for its checks') {
        isMoved = true;
        await t.move('s', 'Backlog');
      }
      return globalThis.fetch(url, init);
    };
    await polls(poll, 2);
    assert.deepEqual([isMoved, t.columnNow('s'), t.comments('s').includes(FOLLOWS)], [true, 'Backlog', false]);
  });

  test('is not picked when its move is refused: the next card starts, and the watcher pauses between polls', async () => {
    const { t, poll, pollUntil } = await waitsForChecks({ others: [story({ key: 'b' })] });
    t.fetch = async (url, init) => (init?.method === 'PUT' && String(url).endsWith(`/task/status/${t.tasks.s.id}`)
      ? new Response('{"message":"no"}', { status: 400 }) : globalThis.fetch(url, init));
    await pollUntil(() => t.columnNow('b') === 'Blocked', 'the next card to be built');
    await polls(poll, 2);
    assert.equal(await poll(), 'idle');
    assert.deepEqual([t.columnNow('s'), t.needsYou('s')], ['Ready', []]);
  });
});
