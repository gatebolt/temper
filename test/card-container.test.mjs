import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  CLAUDE_PLACEHOLDER,
  DEFAULT_SANDBOX_LIMITS,
  containerName,
  launch,
  pushPlugin,
  pushRepo,
  remove,
  removeLeftovers,
  repoIn,
  sessionCommand,
} from '../lib/card-container.ts';
import { makeRepo } from './helpers/git-fixture.mjs';
import { tempDir } from './helpers/temp-dir.ts';

// A fake `run` that records every call and answers from `answer`, which gets [cmd, args].
function fake(answer = () => ({})) {
  const calls = [];
  const run = async (cmd, args) => {
    calls.push([cmd, args]);
    return { status: 0, stdout: '', stderr: '', ...answer(cmd, args) };
  };
  return { run, calls };
}

const AS_USER = ['--user', '1000', '--group', '1000', '--cwd', '/home/ubuntu', '--env', 'HOME=/home/ubuntu'];
const inside = (name, ...cmd) => ['incus', ['exec', name, ...AS_USER, '--', ...cmd]];
const asRoot = (name, ...cmd) => ['incus', ['exec', name, '--', ...cmd]];

test('containerName lowercases the ticket and takes 8 characters of the run id', () => {
  assert.equal(containerName('TEMPER-12', 'abcdef0123456789'), 'temper-temper-12-abcdef01');
});

test('repoIn is under the home folder by the clone folder name', () => {
  assert.equal(repoIn('/srv/loop/app'), '/home/ubuntu/app');
});

// Records each pause instead of waiting.
function pauses() {
  const waited = [];
  return { waited, pause: async (ms) => { waited.push(ms); } };
}

test('launch passes the image, pool, limits and tag, then checks the container can run a command', async () => {
  const { run, calls } = fake();
  await launch(run, { name: 'n', ticket: 'TEMPER-12', limits: DEFAULT_SANDBOX_LIMITS, ...pauses() });
  assert.deepEqual(calls, [
    ['incus', ['launch', 'temper-card', 'n', '-s', 'temper-cards', '-c', 'security.nesting=true', '-c', 'limits.memory=8GiB',
      '-c', 'limits.cpu=4', '-c', 'limits.processes=2000', '-d', 'root,size=40GiB', '-c', 'user.temper.card=TEMPER-12']],
    asRoot('n', 'true'),
  ]);
});

test('launch waits a second between tries until the container can run a command', async () => {
  let tries = 0;
  const { run, calls } = fake((cmd, args) => (args[0] === 'exec' && ++tries < 3 ? { status: 1, stderr: 'not yet' } : {}));
  const { waited, pause } = pauses();
  await launch(run, { name: 'n', ticket: 'T-1', limits: DEFAULT_SANDBOX_LIMITS, pause });
  assert.deepEqual(calls.slice(1), [asRoot('n', 'true'), asRoot('n', 'true'), asRoot('n', 'true')]);
  assert.deepEqual(waited, [1000, 1000]);
});

test('launch gives up after 30 tries when the container never can run a command', async () => {
  const { run, calls } = fake((cmd, args) => (args[0] === 'exec' ? { status: 1, stderr: 'not yet' } : {}));
  const { waited, pause } = pauses();
  await assert.rejects(launch(run, { name: 'n', ticket: 'T-1', limits: DEFAULT_SANDBOX_LIMITS, pause }),
    { message: 'launch failed: the container never became ready' });
  assert.equal(calls.length, 31);
  assert.equal(waited.length, 29);
});

test('launch fails with the first stderr line', async () => {
  const { run } = fake(() => ({ status: 1, stderr: 'Error: boom\nmore' }));
  await assert.rejects(launch(run, { name: 'n', ticket: 'T-1', limits: DEFAULT_SANDBOX_LIMITS, ...pauses() }),
    { message: 'launch failed: Error: boom' });
});

test('a failure with no stderr names the exit status', async () => {
  const { run } = fake(() => ({ status: 3 }));
  await assert.rejects(remove(run, 'n'), { message: 'delete failed: exit status 3' });
});

