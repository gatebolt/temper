import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { makeBare, makeRepo, refsOf } from './helpers/git-fixture.mjs';
import { assertInside, hermeticEnv, hermeticGit, tempRoot } from './helpers/hermetic.mjs';
import { tempDir } from './helpers/temp-dir.ts';

const TMP = realpathSync(tmpdir());
const root = () => tempDir('temper-hermetic-');

function gitRan(fn) {
  const dir = join(root(), 'bin');
  const marker = join(dir, 'git.ran');
  mkdirSync(dir);
  writeFileSync(join(dir, 'git'), `#!/bin/sh\ntouch '${marker}'\n`);
  chmodSync(join(dir, 'git'), 0o755);
  const saved = process.env.PATH;
  process.env.PATH = `${dir}:${saved}`;
  try { fn(); } finally { process.env.PATH = saved; }
  return existsSync(marker);
}

test('hermeticGit refuses a missing, relative or outside target before git runs', () => {
  const r = root();
  for (const args of [
    ['-C', undefined, 'status'],
    ['-C', '', 'status'],
    ['-C', 'undefined', 'status'],
    ['-C', 'relative/dir', 'status'],
    ['-C', process.cwd(), 'status'],
    ['-C', TMP, 'status'],
    ['-C', join(r, 'missing'), 'status'],
    ['--git-dir', undefined, 'config', 'core.bare', 'true'],
    ['init', '--bare', '-q', undefined],
    ['init', '-q', '-b', 'main', join(process.cwd(), 'x')],
    ['-C', r, 'push', undefined],
    ['commit', '-m', 'no target'],
    ['-C', r, '--git-dir', join(root(), '.git'), 'status'],
  ]) {
    assert.equal(gitRan(() => assert.throws(() => hermeticGit(args), /hermetic:/, JSON.stringify(args))), false, `git ran for ${JSON.stringify(args)}`);
  }
});

test('tempRoot and assertInside accept only paths under one temp root', () => {
  const r = root();
  assert.equal(tempRoot(join(r, 'a', 'b')), r);
  assert.equal(assertInside(r, r), r);
  assert.throws(() => tempRoot(undefined), /hermetic:/);
  assert.throws(() => tempRoot(TMP), /hermetic:/);
  assert.throws(() => tempRoot(process.cwd()), /hermetic:/);
  assert.throws(() => assertInside(r, join(root(), 'x'), { mustExist: false }), /outside/);
  assert.throws(() => assertInside(r, join(r, 'nope')), /not an existing directory/);
});

test('hermeticEnv drops repo-locating git variables, keeps identity, and sets the ceiling', () => {
  const r = root();
  const env = hermeticEnv(r, { PATH: '/bin', GIT_DIR: '/x/.git', GIT_WORK_TREE: '/x', GIT_INDEX_FILE: '/x/.git/index',
    GIT_COMMON_DIR: '/x/.git', GIT_CONFIG_PARAMETERS: "'core.bare'='true'", GIT_AUTHOR_NAME: 't', GIT_COMMITTER_EMAIL: 't@e' });
  assert.deepEqual(env, { PATH: '/bin', GIT_AUTHOR_NAME: 't', GIT_COMMITTER_EMAIL: 't@e', GIT_CEILING_DIRECTORIES: dirname(r),
    GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'maintenance.auto', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'gc.auto', GIT_CONFIG_VALUE_1: '0' });
  assert.equal(env.GIT_CEILING_DIRECTORIES, TMP);
});

// What `git rebase --exec` in a linked worktree does: GIT_DIR names the real repo. A decoy stands in for it.
test('an inherited GIT_DIR cannot redirect a test git to another repo', () => {
  const decoy = root();
  hermeticGit(['init', '-q', '-b', 'main', decoy]);
  const target = join(root(), 'x.git');
  const saved = { GIT_DIR: process.env.GIT_DIR, GIT_WORK_TREE: process.env.GIT_WORK_TREE };
  process.env.GIT_DIR = join(decoy, '.git');
  process.env.GIT_WORK_TREE = decoy;
  try {
    hermeticGit(['init', '--bare', '-q', '-b', 'main', target]);
    assert.throws(() => hermeticGit(['-C', undefined, 'branch', '-m', 'trunk']), /hermetic:/);
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  assert.equal(hermeticGit(['--git-dir', target, 'config', 'core.bare']).trim(), 'true');
  assert.equal(hermeticGit(['--git-dir', join(decoy, '.git'), 'config', '--bool', 'core.bare']).trim(), 'false');
  assert.equal(hermeticGit(['--git-dir', join(decoy, '.git'), 'symbolic-ref', '--short', 'HEAD']).trim(), 'main');
});

test('no plain-git leftovers', () => {
  const here = join(dirname(new URL(import.meta.url).pathname), '..');
  const dirs = ['lib', 'bin', 'test'];
  for (const d of dirs) assert.ok(existsSync(join(here, d)), `${d} is missing`);
  const r = spawnSync('grep', ['-rnE', 'TEMPER_ORIGIN|temper-repo|temper-loop|plainHost|unshareObjects|verifyBare|originPath',
    '--exclude', 'hermetic.test.mjs', ...dirs], { cwd: here, encoding: 'utf8' });
  assert.notEqual(r.status, 2, r.stderr);
  assert.equal(r.stdout, '', `plain-git leftovers:\n${r.stdout}`);
});

test('the fixtures refuse an undefined or outside dir', () => {
  assert.throws(() => makeRepo(undefined), /hermetic:/);
  assert.throws(() => makeBare(undefined), /hermetic:/);
  assert.throws(() => makeRepo(join(process.cwd(), 'x')), /hermetic:/);
  assert.throws(() => refsOf(undefined), /hermetic:/);
});

test("a test's temp folders go when its file ends, one closed to it too, and stay when asked for", () => {
  const body = `import { chmodSync, mkdirSync } from 'node:fs';
import { tempDir } from '${new URL('./helpers/temp-dir.ts', import.meta.url).href}';
const dir = tempDir('temper-hermetic-');
mkdirSync(dir + '/closed/in', { recursive: true });
chmodSync(dir + '/closed', 0);
console.log(dir);`;
  for (const keep of ['', '1']) {
    const env = { ...process.env, TEMPER_KEEP_TEMP: keep };
    const dir = execFileSync(process.execPath, ['--input-type=module', '-e', body], { encoding: 'utf8', env }).trim();
    assert.equal(existsSync(dir), keep === '1');
    if (!keep) continue;
    chmodSync(join(dir, 'closed'), 0o700);
    rmSync(dir, { recursive: true });
  }
});
