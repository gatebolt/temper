import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkClaude, checkGh, checkNode, checkPlatform, PLATFORM_REFUSAL } from '../lib/preflight.cjs';
import { SAFETY_NET_VERSION } from '../lib/safety-net.ts';
import { fakeBin } from './helpers/fake-bin.mjs';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { makeRepo } from './helpers/git-fixture.mjs';
import { hermeticEnv, hermeticGit } from './helpers/hermetic.mjs';
import { REFUSES_ENV_FILES } from './helpers/safety-net.mjs';
import { tempDir } from './helpers/temp-dir.ts';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'temper-preflight');

test('macOS is refused, with no way round it; Linux passes', () => {
  assert.deepEqual(checkPlatform('darwin'), { ok: false, message: PLATFORM_REFUSAL });
  assert.match(PLATFORM_REFUSAL, /^temper runs cards /);
  assert.deepEqual(checkPlatform('linux'), { ok: true });
  const run = spawnSync(process.execPath, [BIN, 'platform'], { encoding: 'utf8', env: { PATH: process.env.PATH } });
  if (process.platform === 'darwin') {
    assert.equal(run.status, 1);
    assert.equal(run.stderr, `${PLATFORM_REFUSAL}\n`);
  } else {
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, `${process.platform} ok\n`);
  }
});

test('node below 26 is refused with the clear message', () => {
  const message = (v) => `temper needs Node 26+; found v${v}.`;
  for (const v of ['20.11.0', '22.21.0', '23.5.0', '24.0.0', '24.24.0', '25.9.9']) {
    assert.deepEqual(checkNode(v), { ok: false, message: message(v) }, v);
  }
  assert.deepEqual(checkNode('v25.9.9'), { ok: false, message: message('25.9.9') });
  for (const v of ['26.0.0', '26.15.1', '27.0.0']) assert.equal(checkNode(v).ok, true, v);
  for (const [v, status] of [['25.9.9', 1], ['26.0.0', 0]]) {
    const run = spawnSync(process.execPath, [BIN, 'node'],
      { encoding: 'utf8', env: { PATH: process.env.PATH, TEMPER_NODE_VERSION_OVERRIDE: v } });
    assert.equal(run.status, status, v);
    if (status) assert.equal(run.stderr, `${message(v)}\n`);
  }

  const r = spawnSync(process.execPath, [BIN, 'node'],
    { encoding: 'utf8', env: { PATH: process.env.PATH, TEMPER_NODE_VERSION_OVERRIDE: '20.11.0' } });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, `${message('20.11.0')}\n`);
  const r25 = spawnSync(process.execPath, [BIN, 'node'],
    { encoding: 'utf8', env: { PATH: process.env.PATH, TEMPER_NODE_VERSION_OVERRIDE: '25.9.9' } });
  assert.equal(r25.status, 1);
  assert.equal(r25.stderr, `${message('25.9.9')}\n`);
  const r26 = spawnSync(process.execPath, [BIN, 'node'],
    { encoding: 'utf8', env: { PATH: process.env.PATH, TEMPER_NODE_VERSION_OVERRIDE: '26.0.0' } });
  assert.equal(r26.status, 0, r26.stderr);
  assert.equal(r26.stdout, 'node v26.0.0 ok\n');
  const good = spawnSync(process.execPath, [BIN, 'node'], { encoding: 'utf8', env: { PATH: process.env.PATH } });
  assert.equal(good.status, 0);
});

