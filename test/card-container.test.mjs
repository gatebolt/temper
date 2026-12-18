import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_SANDBOX_LIMITS, containerName, prepare, remove, removeLeftovers } from '../lib/card-container.ts';
import { makeRepo } from './helpers/git-fixture.mjs';
import { tempDir } from './helpers/temp-dir.ts';

// `answer` gets [cmd, args].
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

function pauses() {
  const waited = [];
  return { waited, pause: async (ms) => { waited.push(ms); } };
}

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

// Runs prepare with `answer` behind the fake; `heads` is the bundle's refs when it was pushed.
async function prepared(opts = {}, { main = 'main', answer = () => ({}), pause = pauses().pause } = {}) {
  const dir = clone('app', main);
  const tmpDir = tempDir('temper-cc-tmp-');
  const bundle = join(tmpDir, 'repo.bundle');
  let heads = '';
  const { run, calls } = fake((cmd, args) => {
    if (args[0] === 'file' && args[2] === bundle) heads = execFileSync('git', ['bundle', 'list-heads', bundle], { encoding: 'utf8' });
    return answer(cmd, args);
  });
  const o = { name: 'n', ticket: 'TEMPER-12', limits: DEFAULT_SANDBOX_LIMITS, pause, pluginDir: '/x/plugin', clone: dir,
    main, base: main, remote: REMOTE, tmpDir, sessionId: 'sid', claudeArgs: ['-p', 'hi'], ...opts };
  const out = prepare(run, o);
  return { out, calls, heads: () => heads, bundle, tmpDir };
}
const headsOf = (heads) => heads.split('\n').filter(Boolean).map((l) => l.split(' ')[1]).sort();
// prepare's calls: launch and its ready check, then the plugin's, then the repo's.
const LAUNCHED = 2;
const PLUGGED = LAUNCHED + 4;

test('prepare launches with the image, pool, limits and tag, then checks the container can run a command', async () => {
  const { out, calls } = await prepared();
  await out;
  assert.deepEqual(calls.slice(0, LAUNCHED), [
    ['incus', ['launch', 'temper-card', 'n', '-s', 'temper-cards', '-c', 'security.nesting=true', '-c', 'limits.memory=8GiB',
      '-c', 'limits.cpu=4', '-c', 'limits.processes=2000', '-d', 'root,size=40GiB', '-c', 'user.temper.card=TEMPER-12']],
    asRoot('n', 'true'),
  ]);
});

test('prepare waits a second between tries until the container can run a command', async () => {
  let tries = 0;
  const { waited, pause } = pauses();
  const answer = (cmd, args) => (args.join(' ') === 'exec n -- true' && ++tries < 3 ? { status: 1, stderr: 'not yet' } : {});
  const { out, calls } = await prepared({}, { answer, pause });
  await out;
  assert.deepEqual(calls.slice(1, 4), [asRoot('n', 'true'), asRoot('n', 'true'), asRoot('n', 'true')]);
  assert.deepEqual(waited, [1000, 1000]);
});

test('prepare gives up after 30 tries when the container never can run a command', async () => {
  const { waited, pause } = pauses();
  const answer = (cmd, args) => (args[0] === 'exec' ? { status: 1, stderr: 'not yet' } : {});
  const { out, calls } = await prepared({}, { answer, pause });
  await assert.rejects(out, { message: 'launch failed: the container never became ready' });
  assert.equal(calls.length, 31);
  assert.equal(waited.length, 29);
});

test('prepare fails with the first stderr line', async () => {
  const { out } = await prepared({}, { answer: () => ({ status: 1, stderr: 'Error: boom\nmore' }) });
  await assert.rejects(out, { message: 'launch failed: Error: boom' });
});

test('a failure with no stderr names the exit status', async () => {
  const { run } = fake(() => ({ status: 3 }));
  await assert.rejects(remove(run, 'n'), { message: 'delete failed: exit status 3' });
});

test('prepare copies the plugin in, renames it, locks it down and leaves it readable by the card user', async () => {
  const { out, calls } = await prepared();
  await out;
  assert.deepEqual(calls.slice(LAUNCHED, PLUGGED), [
    ['incus', ['file', 'push', '-r', '/x/plugin', 'n/opt/']],
    asRoot('n', 'mv', '/opt/plugin', '/opt/temper'),
    asRoot('n', 'chown', '-R', '0:0', '/opt/temper'),
    asRoot('n', 'chmod', '-R', 'a+rX,go-w', '/opt/temper'),
  ]);
});

test('prepare skips the plugin rename when the folder is already called temper', async () => {
  const { out, calls } = await prepared({ pluginDir: '/x/temper' });
  await out;
  assert.ok(!calls.some(([, a]) => a.includes('mv')));
});

test('prepare bundles the refs, fills the repo from it with the host\'s remote and keeps the clone\'s secret out', async () => {
  const { out, calls, heads, bundle } = await prepared({ branch: 'feat/temper-12-x' });
  await out;
  assert.deepEqual(headsOf(heads()), ['refs/heads/feat/temper-12-x', 'refs/remotes/origin/main']);
  assert.deepEqual(calls.slice(PLUGGED), [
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

test('prepare without a branch creates no local branch', async () => {
  const { out, calls } = await prepared();
  await out;
  assert.ok(!calls.some(([, a]) => a.includes('branch')));
});

test('prepare uses the default branch it is given, for a repo whose default is master', async () => {
  const { out, calls, heads } = await prepared({}, { main: 'master' });
  const session = await out;
  const repo = calls.slice(PLUGGED);
  assert.deepEqual(headsOf(heads()), ['refs/remotes/origin/master']);
  assert.deepEqual(repo[2], inside('n', 'git', 'init', '-q', '-b', 'master', '/home/ubuntu/app'));
  assert.deepEqual(repo[5], inside('n', 'git', '-C', '/home/ubuntu/app', 'checkout', '-q', 'master'));
  assert.ok(!JSON.stringify([calls, session]).includes('"main"'), JSON.stringify(calls));
});

test('prepare without a branch bundles only origin/main, and adds a different base', async () => {
  const plain = await prepared();
  await plain.out;
  assert.deepEqual(headsOf(plain.heads()), ['refs/remotes/origin/main']);
  const dev = await prepared({ base: 'dev' });
  await dev.out;
  assert.deepEqual(headsOf(dev.heads()), ['refs/remotes/origin/dev', 'refs/remotes/origin/main']);
});

test('prepare still deletes the bundle when a repo call fails', async () => {
  const answer = (cmd, args) => (args.includes('1000:1000') ? { status: 1, stderr: 'nope' } : {});
  const { out, calls, tmpDir } = await prepared({}, { answer });
  await assert.rejects(out, { message: 'chown failed: nope' });
  assert.equal(existsSync(join(tmpDir, 'repo.bundle')), false);
  assert.equal(calls.length, PLUGGED + 2);
});

test('prepare returns the session: claude as the card user in the repo, with the placeholder login and the plugin', async () => {
  const { out } = await prepared();
  assert.deepEqual(await out, {
    command: 'incus',
    args: ['exec', 'n', '--user', '1000', '--group', '1000', '--cwd', '/home/ubuntu/app', '--env', 'HOME=/home/ubuntu',
      '--env', 'PATH=/home/ubuntu/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      '--env', 'TEMPER_CARD=TEMPER-12', '--env', 'TEMPER_SESSION_ID=sid',
      '--env', 'CLAUDE_CODE_OAUTH_TOKEN=temper-placeholder-login', '--', 'claude', '-p', 'hi', '--plugin-dir', '/opt/temper'],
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
