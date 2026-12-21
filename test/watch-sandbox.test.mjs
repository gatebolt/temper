import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeClaude } from './helpers/fake-claude.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { fakeIncus } from './helpers/fake-incus.mjs';
import { INCUS } from './helpers/fake-vm.ts';
import { alive } from './helpers/alive.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { PLATFORM_REFUSAL } from '../lib/preflight.cjs';
import { SANDBOX_NOT_BUILT, SANDBOX_UNFINISHED_WARNING, UNSANDBOXED_WARNING, runCycle, runWatcher } from '../lib/watch.ts';
import { ROOT, TOKEN, BOT_PASSWORD, sleep, MIN, setup, result, ready, count, blockedNote, project, sessionComment, fake } from './helpers/watch-setup.mjs';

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

async function startedInContainerMode(t, opts) {
  const controller = new AbortController();
  opts.signal = controller.signal;
  opts.pollMs = () => 1;
  opts.sleep = async () => controller.abort();
  opts.env.TEMPER_SANDBOX_UNFINISHED = '1';
  await runWatcher(opts);
}

const incusCalls = (bin) => readFileSync(join(bin, 'incus.calls'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('runWatcher with incus and the switch deletes tagged leftovers, warns, and never warns unsandboxed', async () => {
  const t = await setup();
  const opts = incusReady(t);
  // No claude on the VM: the watcher must not stop for it.
  delete opts.claude;
  writeFileSync(join(opts.bin, 'incus.list.json'), JSON.stringify(LISTED));
  await startedInContainerMode(t, opts);
  assert.equal(count(t.events(), `${SANDBOX_UNFINISHED_WARNING}\n`), 1);
  assert.equal(SANDBOX_UNFINISHED_WARNING, 'watch: warning \u2014 TEMPER_SANDBOX_UNFINISHED is set: cards run in containers with no network wall and no login proxy; for the step-2 live check only');
  assert.ok(t.events().includes('watch: deleted 1 card container that a killed watcher left\n'), t.events());
  assert.equal(t.events().includes(UNSANDBOXED_WARNING), false);
  assert.equal(t.events().includes('ClaudeMissing'), false);
  const deletes = incusCalls(opts.bin).filter((c) => c[0] === 'delete');
  assert.deepEqual(deletes, [['delete', '--force', 'temper-kan-1-aaaa']]);
});

test('runWatcher in container mode says containers for more than one leftover', async () => {
  const t = await setup();
  const opts = incusReady(t);
  const more = [...LISTED, { name: 'temper-kan-2-bbbb', config: { 'user.temper.card': 'KAN-2' } }];
  writeFileSync(join(opts.bin, 'incus.list.json'), JSON.stringify(more));
  await startedInContainerMode(t, opts);
  assert.ok(t.events().includes('watch: deleted 2 card containers that a killed watcher left\n'), t.events());
});

test('runWatcher in container mode notes a container it could not delete and still starts', async () => {
  const t = await setup();
  const opts = incusReady(t, { fail: { delete: 'Error: busy' } });
  writeFileSync(join(opts.bin, 'incus.list.json'), JSON.stringify(LISTED));
  await startedInContainerMode(t, opts);
  assert.ok(t.events().includes('watch: note — could not delete the card container temper-kan-1-aaaa: delete failed: Error: busy\n'), t.events());
  assert.equal(t.events().includes('deleted 1 card container'), false);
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

// No claude given: in container mode the watcher must never start the VM's own.
function inContainer(t, extra = {}) {
  const opts = incusReady(t, { claude: t.opts.claude, ...extra });
  delete opts.claude;
  opts.sleep = t.opts.sleep;
  opts.env.TEMPER_SANDBOX_UNFINISHED = '1';
  return opts;
}

const CONTAINER = /^temper-kan-1-[0-9a-f]{8}$/;

const containerOf = (calls) => calls.find((c) => c[0] === 'launch')[2];

const emitOnly = { '*': [{ emit: 'build: task 1/1 — x' }, result()] };

test('a card in container mode runs its session in its own container, and the container is deleted after', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const opts = inContainer(t);
  assert.equal(await runCycle(opts), 'ran');
  const calls = incusCalls(opts.bin);
  const name = containerOf(calls);
  assert.match(name, CONTAINER);
  const launchAt = calls.findIndex((c) => c[0] === 'launch');
  assert.ok(calls.slice(0, launchAt).length > 0 && calls.slice(0, launchAt).every((c) => c[0] === 'query'), JSON.stringify(calls));
  assert.deepEqual(calls[launchAt], ['launch', 'temper-card', name, '-s', 'temper-cards', '-c', 'security.nesting=true',
    '-c', 'limits.memory=8GiB', '-c', 'limits.cpu=4', '-c', 'limits.processes=2000', '-d', 'root,size=40GiB',
    '-c', 'user.temper.card=KAN-1']);
  assert.deepEqual(calls[launchAt + 1], ['exec', name, '--', 'true']);
  assert.deepEqual(calls[launchAt + 2], ['file', 'push', '-r', ROOT, `${name}/opt/`]);
  const bundleAt = calls.findIndex((c) => c[0] === 'file' && c[c.length - 1] === `${name}/tmp/repo.bundle`);
  const execAt = calls.findIndex((c) => c[0] === 'exec' && c.includes('claude'));
  assert.ok(launchAt + 2 < bundleAt && bundleAt < execAt, JSON.stringify(calls));
  const exec = calls[execAt];
  const claudeArgs = exec.slice(exec.indexOf('--') + 2);
  assert.deepEqual(claudeArgs.slice(0, 2), ['-p', '/temper:card KAN-1 base=main']);
  assert.equal(claudeArgs[claudeArgs.indexOf('--plugin-dir') + 1], '/opt/temper');
  assert.equal(claudeArgs.includes('--settings'), false);
  assert.deepEqual(calls.at(-1), ['delete', '--force', name]);
  const [call] = t.calls();
  assert.equal(call.env.CLAUDE_CODE_OAUTH_TOKEN, 'temper-placeholder-login');
  assert.equal(call.env.TEMPER_CARD, 'KAN-1');
  for (const key of ['TEMPER_KANEO_KEY_FILE', 'GH_TOKEN', 'CLAUDE_ENV_FILE']) assert.equal(key in call.env, false, key);
  // With no Kaneo key in the container the session can't move its card.
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: card session ended at In Progress. Got to: KAN-1 build: task 1/1 — x'),
    t.comments('s').join('\n'));
});

test('a card container takes its limits from watch.json', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly,
    watch: '{"sandbox":"incus","sandboxLimits":{"memory":"2GiB"}}' });
  const opts = inContainer(t);
  assert.equal(await runCycle(opts), 'ran');
  const launched = incusCalls(opts.bin).find((c) => c[0] === 'launch');
  assert.deepEqual(launched.filter((a) => a.startsWith('limits.') || a.startsWith('root,')),
    ['limits.memory=2GiB', 'limits.cpu=4', 'limits.processes=2000', 'root,size=40GiB']);
});

