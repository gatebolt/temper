import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fakeBin } from './helpers/fake-bin.mjs';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { install, status, uninstall, unitText } from '../lib/service.ts';

const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));

function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'temper-wsvc-')));
  const home = join(base, 'home');
  const bin = join(base, 'bin');
  mkdirSync(home, { recursive: true });
  fakeBin(bin, 'loginctl', `#!/bin/sh\necho "$@" >> "${bin}/loginctl.calls"\necho "Linger=\${FAKE_LINGER:-yes}"\n`);
  fakeBin(bin, 'gh', '#!/bin/sh\necho "gh version ${FAKE_GH_VERSION:-2.50.0} (2024-05-29)"\n');
  fakeBin(bin, 'systemctl', `#!/bin/sh\necho "$@" >> "${bin}/systemctl.calls"\n[ "$2" = is-active ] && echo active\nexit 0\n`);
  const claude = fakeBin(bin, 'claude', '#!/bin/sh\nexit 0\n');
  const env = hermeticEnv(base, { PATH: `${bin}:${process.env.PATH}`, HOME: home });
  const calls = (name) => (existsSync(join(bin, `${name}.calls`))
    ? readFileSync(join(bin, `${name}.calls`), 'utf8').split('\n').filter(Boolean) : []);
  return { base, home, bin, claude, env, calls, unit: join(home, '.config', 'systemd', 'user', 'temper-watch.service') };
}

test('install writes the unit with absolute paths and enables it', () => {
  const t = setup();
  install({ home: t.home, platform: 'linux', env: t.env });
  assert.equal(readFileSync(t.unit, 'utf8'),
    unitText({ node: process.execPath, plugin: ROOT, claude: t.claude, home: t.home }));
  const text = readFileSync(t.unit, 'utf8');
  assert.ok(text.includes(`ExecStart="${process.execPath}" "${ROOT}/bin/temper-watch" "run" "--claude" "${t.claude}"\n`), text);
  assert.match(text, /Restart=on-failure\nRestartSec=30\n/);
  assert.ok(text.includes(`Environment="PATH=${dirname(process.execPath)}:${t.bin}:/usr/local/bin:/usr/bin:/bin"\n`), text);
  assert.deepEqual(t.calls('loginctl'), [`show-user ${os.userInfo().username} -p Linger`]);
  assert.deepEqual(t.calls('systemctl'), ['--user daemon-reload', '--user enable --now temper-watch']);
});

test('install with lingering off says to turn it on with sudo, and writes nothing', () => {
  const t = setup();
  const user = os.userInfo().username;
  assert.throws(() => install({ home: t.home, platform: 'linux', env: { ...t.env, FAKE_LINGER: 'no' } }),
    { message: new RegExp(`lingering is off for ${user}.*\`sudo loginctl enable-linger ${user}\``) });
  assert.equal(existsSync(t.unit), false);
  assert.deepEqual(t.calls('systemctl'), []);
});

test('install and run refuse a gh older than 2.50.0, saying how to upgrade', () => {
  const t = setup();
  const env = { ...t.env, FAKE_GH_VERSION: '2.45.0' };
  assert.throws(() => install({ home: t.home, platform: 'linux', env }),
    { message: /needs gh 2\.50\.0 or newer; found 2\.45\.0\. .*install_linux\.md/ });
  assert.equal(existsSync(t.unit), false);
  const r = spawnSync(process.execPath, [join(ROOT, 'bin', 'temper-watch'), 'run'], { env, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /needs gh 2\.50\.0 or newer; found 2\.45\.0/);
});

test('the unit puts node\'s folder first on PATH and quotes paths per systemd rules', () => {
  const text = unitText({ node: '/opt/n v/bin/node', plugin: '/p 100%/temper', claude: '/c/"x"/claude' });
  assert.ok(text.includes('ExecStart="/opt/n v/bin/node" "/p 100%%/temper/bin/temper-watch" "run" "--claude" "/c/\\"x\\"/claude"\n'), text);
  assert.ok(text.includes('Environment="PATH=/opt/n v/bin:/c/\\"x\\":/usr/local/bin:/usr/bin:/bin"\n'), text);
  const dollar = unitText({ node: '/n/node', plugin: '/a$b', claude: '/c/claude' });
  assert.ok(dollar.includes('"/a$$b/bin/temper-watch"'), dollar);
});

test('install refuses macOS and any non-Linux platform, and a missing claude', () => {
  const t = setup();
  assert.throws(() => install({ home: t.home, platform: 'darwin', env: t.env }), { name: 'MacosRefused' });
  assert.throws(() => install({ home: t.home, platform: 'win32', env: t.env }), /win32/);
  assert.throws(() => install({ home: t.home, platform: 'linux', env: { PATH: join(t.base, 'empty') } }),
    /claude not found/);
  assert.equal(existsSync(t.unit), false);
  assert.deepEqual(t.calls('systemctl'), []);
});

test('uninstall disables and removes the unit', () => {
  const t = setup();
  install({ home: t.home, platform: 'linux', env: t.env });
  uninstall({ home: t.home, env: t.env });
  assert.equal(existsSync(t.unit), false);
  assert.deepEqual(t.calls('systemctl').slice(2), ['--user disable --now temper-watch', '--user daemon-reload']);
});

test('status prints service state, the status file and the last 20 events', () => {
  const t = setup();
  const state = join(t.home, '.local', 'state', 'temper-watch');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'status.json'), JSON.stringify({
    current: { ticket: 'KAN-3', phase: 'build' }, queue: ['KAN-4'],
    prs: [{ ticket: 'KAN-2', url: 'https://github.com/o/app/pull/9', phase: 'ci' }],
    blocked: ['KAN-1'], paused: [], kaneoRequestsLastMinute: 7,
  }));
  writeFileSync(join(state, 'events.log'), `${Array.from({ length: 25 }, (_, i) => `line ${i}`).join('\n')}\n`);
  const out = status({ home: t.home, env: t.env });
  assert.match(out, /^service: active\n/);
  assert.match(out, /current: KAN-3 \(build\)/);
  assert.match(out, /queue: KAN-4/);
  assert.match(out, /open PRs: KAN-2 ci https:\/\/github.com\/o\/app\/pull\/9/);
  assert.match(out, /Blocked: KAN-1/);
  assert.match(out, /Paused: none/);
  assert.match(out, /Kaneo requests in the last minute: 7/);
  assert.match(out, /last events:\nline 5\n/);
  assert.match(out, /line 24$/);
  assert.doesNotMatch(out, /line 4\n/);
});