test('gh below 2.50.0, or none, is refused with how to upgrade', () => {
  for (const v of ['2.45.0', '2.49.9', '1.99.0']) {
    const r = checkGh(`gh version ${v} (2024-01-01)\nhttps://github.com/cli/cli/releases/tag/v${v}\n`);
    assert.equal(r.ok, false, v);
    assert.match(r.message, new RegExp(`needs gh 2\\.50\\.0 or newer; found ${v.replace(/\./g, '\\.')}\\. .*install_linux\\.md`));
  }
  assert.match(checkGh('').message, /^temper needs gh 2\.50\.0 or newer, and found no gh on PATH/);
  for (const v of ['2.50.0', '2.51.0', '3.0.0']) assert.deepEqual(checkGh(`gh version ${v} (x)`), { ok: true, version: v });
  const bin = tempDir('temper-preflight-gh-');
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "gh version 2.45.0 (2024-01-01)"\n', { mode: 0o755 });
  const old = spawnSync(process.execPath, [BIN, 'gh'], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(old.status, 1);
  assert.match(old.stderr, /found 2\.45\.0/);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "gh version 2.50.0 (2024-05-29)"\n', { mode: 0o755 });
  const ok = spawnSync(process.execPath, [BIN, 'gh'], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(ok.stdout, 'gh 2.50.0 ok\n');
});

test('Claude Code below 2.1.324, which commit-pinned marketplaces need, is refused', () => {
  for (const v of ['2.1.323', '2.0.999', '1.9.400']) {
    assert.deepEqual(checkClaude(`${v} (Claude Code)\n`), {
      ok: false,
      message: `temper needs Claude Code 2.1.324 or newer; found ${v}.`,
    }, v);
  }
  assert.equal(checkClaude('').ok, false);
  for (const v of ['2.1.324', '2.1.351', '2.2.0', '3.0.0']) {
    assert.deepEqual(checkClaude(`${v} (Claude Code)`), { ok: true, version: v });
  }
});

const TOKEN = 'kaneo-SECRET-token-0123456789abcdef';
const emptyHome = () => tempDir('temper-preflight-');
const creds = (env) => new Promise((resolve) => {
  execFile(process.execPath, [BIN, 'creds'],
    { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: emptyHome(), ...env } },
    (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr }));
});

test('creds with no key file and no hand-off variables says how to create the file', async () => {
  for (const env of [{}, { TEMPER_KANEO_URL: 'http://127.0.0.1:9' }, { TEMPER_KANEO_TOKEN: TOKEN }]) {
    const r = await creds(env);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /~\/\.config\/temper\/kaneo/);
    assert.match(r.stderr, /read -rs/);
    assert.match(r.stderr, /umask 077/);
    assert.ok(!(r.stdout + r.stderr).includes(TOKEN));
  }
});

test('creds reads the key file, and refuses one others can read', async () => {
  const fake = await startFakeKaneo({ token: TOKEN });
  try {
    const home = emptyHome();
    mkdirSync(join(home, '.config', 'temper'), { recursive: true });
    const file = join(home, '.config', 'temper', 'kaneo');
    writeFileSync(file, `url=${fake.url}\nkey=${TOKEN}\n`, { mode: 0o600 });
    const ok = await creds({ HOME: home });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stdout, 'OK\n');
    chmodSync(file, 0o644);
    const bad = await creds({ HOME: home });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /chmod 600/);
    assert.ok(!(bad.stdout + bad.stderr).includes(TOKEN));
  } finally {
    await fake.close();
  }
});

test('creds against Kaneo prints only OK, or the HTTP status, and never the token', async () => {
  const fake = await startFakeKaneo({ token: TOKEN });
  try {
    const ok = await creds({ TEMPER_KANEO_URL: `${fake.url}/`, TEMPER_KANEO_TOKEN: TOKEN });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stdout, 'OK\n');
    assert.equal(ok.stderr, '');
    assert.deepEqual(fake.requests.map((r) => `${r.method} ${r.path}`), ['GET /api/workspace']);

    const bad = await creds({ TEMPER_KANEO_URL: fake.url, TEMPER_KANEO_TOKEN: `${TOKEN}-wrong` });
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, 'kaneo: HTTP 401\n');
    assert.ok(!(bad.stdout + bad.stderr).includes(TOKEN));
  } finally {
    await fake.close();
  }
  const down = await creds({ TEMPER_KANEO_URL: fake.url, TEMPER_KANEO_TOKEN: TOKEN });
  assert.equal(down.status, 1);
  assert.match(down.stdout, /^kaneo: unreachable \(/);
  assert.ok(!(down.stdout + down.stderr).includes(TOKEN));
});

