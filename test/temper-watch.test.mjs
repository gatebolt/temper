import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeBin } from './helpers/fake-bin.mjs';
import { hermeticEnv } from './helpers/hermetic.mjs';
import { install, status, uninstall, unitText } from '../lib/service.mjs';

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

test('install writes the unit with absolute paths, enables it and restarts it', () => {
  const t = setup();
  install({ home: t.home, platform: 'linux', env: t.env });
  assert.equal(readFileSync(t.unit, 'utf8'),
    unitText({ node: process.execPath, plugin: ROOT, claude: t.claude, home: t.home }));
  const text = readFileSync(t.unit, 'utf8');
  assert.ok(text.includes(`ExecStart="${process.execPath}" "${ROOT}/bin/temper-watch" "run" "--claude" "${t.claude}"\n`), text);
  assert.match(text, /Restart=on-failure\nRestartSec=30\n/);
  assert.ok(text.includes(`Environment="PATH=${dirname(process.execPath)}:${t.bin}:/usr/local/bin:/usr/bin:/bin"\n`), text);
  assert.deepEqual(t.calls('loginctl'), [`show-user ${os.userInfo().username} -p Linger`]);
  assert.deepEqual(t.calls('systemctl'), ['--user daemon-reload', '--user enable temper-watch', '--user restart temper-watch']);
});

test('install over a running watcher restarts it, so the new version runs', () => {
  const t = setup();
  install({ home: t.home, platform: 'linux', env: t.env });
  install({ home: t.home, platform: 'linux', env: t.env });
  assert.deepEqual(t.calls('systemctl').filter((c) => c.includes('restart')),
    ['--user restart temper-watch', '--user restart temper-watch']);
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
  assert.deepEqual(t.calls('systemctl').slice(3), ['--user disable --now temper-watch', '--user daemon-reload']);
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

test('status prints acting as and skipped boards', () => {
  const t = setup();
  const state = join(t.home, '.local', 'state', 'temper-watch');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'status.json'), JSON.stringify({
    current: null, queue: [], prs: [], blocked: [], paused: [], kaneoRequestsLastMinute: 0,
    actingAs: { name: 'AI Snr Dev', email: 'ai-snr-dev@gatebolt.com' },
    skipped: [{ name: 'APP (o/other)', reason: 'AI Snr Dev has extra right task:delete' },
      { name: 'OPS (o/ops)', reason: "AI Snr Dev isn't a member: run /temper:setup" }],
  }));
  const out = status({ home: t.home, env: t.env });
  assert.match(out, /^acting as: AI Snr Dev \(ai-snr-dev@gatebolt\.com\)$/m);
  assert.match(out, /^skipped: APP \(o\/other\): AI Snr Dev has extra right task:delete; /m);
  assert.match(out, /OPS \(o\/ops\): AI Snr Dev isn't a member: run \/temper:setup$/m);
  writeFileSync(join(state, 'status.json'), JSON.stringify({ actingAs: null, skipped: [] }));
  assert.match(status({ home: t.home, env: t.env }), /^skipped: none$/m);
});