function clone(name = 'app', main = 'main') {
  const dir = join(tempDir('temper-cc-'), name);
  makeRepo(dir);
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://u:tok-SECRET@github.com/o/app.git']);
  for (const ref of [main, 'dev']) execFileSync('git', ['-C', dir, 'update-ref', `refs/remotes/origin/${ref}`, 'HEAD']);
  execFileSync('git', ['-C', dir, 'branch', 'feat/temper-12-x']);
  return dir;
}

// The host's own credential-free remote; the clone's origin carries a token that must never be used.
const REMOTE = 'https://github.com/o/app-from-host.git';

async function pushed(opts, main = 'main') {
  const dir = clone('app', main);
  const tmpDir = tempDir('temper-cc-tmp-');
  const bundle = join(tmpDir, 'repo.bundle');
  let heads = '';
  const { run, calls } = fake((cmd, args) => {
    if (args[0] === 'file') heads = execFileSync('git', ['bundle', 'list-heads', bundle], { encoding: 'utf8' });
    return {};
  });
  const path = await pushRepo(run, { name: 'n', clone: dir, main, base: main, remote: REMOTE, tmpDir, ...opts });
  return { path, calls, heads, bundle };
}

test('pushRepo bundles the refs, fills the repo from it with the host\'s remote and keeps the clone\'s secret out', async () => {
  const { path, calls, heads, bundle } = await pushed({ branch: 'feat/temper-12-x' });
  assert.equal(path, '/home/ubuntu/app');
  assert.deepEqual(heads.split('\n').filter(Boolean).map((l) => l.split(' ')[1]).sort(), ['refs/heads/feat/temper-12-x', 'refs/remotes/origin/main']);
  assert.deepEqual(calls, [
    ['incus', ['file', 'push', bundle, 'n/tmp/repo.bundle']],
    asRoot('n', 'chown', '1000:1000', '/tmp/repo.bundle'),
    inside('n', 'git', 'init', '-q', '-b', 'main', '/home/ubuntu/app'),
    inside('n', 'git', '-C', '/home/ubuntu/app', 'remote', 'add', 'origin', REMOTE),
    inside('n', 'git', '-C', '/home/ubuntu/app', 'fetch', '-q', '/tmp/repo.bundle',
      '+refs/remotes/origin/*:refs/remotes/origin/*', '+refs/heads/*:refs/remotes/origin/*'),
    inside('n', 'git', '-C', '/home/ubuntu/app', 'branch', 'feat/temper-12-x', 'origin/feat/temper-12-x'),
    inside('n', 'git', '-C', '/home/ubuntu/app', 'checkout', '-q', 'main'),
    asRoot('n', 'rm', '-f', '/tmp/repo.bundle'),
  ]);
  assert.ok(!JSON.stringify(calls).includes('tok-SECRET'));
  assert.equal(existsSync(bundle), false);
});

test('pushRepo uses the default branch it is given, for a repo whose default is master', async () => {
  const { calls, heads } = await pushed({}, 'master');
  assert.deepEqual(heads.trim().split('\n').map((l) => l.split(' ')[1]), ['refs/remotes/origin/master']);
  assert.deepEqual(calls[2], inside('n', 'git', 'init', '-q', '-b', 'master', '/home/ubuntu/app'));
  assert.deepEqual(calls[5], inside('n', 'git', '-C', '/home/ubuntu/app', 'checkout', '-q', 'master'));
  assert.ok(!JSON.stringify(calls).includes('"main"'), JSON.stringify(calls));
});

test('pushRepo without a branch creates no local branch', async () => {
  assert.ok(!(await pushed({})).calls.some(([, a]) => a.includes('branch')));
});

test('pushRepo without a branch bundles only origin/main, and adds a different base', async () => {
  assert.deepEqual((await pushed({})).heads.trim().split('\n').map((l) => l.split(' ')[1]), ['refs/remotes/origin/main']);
  const dev = await pushed({ base: 'dev' });
  assert.deepEqual(dev.heads.trim().split('\n').map((l) => l.split(' ')[1]).sort(), ['refs/remotes/origin/dev', 'refs/remotes/origin/main']);
});

