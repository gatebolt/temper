import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PLATFORM_REFUSAL } from '../lib/preflight.cjs';
import { writePause } from '../lib/vm/pause.ts';
import { runWatcher } from '../lib/watch.ts';
import { UNSANDBOXED_WARNING } from '../lib/watch/refusals.ts';
import { DONE, teamScript } from './helpers/build-rig.mjs';
import { SETTINGS_LIST, count, fake, landingCard, pluginOf, setup, sleep, story } from './helpers/watch-setup.mjs';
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

// A card that lands as the version on disk changes, and one in Ready that is Blocked when it is claimed.
async function changesWhileLanding(from, to) {
  const t = await setup({ cards: [landingCard, { key: 'next', type: 'story' }], land: async ({ card, board }) => {
    plugin.set(to);
    await board.unlabel(card.id, 'ready-to-land');
    return { ok: true };
  } });
  const plugin = pluginOf(t, from);
  return { t, opts: { ...t.opts, pluginDir: plugin.pluginDir } };
}

test('an unreadable version on disk never stops the watcher', async () => {
  const { t, opts } = await changesWhileLanding('0.17.0', null);
  await watchUntilIdle(opts);
  assert.equal(await t.column('next'), 'Blocked', 'the watcher went on to the next card');
  assert.doesNotMatch(t.events(), /installed version changed/);
  assert.equal(t.status().version, '0.17.0', 'the version it runs, not the one on disk');
});

test('a watcher whose own version could not be read restarts once one can be', async () => {
  const { t, opts } = await changesWhileLanding(null, '0.18.0');
  await assert.rejects(watchUntilIdle(opts), { name: 'VersionChanged', from: 'unknown', to: '0.18.0' });
  assert.equal(await t.column('next'), 'Ready');
});

test('runWatcher sleeps the poll interval while a role works and when there is nothing to do, never between', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story', position: 1 }, story({ key: 'b', position: 2 })] });
  const polled = join(t.base, 'polled');
  const work = { 'architect card': [{ sh: `until [ -e '${polled}' ]; do sleep 0.05; done` }, DONE] };
  writeFileSync(join(t.base, 'script.json'), JSON.stringify(teamScript('KAN-2', { work })));
  const controller = new AbortController();
  const slept = new Set();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
  await runWatcher({ ...t.opts, signal, pollMs: () => 7777, sleep: async (ms) => {
    if (ms !== 7777) return sleep(ms);
    const isIdle = t.events().includes('watch: idle');
    slept.add(`${t.status().current?.ticket ?? 'no card'}, ${isIdle ? 'idle' : 'busy'}`);
    if (isIdle) controller.abort();
    writeFileSync(polled, '');
    return sleep(20);
  } });
  assert.deepEqual([...slept], ['KAN-2, busy', 'no card, idle']);
  assert.deepEqual([await t.column('a'), await t.column('b')], ['Blocked', 'Blocked']);
});
