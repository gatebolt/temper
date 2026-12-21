import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PLATFORM_REFUSAL } from '../lib/preflight.cjs';
import { writePause } from '../lib/vm/pause.ts';
import { runWatcher } from '../lib/watch.ts';
import { UNSANDBOXED_WARNING } from '../lib/watch/refusals.ts';
import { SETTINGS_LIST, count, done, fake, landingCard, pluginOf, setup, sleep, updateDuringSession } from './helpers/watch-setup.mjs';
test('runWatcher refuses macOS; on Linux it warns once that cards run unsandboxed and writes watch.pid', async () => {
  const t = await setup();
  await assert.rejects(runWatcher({ ...t.opts, platform: 'darwin', sleep: async () => {} }),
    { name: 'MacosRefused', message: PLATFORM_REFUSAL });
  assert.equal(t.events(), '');
  const controller = new AbortController();
  let pidSeen = null;
  await runWatcher({ ...t.opts, signal: controller.signal, pollMs: () => 1, sleep: async () => {
    pidSeen = readFileSync(join(t.state, 'watch.pid'), 'utf8').trim();
    controller.abort();
  } });
  assert.equal(pidSeen, String(process.pid));
  assert.equal(existsSync(join(t.state, 'watch.pid')), false, 'released on the way out');
  assert.equal(count(t.events(), `${UNSANDBOXED_WARNING}\n`), 1);
  assert.equal(UNSANDBOXED_WARNING, 'watch: warning — cards run unsandboxed: run the watcher only on a dedicated VM');
});

test('with no platform given, runWatcher goes by the one it runs on', async () => {
  const t = await setup();
  const { platform, ...opts } = t.opts;
  assert.equal(platform, 'linux');
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...real, value: 'darwin' });
  try {
    // Already stopped, so a watcher that wrongly starts returns at once and the assertion fails.
    await assert.rejects(runWatcher({ ...opts, signal: AbortSignal.abort(), sleep: async () => {} }), { name: 'MacosRefused' });
  } finally {
    Object.defineProperty(process, 'platform', real);
  }
});

test('runWatcher refuses a watch.json with an unknown key and builds nothing', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], watch: '{ "sandbox": "off" }' });
  await assert.rejects(runWatcher({ ...t.opts, sleep: async () => {} }), {
    name: 'WatchRefused', message: `~/.config/temper/watch.json: sandbox isn't a setting temper knows; remove it ${SETTINGS_LIST}`,
  });
  assert.equal(t.calls().length, 0);
});
// Runs the watcher until its first poll wait, or until it stops on its own.
async function watchUntilIdle(opts) {
  const controller = new AbortController();
  await runWatcher({ ...opts, signal: controller.signal, pollMs: () => 7777, sleep: async (ms) => {
    if (ms === 7777) controller.abort();
    else await sleep(ms);
  } });
}

test('each start is logged with its version', async () => {
  for (const [version, said] of [['0.17.0', '0.17.0'], [null, 'unknown']]) {
    const t = await setup();
    const { pluginDir } = pluginOf(t, version);
    await watchUntilIdle({ ...t.opts, pluginDir });
    assert.deepEqual(t.events().split('\n').slice(0, 2), [`watch: started — temper ${said}`, UNSANDBOXED_WARNING]);
    assert.equal(t.status().version, version);
    await fake.close();
  }
});

test('a new version on disk stops the watcher before the next card', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }], script: { '*': done } });
  const plugin = pluginOf(t, '0.17.0');
  updateDuringSession(t, plugin, '0.18.0');
  await assert.rejects(watchUntilIdle({ ...t.opts, pluginDir: plugin.pluginDir }),
    { name: 'VersionChanged', from: '0.17.0', to: '0.18.0' });
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main']);
  assert.equal(await t.column('a'), 'Done', 'the card being built finished');
  assert.equal(await t.column('b'), 'Ready');
  assert.equal(count(t.events(), 'watch: installed version changed from 0.17.0 to 0.18.0, restarting\n'), 1, t.events());
  assert.equal(existsSync(join(t.state, 'watch.pid')), false, 'the next watcher can start');
});

test('a paused watcher lands what is finished, then restarts on a new version too', async () => {
  const landed = [];
  const t = await setup({ cards: [landingCard], land: async ({ card, board }) => {
    landed.push(card.ticket);
    await board.unlabel(card.id, 'ready-to-land');
    return { ok: true };
  } });
  const plugin = pluginOf(t, '0.17.0');
  const opts = { ...t.opts, pluginDir: plugin.pluginDir };
  const pause = writePause(t.home, 'user');
  const land = opts.land;
  opts.land = async (given) => { plugin.set('0.18.0'); return land(given); };
  await assert.rejects(watchUntilIdle(opts), { name: 'VersionChanged' });
  assert.deepEqual(landed, ['KAN-1']);
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
});

test('an unreadable version on disk never stops the watcher', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }], script: { '*': done } });
  const plugin = pluginOf(t, '0.17.0');
  updateDuringSession(t, plugin, null);
  await watchUntilIdle({ ...t.opts, pluginDir: plugin.pluginDir });
  assert.equal(t.prompts().length, 2);
  assert.doesNotMatch(t.events(), /installed version changed/);
  assert.equal(t.status().version, '0.17.0', 'the version it runs, not the one on disk');
});

test('a watcher whose own version could not be read restarts once one can be', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }], script: { '*': done } });
  const plugin = pluginOf(t, null);
  updateDuringSession(t, plugin, '0.18.0');
  await assert.rejects(watchUntilIdle({ ...t.opts, pluginDir: plugin.pluginDir }),
    { name: 'VersionChanged', from: 'unknown', to: '0.18.0' });
});

test('runWatcher sleeps the poll interval only after a cycle with nothing to do', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }], script: { '*': done } });
  const controller = new AbortController();
  const slept = [];
  await runWatcher({ ...t.opts, signal: controller.signal, pollMs: () => 7777, sleep: (ms) => {
    slept.push({ ms, sessions: t.calls().length });
    if (ms === 7777) controller.abort();
    return sleep(ms === 7777 ? 0 : ms);
  } });
  assert.deepEqual(slept.filter((s) => s.ms === 7777), [{ ms: 7777, sessions: 2 }]);
});
