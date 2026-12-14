import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sealProcessEnv } from './helpers/hermetic.mjs';
import { applyRunHomeEnv, cacheDir, LinkedPath, makeRunHome, pinnedPath, MOVED_DIR_VARS, prepareCache, removeOldRunHomes, removeTree, runHomeEnv, runHomesDir } from '../lib/run-home.mjs';

sealProcessEnv();

async function realHome() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'temper-rh-')));
  const home = join(base, 'home');
  mkdirSync(join(home, '.docker', 'cli-plugins'), { recursive: true });
  // A ~/.gitconfig and ~/.docker/config.json with the things that must never reach a run home.
  writeFileSync(join(home, '.gitconfig'), [
    '[user]', '\tname = Ada', '\temail = ada@example.com',
    '[credential]', '\thelper = osxkeychain',
    '[url "https://x-token:SECRET@github.com/"]', '\tinsteadOf = https://github.com/',
    '[core]', '\tsshCommand = ssh -i ~/.ssh/key', '\thooksPath = /evil',
    '[init]', '\tdefaultBranch = trunk', ''].join('\n'));
  writeFileSync(join(home, '.docker', 'config.json'), JSON.stringify({
    auths: { 'ghcr.io': { auth: 'U0VDUkVU' } }, credsStore: 'desktop', credHelpers: { 'gcr.io': 'gcloud' },
    currentContext: 'desktop-linux', cliPluginsExtraDirs: ['/Applications/Docker.app/Contents/Resources/cli-plugins'],
  }));
  return { base, home, env: { PATH: process.env.PATH } };
}

test('run homes and the cache are per project, under the user\'s data dir', () => {
  assert.equal(runHomesDir({ home: '/h', env: {}, projectId: 'p1' }), '/h/.local/share/temper/run-homes/p1');
  assert.equal(cacheDir({ home: '/h', env: { XDG_DATA_HOME: '/d' }, projectId: 'p1' }), '/d/temper/cache/p1');
});

test('each run home is fresh, and seeded with the git identity and Docker\'s plugin dirs, never credentials', async () => {
  const { home, env } = await realHome();
  const a = makeRunHome({ home, env, projectId: 'p1' });
  const b = makeRunHome({ home, env, projectId: 'p1' });
  assert.notEqual(a, b);
  for (const dir of [a, b]) {
    assert.ok(dir.startsWith(`${runHomesDir({ home, env, projectId: 'p1' })}/run-`), dir);
    const gitconfig = readFileSync(join(dir, '.gitconfig'), 'utf8');
    assert.equal(gitconfig, '[user]\n\tname = "Ada"\n\temail = "ada@example.com"\n[init]\n\tdefaultBranch = "trunk"\n');
    const docker = JSON.parse(readFileSync(join(dir, '.docker', 'config.json'), 'utf8'));
    assert.deepEqual(docker, { cliPluginsExtraDirs: ['/Applications/Docker.app/Contents/Resources/cli-plugins', join(home, '.docker', 'cli-plugins')] });
    for (const secret of ['SECRET', 'U0VDUkVU', 'osxkeychain', 'credsStore', 'desktop-linux', 'hooksPath']) {
      assert.ok(!gitconfig.includes(secret) && !JSON.stringify(docker).includes(secret), secret);
    }
  }
});

test('a link anywhere on the way to run-homes or the cache is refused, never followed', async () => {
  const { base, home, env } = await realHome();
  const victim = join(base, 'victim');
  mkdirSync(victim);
  mkdirSync(join(home, '.local', 'share', 'temper'), { recursive: true });
  symlinkSync(victim, join(home, '.local', 'share', 'temper', 'run-homes'));
  assert.throws(() => makeRunHome({ home, env, projectId: 'p1' }), /run-homes is a symlink/);
  mkdirSync(join(home, '.local', 'share', 'temper', 'cache'));
  symlinkSync(victim, join(home, '.local', 'share', 'temper', 'cache', 'p1'));
  assert.throws(() => prepareCache({ home, env, projectId: 'p1' }), /p1 is a symlink/);
  assert.deepEqual(readdirSync(victim), []);
});

test('removing a run home unlinks the links in it, never what they point at', async () => {
  const { base, home, env } = await realHome();
  const dir = makeRunHome({ home, env, projectId: 'p1' });
  const victim = join(base, 'victim');
  mkdirSync(join(victim, 'sub'), { recursive: true });
  writeFileSync(join(victim, 'a.txt'), 'mine\n');
  writeFileSync(join(victim, 'sub', 'b.txt'), 'mine\n');
  // Links at the top, one level down, and in place of a seeded file.
  symlinkSync(victim, join(dir, '.cache'));
  symlinkSync(victim, join(dir, '.local', 'share', 'link'));
  symlinkSync(join(victim, 'a.txt'), join(dir, '.gitconfig-planted'));
  removeTree(dir);
  assert.equal(existsSync(dir), false);
  assert.deepEqual(readdirSync(victim).sort(), ['a.txt', 'sub']);
  assert.equal(readFileSync(join(victim, 'sub', 'b.txt'), 'utf8'), 'mine\n');
});

