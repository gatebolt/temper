import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeBin } from './helpers/fake-bin.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { statePaths } from '../lib/paths.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { blockedPr, count, done, landingCard, ready, setup } from './helpers/watch-setup.mjs';

test('no session starts until Safety Net is installed and configured', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': ready }, safetyNet: false });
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
    cards: [{ key: 's', type: 'story' }, { key: 'pr', type: 'story', column: 'In Review' }, { ...landingCard, key: 'l' }],
    script: { '*': ready },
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

test('a paused watcher starts no fix session for a red PR', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Review' }], script: { '*': ready },
    upkeep: async ({ rec, board, prs }) => {
      if (rec.phase !== 'ci') return 'skipped';
      await board.moveCard(rec.cardId, 'In Progress', 'CI red: fix try 1 of 2');
      prs.update(rec.cardId, { phase: 'fixing' });
      return 'fix';
    },
  });
  blockedPr(t, 's', 'ci');
  writePause(t.home, 'user');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 0);
  clearPause(t.home);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=main']);
});

test('a pause is acknowledged in the status file once idle', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }, { key: 'b', type: 'story' }],
    script: { '*': [{ emit: 'check: gates — running' }, { sleep: 1500 }, ...done] } });
  const running = runCycle(t.opts);
  await waitFor(() => existsSync(join(t.state, 'status.json')) && t.status().current?.phase === 'check',
    'the check phase in status.json');
  const pause = writePause(t.home, 'update');
  assert.equal(t.status().watcherPaused, null);
  assert.equal(await running, 'ran');
  assert.equal(t.status().watcherPaused, null, 'the cycle that ran the card never saw the pause');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
  assert.equal(t.status().current, null);
  clearPause(t.home);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.status().watcherPaused, null);
});

test('a resumed watcher withdraws its acknowledgement before it starts a session', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'check: gates — running' }, { sleep: 1500 }, ...done] } });
  writePause(t.home, 'user');
  await runCycle(t.opts);
  clearPause(t.home);
  const running = runCycle(t.opts);
  await waitFor(() => t.status().current, 'a card in status.json');
  assert.equal(t.status().watcherPaused, null);
  await running;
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
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': ready } });
  mkdirSync(t.state, { recursive: true });
  writeFileSync(statePaths(t.home).pause, '{"since": "20');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.equal(t.status().watcherPaused.idle, true);
});