test('status reads a file an older watcher wrote, with only some of the fields', () => {
  const t = setup();
  const state = join(t.home, '.local', 'state', 'temper-watch');
  mkdirSync(state, { recursive: true });
  for (const [saved, current] of [[{}, 'idle'], [{ current: { ticket: 'KAN-3' } }, 'KAN-3 (building)']]) {
    writeFileSync(join(state, 'status.json'), JSON.stringify(saved));
    const out = status({ home: t.home, env: t.env });
    assert.ok(out.includes(`current: ${current}\nqueue: none\nopen PRs: none\nBlocked: none\nPaused: none\n`), out);
    assert.doesNotMatch(out, /undefined|Invalid Date|NaN/);
  }
});

// Runs a copy of the plugin whose version can change, until it exits. `during` gets its manifest and its events.
async function runCopy(t, during = () => {}) {
  const fake = await startFakeKaneo({ token: 'tok' });
  const plugin = join(t.base, 'plugin');
  for (const dir of ['bin', 'lib', 'package.json']) cpSync(join(ROOT, dir), join(plugin, dir), { recursive: true });
  const manifest = join(plugin, '.claude-plugin', 'plugin.json');
  mkdirSync(dirname(manifest), { recursive: true });
  writeFileSync(manifest, '{"version": "0.17.0"}');
  mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
  writeFileSync(join(t.home, '.config', 'temper', 'kaneo'), `url=${fake.url}\nkey=tok\n`, { mode: 0o600 });
  // Linux to the watcher wherever the test runs, with the poll wait cut short.
  const preload = join(t.base, 'preload.mjs');
  writeFileSync(preload, `Object.defineProperty(process, 'platform', { value: 'linux' });
const wait = globalThis.setTimeout;
globalThis.setTimeout = (run, ms, ...args) => wait(run, Math.min(ms, 100), ...args);
`);
  const log = join(t.home, '.local', 'state', 'temper-watch', 'events.log');
  const events = () => (existsSync(log) ? readFileSync(log, 'utf8') : '');
  const child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, join(plugin, 'bin', 'temper-watch'), 'run'],
    { env: t.env, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  try {
    await during({ manifest, events, child });
    await waitFor(() => child.exitCode !== null, 'the watcher to exit');
    return { code: await exited, events: events(), stderr };
  } finally {
    child.kill('SIGKILL');
    await fake.close();
  }
}

test('run exits 75 on a new version, so systemd starts it again, and does not log that as a stop', async () => {
  const r = await runCopy(setup(), async ({ manifest, events, child }) => {
    await waitFor(() => events().includes('watch: started') || child.exitCode !== null, 'the watcher to start');
    writeFileSync(manifest, '{"version": "0.18.0"}');
  });
  assert.equal(r.code, 75, r.stderr + r.events);
  assert.match(r.events, /watch: installed version changed from 0\.17\.0 to 0\.18\.0, restarting\n$/);
  assert.doesNotMatch(r.events, /watch: stopped/);
});

test('run reads its version before anything else, so an update while it starts is noticed', async () => {
  const t = setup();
  const manifest = join(t.base, 'plugin', '.claude-plugin', 'plugin.json');
  fakeBin(t.bin, 'gh', `#!/bin/sh\necho '{"version": "0.18.0"}' > '${manifest}'\necho "gh version 2.50.0 (2024-05-29)"\n`);
  const r = await runCopy(t);
  assert.equal(r.code, 75, r.stderr + r.events);
  assert.match(r.events, /watch: started — temper 0\.17\.0\n/);
});

test('run refuses a 0644 key file', () => {
  const t = setup();
  mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
  writeFileSync(join(t.home, '.config', 'temper', 'kaneo'), 'url=http://127.0.0.1:1\nkey=SECRET-KEY\n', { mode: 0o644 });
  const r = spawnSync(process.execPath, [join(ROOT, 'bin', 'temper-watch'), 'run'], { env: t.env, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /chmod 600/);
  assert.doesNotMatch(r.stderr + r.stdout, /SECRET-KEY/);
});