// Node's env proxy reaches an http:// URL by CONNECT (Node 22) or by a plain proxied request (Node 26);
// a real proxy takes both, and so does this one, which forwards to the fake Kaneo.
test('creds goes through HTTP_PROXY when one is set', async () => {
  const fake = await startFakeKaneo({ token: TOKEN });
  const targets = [];
  const proxy = http.createServer((req, res) => {
    const target = new URL(req.url);
    targets.push(target.host);
    const upstream = http.request({
      host: '127.0.0.1', port: Number(new URL(fake.url).port), method: req.method,
      path: target.pathname + target.search, headers: req.headers },
      (up) => { res.writeHead(up.statusCode, up.headers); up.pipe(res); });
    upstream.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  proxy.on('connect', (req, client, head) => {
    targets.push(req.url);
    const upstream = net.connect(Number(new URL(fake.url).port), '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  try {
    const r = await creds({
      TEMPER_KANEO_URL: 'http://kaneo.invalid:5173', TEMPER_KANEO_TOKEN: TOKEN,
      HTTP_PROXY: `http://127.0.0.1:${proxy.address().port}` });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.stdout, 'OK\n');
    assert.deepEqual(targets, ['kaneo.invalid:5173']);
    assert.deepEqual(fake.requests.map((q) => `${q.method} ${q.path}`), ['GET /api/workspace']);
    assert.ok(!(r.stdout + r.stderr).includes(TOKEN));
  } finally {
    proxy.closeAllConnections?.();
    await new Promise((resolve) => proxy.close(resolve));
    await fake.close();
  }
});

const SETTINGS = (gates) => `# temper\n\n- Install: none\n- Gates: ${gates}\n`;

function repoToSetUp() {
  const base = tempDir('temper-preflight-gates-');
  const repo = makeRepo(join(base, 'repo'));
  const draft = join(base, 'draft.md');
  const script = join(base, 'script.js');
  writeFileSync(script, REFUSES_ENV_FILES);
  // The fake npm leaves what an install of the pinned version leaves.
  fakeBin(join(base, 'bin'), 'npm', `#!/bin/sh
pkg="$3/node_modules/cc-safety-net"
mkdir -p "$pkg/dist/bin"
printf '{ "version": "${SAFETY_NET_VERSION}" }' > "$pkg/package.json"
cp '${script}' "$pkg/dist/bin/cc-safety-net.js"
`);
  const env = hermeticEnv(base, { PATH: `${join(base, 'bin')}:${process.env.PATH}`, HOME: join(base, 'home') });
  const gates = (text) => {
    writeFileSync(draft, text);
    return spawnSync(process.execPath, [BIN, 'gates', draft], { cwd: repo, env, encoding: 'utf8' });
  };
  return { repo, gates };
}

test('gates says OK when both guards let every gate through, and leaves the repo as it was', () => {
  const { repo, gates } = repoToSetUp();
  const r = gates(SETTINGS('pnpm lint; pnpm test'));
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, 'OK\n', '']);
  assert.equal(hermeticGit(['-C', repo, 'worktree', 'list']).toString().trim().split('\n').length, 1);
  assert.equal(hermeticGit(['-C', repo, 'status', '--porcelain']).toString(), '');
});

test('gates names each gate that a guard refuses, which guard, and why', () => {
  const { gates } = repoToSetUp();
  const r = gates(SETTINGS('[ -f .env ] || cp .env.example .env; temper status; pnpm test'));
  assert.equal(r.status, 1);
  assert.equal(r.stdout, [
    '[ -f .env ] || cp .env.example .env',
    'refused by CC Safety Net: Access to a sensitive path is not allowed. (rule secret.basename.env)',
    'temper status',
    "refused by temper's own guard: temper is the watcher's, never a card session's",
    '',
  ].join('\n'));
});

test('gates that are none are OK, and a draft without a Gates line is refused', () => {
  const { gates } = repoToSetUp();
  assert.deepEqual([gates(SETTINGS('none')).status, gates('# temper\n').status], [0, 1]);
  assert.match(gates('# temper\n').stderr, /no "- Gates:" line/);
  assert.match(gates(SETTINGS(';')).stderr, /names no command/);
});

test('a check of the gates that was killed is cleared by the next one', () => {
  const { repo, gates } = repoToSetUp();
  hermeticGit(['-C', repo, 'worktree', 'add', '-q', '--detach', '--lock', join(repo, '.claude', 'worktrees', 'gate-check')]);
  assert.equal(gates(SETTINGS('pnpm test')).stdout, 'OK\n');
  assert.equal(hermeticGit(['-C', repo, 'worktree', 'list']).toString().trim().split('\n').length, 1);
});