test('pushRepo still deletes the bundle when a call fails', async () => {
  const dir = clone();
  const tmpDir = tempDir('temper-cc-tmp-');
  const { run, calls } = fake((cmd, args) => (args.includes('chown') ? { status: 1, stderr: 'nope' } : {}));
  await assert.rejects(pushRepo(run, { name: 'n', clone: dir, main: 'main', base: 'main', remote: REMOTE, tmpDir }),
    { message: 'chown failed: nope' });
  assert.equal(existsSync(join(tmpDir, 'repo.bundle')), false);
  assert.equal(calls.length, 2);
});

test('pushPlugin copies the folder in, renames it, locks it down and leaves it readable by the card user', async () => {
  const { run, calls } = fake();
  await pushPlugin(run, { name: 'n', pluginDir: '/x/plugin' });
  assert.deepEqual(calls, [
    ['incus', ['file', 'push', '-r', '/x/plugin', 'n/opt/']],
    asRoot('n', 'mv', '/opt/plugin', '/opt/temper'),
    asRoot('n', 'chown', '-R', '0:0', '/opt/temper'),
    asRoot('n', 'chmod', '-R', 'a+rX,go-w', '/opt/temper'),
  ]);
});

test('pushPlugin skips the rename when the folder is already called temper', async () => {
  const { run, calls } = fake();
  await pushPlugin(run, { name: 'n', pluginDir: '/x/temper' });
  assert.equal(calls.length, 3);
  assert.ok(!calls.some(([, a]) => a.includes('mv')));
});

test('sessionCommand runs claude as the card user with the placeholder login', () => {
  assert.equal(CLAUDE_PLACEHOLDER, 'temper-placeholder-login');
  assert.deepEqual(sessionCommand({ name: 'n', cwd: '/home/ubuntu/app', ticket: 'TEMPER-12', sessionId: 'sid', claudeArgs: ['-p', 'hi'] }), {
    command: 'incus',
    args: ['exec', 'n', '--user', '1000', '--group', '1000', '--cwd', '/home/ubuntu/app', '--env', 'HOME=/home/ubuntu',
      '--env', 'PATH=/home/ubuntu/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      '--env', 'TEMPER_CARD=TEMPER-12', '--env', 'TEMPER_SESSION_ID=sid',
      '--env', 'CLAUDE_CODE_OAUTH_TOKEN=temper-placeholder-login', '--', 'claude', '-p', 'hi'],
  });
});

test('remove force-deletes the container', async () => {
  const { run, calls } = fake();
  await remove(run, 'n');
  assert.deepEqual(calls, [['incus', ['delete', '--force', 'n']]]);
});

const LISTED = JSON.stringify([
  { name: 'temper-a-1', config: { 'user.temper.card': 'A-1' } },
  { name: 'temper-card-build', config: {} },
  { name: 'temper-b-2', config: { 'user.temper.card': 'B-2' } },
]);

test('removeLeftovers deletes only tagged containers and reports the failures', async () => {
  const { run, calls } = fake((cmd, args) => {
    if (args[0] === 'list') return { stdout: LISTED };
    return args.includes('temper-b-2') ? { status: 1, stderr: 'busy' } : {};
  });
  assert.deepEqual(await removeLeftovers(run), {
    deleted: ['temper-a-1'],
    failed: [{ name: 'temper-b-2', why: 'delete failed: busy' }],
  });
  assert.deepEqual(calls, [
    ['incus', ['list', '--format', 'json']],
    ['incus', ['delete', '--force', 'temper-a-1']],
    ['incus', ['delete', '--force', 'temper-b-2']],
  ]);
});

test('removeLeftovers rejects when the list fails', async () => {
  const { run } = fake(() => ({ status: 1, stderr: 'down' }));
  await assert.rejects(removeLeftovers(run), { message: 'list failed: down' });
});