test('no secret the watcher holds is in any incus call for a card container', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const opts = inContainer(t);
  opts.env.GH_TOKEN = 'gh-SECRET-in-the-env';
  assert.equal(await runCycle(opts), 'ran');
  const calls = readFileSync(join(opts.bin, 'incus.calls'), 'utf8');
  assert.ok(calls.includes('"exec"'), calls);
  const keys = fake.state.keys.map((k) => k.key);
  assert.ok(keys.length > 0);
  for (const secret of [TOKEN, BOT_PASSWORD, 'gh-SECRET-in-the-env', ...keys]) {
    assert.equal(calls.includes(secret), false, secret);
  }
});

test('a card in container mode says it runs unfinished, in the events and in its session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  assert.equal(await runCycle(inContainer(t)), 'ran');
  assert.ok(t.events().includes(`KAN-1 ${SANDBOX_UNFINISHED_WARNING}\n`), t.events());
  assert.ok(sessionComment(t, 's').join('\n').includes(SANDBOX_UNFINISHED_WARNING), t.comments('s').join('\n'));
});

test('a card in container mode is not started when Incus is no longer ready', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const opts = inContainer(t, { queries: { ...INCUS, 'query /1.0': 'exit 127' } });
  await assert.rejects(runCycle(opts), { name: 'WatchRefused',
    message: "the sandbox is set to incus but isn't ready: Incus isn't installed. temper status says how to fix it" });
  assert.equal(await t.column('s'), 'Ready');
  assert.deepEqual(t.comments('s'), []);
  assert.equal(incusCalls(opts.bin).some((c) => c[0] === 'launch'), false);
  assert.deepEqual(t.calls(), []);
});

test('a project card in container mode with Incus no longer ready leaves its epic and project branch alone', async () => {
  const t = await setup({ cards: project(), script: emitOnly });
  const opts = inContainer(t, { queries: { ...INCUS, 'query /1.0': 'exit 127' } });
  await assert.rejects(runCycle(opts), { name: 'WatchRefused' });
  assert.equal(await t.column('epic'), 'Ready');
  assert.equal(await t.column('a'), 'Ready');
  assert.equal(t.onRemote('refs/heads/project/kan-1-ship-it'), null);
  assert.equal(incusCalls(opts.bin).some((c) => c[0] === 'launch'), false);
});

