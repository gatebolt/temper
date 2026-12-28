import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { bash, commit, FAILS, HANG, teamScript, writeFile } from './helpers/build-rig.mjs';
import { write } from './helpers/card-repo.mjs';
import { stopWatchers, watch } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { fake, sessionIdOf, setup, story } from './helpers/watch-setup.mjs';

afterEach(stopWatchers);

// The Architect of the first card has died, and the second card is Ready.
async function withHeldCard({ commits = [] } = {}) {
  const t = await setup({ cards: [story(), story({ key: 'b' })] });
  write(t.base, { 'script.json': JSON.stringify({
    ...teamScript('KAN-1', { work: { 'architect card': [bash('pwd'), ...commits, FAILS] } }),
    ...teamScript('KAN-2', { work: { 'architect card': [HANG] } }),
  }) });
  await waitFor(async () => (await runCycle(t.opts), t.columnNow('s') === 'Blocked'), 'the card to stop');
  const isHeld = () => memoOf(t.opts).stoppedCards.has(t.tasks.s.id);
  const filesOnVm = () => {
    const id = sessionIdOf(t.calls()[0]);
    return readdirSync(join(t.state, 'cards')).filter((name) => name.startsWith(id));
  };
  assert.equal(isHeld(), true);
  assert.notDeepEqual(filesOnVm(), []);
  return { t, isHeld, filesOnVm };
}

test('while a card is held, the next card is built', async () => {
  const { t, isHeld } = await withHeldCard();
  await waitFor(async () => (await runCycle(t.opts), t.calls().length === 2), 'the next card');
  assert.deepEqual([t.columnNow('s'), t.columnNow('b'), isHeld()], ['Blocked', 'In Progress', true]);
});

test('while a card is held, a pause is acknowledged, and the watcher stops without a word on it', async () => {
  const { t } = await withHeldCard();
  const comments = t.comments('s');
  const pause = writePause(t.home, 'update');
  await waitFor(async () => (await runCycle(t.opts)) === 'idle', 'the watcher to be idle');
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
  await watch(t).stop();
  assert.deepEqual(t.comments('s'), comments);
  assert.equal(t.columnNow('s'), 'Blocked');
});

for (const [what, end] of [
  ['is deleted', (t) => fake.state.tasks.splice(fake.state.tasks.findIndex(({ id }) => id === t.tasks.s.id), 1)],
  ['is on a board that is no longer watched',
    (t) => write(t.home, { '.config/temper/watch.json': JSON.stringify({ watch: ['Home/app'] }) })],
]) {
  test(`a held card that ${what} is let go, with its local files`, async () => {
    const { t, isHeld, filesOnVm } = await withHeldCard();
    writePause(t.home, 'user');
    await runCycle(t.opts);
    assert.equal(isHeld(), true);
    await end(t);
    await runCycle(t.opts);
    assert.equal(isHeld(), false);
    assert.deepEqual(filesOnVm(), []);
  });
}

test('a held card that is moved to Done with no pull request is kept, and Ready goes on with it', async () => {
  const { t, isHeld } = await withHeldCard();
  writePause(t.home, 'user');
  assert.deepEqual(t.ghState().prs, []);
  await t.move('s', 'Done');
  await runCycle(t.opts);
  assert.equal(isHeld(), true);
  await t.move('s', 'Ready');
  await runCycle(t.opts);
  assert.equal(t.columnNow('s'), 'In Progress');
  assert.match(t.comments('s').at(-1), /Waits here, as temper is paused$/);
});

test('a held card in Done is kept while its pull request is open, and let go once that is merged', async () => {
  const { t, isHeld, filesOnVm } = await withHeldCard({ commits: [writeFile('.scratch/x.md', 'x'), commit('.scratch/x.md')] });
  writePause(t.home, 'user');
  assert.equal(t.ghState().prs.length, 1);
  await t.move('s', 'Done');
  await runCycle(t.opts);
  assert.equal(isHeld(), true);
  t.setGh({ prs: t.ghState().prs.map((pr) => ({ ...pr, state: 'MERGED' })) });
  await runCycle(t.opts);
  assert.equal(isHeld(), false);
  assert.deepEqual(filesOnVm(), []);
  assert.equal(existsSync(join(t.clone(), '.claude', 'worktrees', 'kan-1-export-csv')), false);
});
