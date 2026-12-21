import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeClaude } from './helpers/fake-claude.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { fakeIncus } from './helpers/fake-incus.mjs';
import { PLATFORM_REFUSAL } from '../lib/preflight.cjs';
import { runCycle, runWatcher } from '../lib/watch.ts';
import { CONTAINERS_REFUSED, SANDBOX_NOT_BUILT, SANDBOX_UNFINISHED_WARNING, UNSANDBOXED_WARNING } from '../lib/watch/refusals.ts';
import { setup, count, team, settle } from './helpers/watch-setup.mjs';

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

// A PATH of only this folder keeps a real docker or incus on the developer's machine out of the run.
function sandboxedOn(t, incus) {
  const bin = join(t.base, 'sandbox-bin');
  fakeBin(bin, 'incus', incus);
  return { ...t.opts, sandbox: 'incus', sleep: async () => {}, env: { ...t.env, PATH: bin } };
}

test('runWatcher with the sandbox set to incus and Incus not ready refuses, and builds nothing', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  await assert.rejects(runWatcher(sandboxedOn(t, '#!/bin/sh\nexit 127\n')), { name: 'WatchRefused' });
  assert.ok(t.events().includes("watch: refused — the sandbox is set to incus but isn't ready: Incus isn't installed. temper status says how to fix it"), t.events());
  assert.equal(t.events().includes(UNSANDBOXED_WARNING), false);
  assert.deepEqual(t.calls(), []);
});

const NOT_BUILT = "the sandbox is set to incus, but the network wall and login proxy (TEMPER-1 step 3) aren't built yet: run temper sandbox off to run cards on the VM";

test('SANDBOX_NOT_BUILT names step 3', () => assert.equal(SANDBOX_NOT_BUILT, NOT_BUILT));

// Incus's socket exists and its queries answer as on a ready VM.
function incusReady(t, extra = {}) {
  const socket = join(t.base, 'incus.socket');
  writeFileSync(socket, '', { mode: 0o600 });
  const bin = join(t.base, 'sandbox-bin');
  fakeIncus(bin, { claude: fakeClaude(join(t.base, 'unused-claude')), ...extra });
  return { ...t.opts, sandbox: 'incus', sleep: async () => {}, env: { ...t.env, PATH: bin, INCUS_SOCKET: socket }, bin };
}

test('runWatcher with the sandbox set to incus and Incus ready still refuses: not built yet', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  for (const value of [undefined, 'true', 'yes', '', ' 1']) {
    const opts = incusReady(t);
    if (value !== undefined) opts.env.TEMPER_SANDBOX_UNFINISHED = value;
    await assert.rejects(runWatcher(opts), { name: 'WatchRefused' });
  }
  assert.equal(count(t.events(), `watch: refused — ${NOT_BUILT}`), 5, t.events());
  assert.equal(t.events().includes(UNSANDBOXED_WARNING), false);
  assert.equal(t.events().includes(SANDBOX_UNFINISHED_WARNING), false);
  assert.deepEqual(t.calls(), []);
});

const LISTED = [{ name: 'temper-kan-1-aaaa', config: { 'user.temper.card': 'KAN-1' } }, { name: 'someone-elses', config: {} }];

test('runWatcher with incus and the switch refuses: role sessions do not run in containers yet', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const opts = incusReady(t);
  delete opts.claude;
  writeFileSync(join(opts.bin, 'incus.list.json'), JSON.stringify(LISTED));
  opts.env.TEMPER_SANDBOX_UNFINISHED = '1';
  await assert.rejects(runWatcher(opts), { name: 'WatchRefused', message: CONTAINERS_REFUSED });
  assert.ok(t.events().includes("watch: refused — role sessions don't run in containers yet (TEMPER-1); "
    + 'unset TEMPER_SANDBOX_UNFINISHED\n'), t.events());
  assert.equal(t.events().includes(UNSANDBOXED_WARNING), false);
  assert.deepEqual(t.calls(), []);
  assert.equal(await t.column('s'), 'Ready');
});

test('runWatcher refuses a sandbox type it doesn\'t know, naming the allowed ones, and builds nothing', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  // Given straight to runWatcher, so watch.json's own check never sees them.
  for (const sandbox of ['proxmox', true]) {
    await assert.rejects(runWatcher({ ...t.opts, sleep: async () => {}, sandbox }), { name: 'WatchRefused' });
  }
  const said = `watch: refused — the sandbox is set to "proxmox", which isn't one of "off", "incus"`;
  assert.ok(t.events().includes(said), t.events());
  assert.ok(t.events().includes('watch: refused — the sandbox is set to true, which isn\'t one of "off", "incus"'), t.events());
  assert.equal(t.events().includes(UNSANDBOXED_WARNING), false);
  assert.deepEqual(t.calls(), []);
});

test('a card with the sandbox off runs as before and makes no incus call', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: team() });
  const bin = join(t.base, 'sandbox-bin');
  fakeIncus(bin, { claude: t.opts.claude });
  const opts = { ...t.opts, sandbox: 'off', env: { ...t.env, PATH: `${bin}:${t.env.PATH}`, TEMPER_SANDBOX_UNFINISHED: '1' } };
  await settle(opts);
  assert.equal(t.ghState().prs.length, 1);
  assert.equal(existsSync(join(bin, 'incus.calls')), false);
});