test('a card container is deleted after its session crashes', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ exit: 3 }] } });
  const opts = inContainer(t);
  assert.equal(await runCycle(opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.match(t.events(), /^KAN-1 watch: blocked — card session exited 3$/m);
  const calls = incusCalls(opts.bin);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
});

test('a card container is deleted after its session stalls', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: 20 * MIN },
  });
  const opts = inContainer(t);
  assert.equal(await runCycle(opts), 'ran');
  assert.match(t.events(), /^KAN-1 watch: blocked — budget exceeded — stall 20 min$/m);
  assert.equal(alive(t.calls()[0].pid), false);
  const calls = incusCalls(opts.bin);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
});

test('a card container is deleted when the watcher stops mid-session', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ sleep: 30_000 }] } });
  const controller = new AbortController();
  const opts = { ...inContainer(t), sleep: undefined, signal: controller.signal };
  const running = runCycle(opts);
  await waitFor(() => t.calls().length, 'the card session');
  controller.abort();
  await running;
  const calls = incusCalls(opts.bin);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
  assert.equal(alive(t.calls()[0].pid), false);
  assert.equal(await t.column('s'), 'In Progress');
});

test('a watcher stop while a card container launches leaves the card for the next watcher and deletes it', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const controller = new AbortController();
  const opts = { ...inContainer(t, { slow: { launch: 1_000 } }), sleep: undefined, signal: controller.signal };
  const running = runCycle(opts);
  await waitFor(() => existsSync(join(opts.bin, 'incus.calls')) && incusCalls(opts.bin).some((c) => c[0] === 'launch'),
    'the launch');
  controller.abort();
  await running;
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(t.events().includes('watch: blocked'), false, t.events());
  const calls = incusCalls(opts.bin);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
  // No session was started, so none was stopped and commented on.
  assert.equal(t.comments('s').some((c) => c.startsWith('🔧 temper: Session ')), false, t.comments('s').join('\n'));
});

test('a watcher stop that kills a card container\'s launch leaves the card for the next watcher', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const controller = new AbortController();
  // The launch fails as it would with its incus client killed by the stop.
  const opts = { ...inContainer(t, { slow: { launch: 1_000 }, fail: { launch: 'Error: interrupted' } }), sleep: undefined,
    signal: controller.signal };
  const running = runCycle(opts);
  await waitFor(() => existsSync(join(opts.bin, 'incus.calls')) && incusCalls(opts.bin).some((c) => c[0] === 'launch'),
    'the launch');
  controller.abort();
  await running;
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(t.events().includes('watch: blocked'), false, t.events());
  const calls = incusCalls(opts.bin);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
});

test('a card container that fails to launch Blocks its card and is still deleted', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const opts = inContainer(t, { fail: { launch: 'Error: no space' } });
  assert.equal(await runCycle(opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: launch failed: Error: no space'), t.comments('s').join('\n'));
  const calls = incusCalls(opts.bin);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
  assert.equal(calls.some((c) => c[0] === 'exec'), false);
  assert.deepEqual(t.calls(), []);
});

test('a card container whose push fails Blocks its card and is still deleted', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const opts = inContainer(t, { fail: { file: 'Error: no space' } });
  assert.equal(await runCycle(opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: file push failed: Error: no space'), t.comments('s').join('\n'));
  const calls = incusCalls(opts.bin);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
});

test('a card container that never can run a command Blocks its card and is still deleted', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const opts = inContainer(t, { fail: { exec: 'Error: not running' } });
  assert.equal(await runCycle(opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: launch failed: the container never became ready'), t.comments('s').join('\n'));
  const calls = incusCalls(opts.bin);
  assert.equal(calls.filter((c) => c[0] === 'exec').length, 30);
  assert.equal(calls.some((c) => c[0] === 'file'), false);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
  assert.deepEqual(t.calls(), []);
});

test('a card container that cannot be deleted is noted', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const opts = inContainer(t, { fail: { delete: 'Error: busy' } });
  assert.equal(await runCycle(opts), 'ran');
  const name = containerOf(incusCalls(opts.bin));
  assert.ok(t.events().includes(`KAN-1 watch: note — could not delete the container ${name}: delete failed: Error: busy\n`),
    t.events());
});

test('a card with the sandbox off runs as before and makes no incus call', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': ready } });
  const bin = join(t.base, 'sandbox-bin');
  fakeIncus(bin, { claude: t.opts.claude });
  const opts = { ...t.opts, sandbox: 'off', env: { ...t.env, PATH: `${bin}:${t.env.PATH}`, TEMPER_SANDBOX_UNFINISHED: '1' } };
  assert.equal(await runCycle(opts), 'ran');
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  assert.equal(existsSync(join(bin, 'incus.calls')), false);
});