test('a run home that is itself a link is unlinked, its target untouched', async () => {
  const { base, home, env } = await realHome();
  const dir = makeRunHome({ home, env, projectId: 'p1' });
  const victim = join(base, 'victim');
  mkdirSync(victim);
  writeFileSync(join(victim, 'a.txt'), 'mine\n');
  removeTree(dir);
  symlinkSync(victim, dir);
  removeTree(dir);
  assert.equal(existsSync(dir), false);
  assert.equal(readFileSync(join(victim, 'a.txt'), 'utf8'), 'mine\n');
});

test('a run home or cache is named through its resolved parent, never through itself, and a link there refuses', async () => {
  const { base } = await realHome();
  const realParent = join(base, 'real-parent');
  mkdirSync(join(realParent, 'run-x'), { recursive: true });
  // A parent reached through a link resolves, as /tmp does to /private/tmp.
  symlinkSync(realParent, join(base, 'linked-parent'));
  assert.equal(pinnedPath(join(base, 'linked-parent', 'run-x')), join(realParent, 'run-x'));
  // A missing one is named as it would be.
  assert.equal(pinnedPath(join(base, 'linked-parent', 'not-yet')), join(realParent, 'not-yet'));
  // Swapped for a link, or for a file: refused, naming the path and what to do.
  const outside = join(base, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(realParent, 'run-swapped'));
  writeFileSync(join(realParent, 'run-file'), 'x');
  assert.throws(() => pinnedPath(join(realParent, 'run-swapped')), (err) => err instanceof LinkedPath && /run-swapped is a symlink, .*delete it by hand/.test(err.message));
  assert.throws(() => pinnedPath(join(realParent, 'run-file')), /run-file is not a folder/);
});

test('a process planting links into the run homes while they are made and removed never reaches their targets', async () => {
  const { base, home, env } = await realHome();
  const victim = join(base, 'victim.txt');
  const victimDir = join(base, 'victim-dir');
  writeFileSync(victim, 'mine\n');
  mkdirSync(victimDir);
  const parent = runHomesDir({ home, env, projectId: 'p1' });
  makeRunHome({ home, env, projectId: 'p1' });
  // A leftover process that can still write run homes: it plants links into every one it finds.
  const planter = spawn('/bin/sh', ['-c', `while :; do for d in ${JSON.stringify(parent)}/run-*; do ln -sf ${JSON.stringify(victim)} "$d/.gitconfig"; ln -sfn ${JSON.stringify(victimDir)} "$d/.docker"; done; done 2>/dev/null`], { stdio: 'ignore' });
  const cache = prepareCache({ home, env, projectId: 'p1' });
  writeFileSync(join(cache, 'kept.txt'), 'cache\n');
  try {
    await new Promise((r) => setTimeout(r, 50));
    for (let i = 0; i < 20; i++) {
      let made = null;
      try { made = makeRunHome({ home, env, projectId: 'p1' }); } catch { /* a seed met a planted link: refused, never written through */ }
      prepareCache({ home, env, projectId: 'p1' });
      if (made) removeTree(made);
      await new Promise((r) => setImmediate(r));
    }
  } finally {
    planter.kill('SIGKILL');
  }
  assert.equal(readFileSync(victim, 'utf8'), 'mine\n');
  assert.deepEqual(readdirSync(victimDir), []);
  assert.equal(readFileSync(join(cache, 'kept.txt'), 'utf8'), 'cache\n', 'the cache carries over');
});

test('run homes a day old or more are removed at loop start, newer ones kept', async () => {
  const { home, env } = await realHome();
  const old = makeRunHome({ home, env, projectId: 'p1' });
  const fresh = makeRunHome({ home, env, projectId: 'p1' });
  const dayAgo = (Date.now() - 86_400_000 - 1000) / 1000;
  utimesSync(old, dayAgo, dayAgo);
  assert.deepEqual(removeOldRunHomes({ home, env, projectId: 'p1' }), [old]);
  assert.equal(existsSync(old), false);
  assert.ok(lstatSync(fresh).isDirectory());
});

test('a run\'s environment points the home into the run home and the caches into the cache folder', () => {
  const env = { PATH: '/bin', HOME: '/real', UV_CACHE_DIR: '/real/uv', PIP_CACHE_DIR: '/real/pip', NPM_CONFIG_CACHE: '/real/npm', PNPM_HOME: '/real/Library/pnpm', KEEP: '1' };
  const out = applyRunHomeEnv(env, runHomeEnv('/rh', '/c', { home: '/real', env }));
  assert.equal(out.HOME, '/rh');
  assert.equal(out.DOCKER_CONFIG, '/rh/.docker');
  assert.equal(out.npm_config_cache, '/c/npm');
  assert.equal(out.UV_CACHE_DIR, '/c/uv');
  assert.equal(out.PIP_CACHE_DIR, '/c/pip');
  for (const v of MOVED_DIR_VARS.filter((n) => !(n in out))) assert.equal(out[v], undefined, v);
  assert.equal(out.PNPM_HOME, undefined);
  assert.equal(out.NPM_CONFIG_CACHE, undefined);
  assert.equal(out.KEEP, '1');
  assert.equal(out.PATH, '/bin');
});
