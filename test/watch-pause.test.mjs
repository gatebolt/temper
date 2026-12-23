import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DONE, teamScript } from './helpers/build-rig.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { statePaths } from '../lib/paths.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { blockedPr, count, landingCard, setup, story } from './helpers/watch-setup.mjs';

test('no session starts until Safety Net is installed and configured', async () => {
  const t = await setup({ cards: [story()], safetyNet: false });
  const npm = fakeBin(join(t.base, 'npmbin'), 'npm', '#!/bin/sh\necho "registry unreachable" >&2\nexit 1\n');
  const opts = { ...t.opts, npm };
  assert.equal(await runCycle(opts), 'idle');
  assert.equal(await runCycle(opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.equal(await t.column('s'), 'Ready');
  assert.equal(count(t.events(), 'watch: waiting — no card session can start: installing cc-safety-net@2.9.6 failed'),
    1, t.events());
});

test('a paused watcher starts no session, and still lands and follows PRs', async () => {
  const followed = [];
  const t = await setup({
    cards: [story(), { key: 'pr', type: 'story', column: 'In Review' }, { ...landingCard, key: 'l' }],
    land: async ({ card, board }) => {
      await board.unlabel(card.id, 'ready-to-land');
      await board.moveCard(card.id, 'In Review', 'PR open');
      return { ok: true };
    },
    upkeep: async ({ rec, board, prs }) => {
      followed.push(rec.number);
      await board.moveCard(rec.cardId, 'Done', 'PR merged');
      prs.drop(rec.cardId);
      return 'done';
    },
  });
  blockedPr(t, 'pr', 'review');
  writePause(t.home, 'user');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.deepEqual(followed, [1]);
  assert.equal(await t.column('pr'), 'Done');
  assert.equal(await t.column('l'), 'In Review');
  assert.equal(await t.column('s'), 'Ready');
});

// Polls until the card's role works.
async function untilRoleWorks(t) {
  await waitFor(async () => {
    await runCycle(t.opts);
    return t.calls().length > 0;
  }, 'the first role');
}

test('a pause is acknowledged in the status file once the card is finished', async () => {
  const t = await setup({ cards: [story(), story({ key: 'b' })] });
  const goOn = join(t.base, 'go-on');
  const work = { 'architect card': [{ sh: `until [ -e '${goOn}' ]; do sleep 0.05; done` }, DONE] };
  writeFileSync(join(t.base, 'script.json'), JSON.stringify(teamScript('KAN-1', { work })));
  await untilRoleWorks(t);
  const { ticket, phase, startedAt } = t.status().current;
  assert.deepEqual({ ticket, phase }, { ticket: 'KAN-1', phase: 'the Architect' });
  assert.ok(Math.abs(Date.parse(startedAt) - Date.now()) < 60_000);
  assert.deepEqual(t.status().queue, ['KAN-2']);
  const pause = writePause(t.home, 'update');
  assert.equal(await runCycle(t.opts), 'working');
  assert.equal(t.status().watcherPaused, null);
  writeFileSync(goOn, '');
  await waitFor(async () => (await runCycle(t.opts)) === 'idle', 'the build to end');
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
  assert.equal(t.status().current, null);
  assert.equal(await t.column('s'), 'Blocked');
  assert.equal(await t.column('b'), 'Ready');
  clearPause(t.home);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.status().watcherPaused, null);
  assert.equal(await t.column('b'), 'In Progress');
});

test('a resumed watcher withdraws its acknowledgement before it starts a card', async () => {
  const t = await setup({ cards: [story()] });
  const seen = [];
  t.opts.fetch = (url, init) => {
    if (init?.method === 'PUT' && String(url).includes('/task/status/')) seen.push(t.status().watcherPaused);
    return globalThis.fetch(url, init);
  };
  writePause(t.home, 'user');
  await runCycle(t.opts);
  assert.ok(t.status().watcherPaused);
  clearPause(t.home);
  await runCycle(t.opts);
  assert.deepEqual(seen, [null]);
  assert.equal(t.status().current.ticket, 'KAN-1');
});

test('a new pause straight after another is acknowledged with its own start', async () => {
  const t = await setup();
  writePause(t.home, 'user', () => Date.UTC(2026, 0, 1));
  await runCycle(t.opts);
  const second = writePause(t.home, 'rotate', () => Date.UTC(2026, 0, 2));
  await runCycle(t.opts);
  assert.equal(t.status().watcherPaused.since, second.since);
});

test('a pause is acknowledged while Safety Net can not be installed', async () => {
  const t = await setup({ safetyNet: false });
  const npm = fakeBin(join(t.base, 'npmbin'), 'npm', '#!/bin/sh\necho "registry unreachable" >&2\nexit 1\n');
  const pause = writePause(t.home, 'update');
  assert.equal(await runCycle({ ...t.opts, npm }), 'idle');
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
});

test('a pause and its end are each said once', async () => {
  const t = await setup();
  writePause(t.home, 'user', () => Date.UTC(2026, 0, 1));
  await runCycle(t.opts);
  await runCycle(t.opts);
  clearPause(t.home);
  await runCycle(t.opts);
  await runCycle(t.opts);
  assert.equal(count(t.events(), 'watch: paused — by user since 2026-01-01T00:00:00.000Z; no card session starts\n'), 1,
    t.events());
  assert.equal(count(t.events(), 'watch: pause ended\n'), 1, t.events());
});

test('an unreadable pause file pauses the watcher', async () => {
  const t = await setup({ cards: [story()] });
  mkdirSync(t.state, { recursive: true });
  writeFileSync(statePaths(t.home).pause, '{"since": "20');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.equal(t.status().watcherPaused.idle, true);
});
