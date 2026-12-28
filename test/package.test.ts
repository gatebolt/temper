import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Linter } from 'eslint';
import { readSnapshots } from '../lib/team/worktree-snapshots.ts';
import { readVersion } from '../lib/version.ts';
// @ts-expect-error plain JavaScript
import { makeRepo } from './helpers/git-fixture.mjs';
// @ts-expect-error plain JavaScript
import { hermeticEnv } from './helpers/hermetic.mjs';
import { tempDir } from './helpers/temp-dir.ts';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const LINUX = "Object.defineProperty(process, 'platform', { value: 'linux' }); process.getuid = () => 1000";
let base: string;
let pkg: string;
let dist: string;
let files: string[];

before(() => {
  base = tempDir('temper-package-');
  execFileSync(process.execPath, [join(ROOT, 'scripts', 'build.ts')], { cwd: ROOT, stdio: 'pipe' });
  const out = join(base, 'out');
  mkdirSync(out);
  const env = { ...process.env, npm_config_cache: join(base, 'npm-cache'), npm_config_offline: 'true' };
  const packed = JSON.parse(
    execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', out], {
      cwd: ROOT,
      env,
      encoding: 'utf8',
    }),
  )[0];
  files = packed.files.map((f: { path: string }) => f.path);
  pkg = join(base, 'node_modules', '@gatebolt', 'temper');
  mkdirSync(pkg, { recursive: true });
  execFileSync('tar', ['-xzf', join(out, packed.filename), '-C', pkg, '--strip-components=1']);
  dist = join(pkg, 'dist');
});

test('an internal helper runs from inside node_modules', () => {
  const gates = [join(dist, 'bin', 'temper-gates'), '--cwd', base, '--gates', 'true'];
  const r = spawnSync(process.execPath, gates, { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^land: gates — true: pass/);
});

test('the package carries what a card session loads', () => {
  for (const dir of ['skills', 'agents', 'commands', 'bin']) {
    const listing = (from: string) => readdirSync(join(from, dir), { recursive: true }).map(String).sort();
    assert.deepEqual(listing(dist), listing(ROOT), dir);
  }
  for (const f of ['.claude-plugin/plugin.json', 'lib/preflight.cjs']) assert.ok(existsSync(join(dist, f)), f);
});

test('the package carries no source, tests or scratch files', () => {
  assert.ok(files.length > 20);
  assert.deepEqual(
    files.filter((f) => /\.ts$|^test\/|\.scratch|\.claude\//.test(f)),
    [],
  );
});

test('the compiled guard itself allows and refuses', () => {
  const clone = join(base, 'clone');
  const worktree = join(clone, '.claude', 'worktrees', 'x');
  mkdirSync(worktree, { recursive: true });
  const contextFile = join(base, 'context.json');
  writeFileSync(
    contextFile,
    JSON.stringify({
      clone,
      projectId: 'p',
      kaneoUrl: 'http://localhost:1',
      stateDir: join(base, 'state'),
      safetyNetDir: join(base, 'state', 'safety-net'),
      mirrorsDir: join(base, 'mirrors'),
    }),
  );
  const guard = (command: string) =>
    spawnSync(process.execPath, [join(dist, 'bin', 'temper-guard'), '--context', contextFile], {
      input: JSON.stringify({
        tool_name: 'Bash',
        tool_input: { command },
        cwd: worktree,
        hook_event_name: 'PreToolUse',
      }),
      encoding: 'utf8',
    });
  const allowed = guard('ls');
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.equal(allowed.stdout, '');
  const refused = guard('temper status');
  assert.equal(refused.status, 0, refused.stderr);
  const reason = JSON.parse(refused.stdout).hookSpecificOutput.permissionDecisionReason;
  assert.equal(reason, "temper guard: temper is the watcher's, never a card session's");
});

test('the compiled snapshot hook itself saves the state of the files', () => {
  const worktree = makeRepo(join(base, 'snapshot-repo'));
  const file = join(base, 'session.snapshots.jsonl');
  const hook = [join(dist, 'bin', 'temper-worktree-snapshot'), '--worktree', worktree, '--file', file];
  const input = JSON.stringify({ tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: worktree });
  const r = spawnSync(process.execPath, hook, { input, encoding: 'utf8', env: hermeticEnv(base) });
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
  assert.deepEqual([...readSnapshots(file).keys()], ['toolu_1']);
});

test('no launcher names a .ts file', () => {
  for (const name of readdirSync(join(dist, 'bin'))) {
    assert.doesNotMatch(readFileSync(join(dist, 'bin', name), 'utf8'), /\.ts\b/, name);
  }
});

test('readVersion gives null when the version can not be read', () => {
  const plugin = (text?: string) => {
    const dir = mkdtempSync(join(base, 'plugin-'));
    if (text !== undefined) {
      mkdirSync(join(dir, '.claude-plugin'));
      writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), text);
    }
    return dir;
  };
  assert.equal(readVersion(plugin()), null);
  assert.equal(readVersion(plugin('{not json')), null);
  assert.equal(readVersion(plugin('{"version": 1}')), null);
  assert.equal(readVersion(plugin('{"version": "1.2.3"}')), '1.2.3');
});

test('temper-preflight still runs as CommonJS and finds its key file loader', () => {
  const r = spawnSync(process.execPath, [join(dist, 'bin', 'temper-preflight'), 'node'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const creds = spawnSync(process.execPath, [join(dist, 'bin', 'temper-preflight'), 'creds'], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: base },
  });
  assert.doesNotMatch(creds.stderr, /ERR_MODULE_NOT_FOUND|Cannot find/);
});

test('the plugin folder resolves to dist from the compiled modules', async () => {
  const { writeSessionSettings } = await import(pathToFileURL(join(dist, 'lib', 'settings.js')).href);
  const out = join(base, 'session', 'settings.json');
  writeSessionSettings({
    out,
    clone: base,
    projectId: 'p',
    kaneoUrl: 'http://localhost:1',
    contextTokens: 200_000,
    stateDir: join(base, 's'),
    mirrorsDir: join(base, 'm'),
    safetyNet: { dir: join(base, 'sn'), pkgDir: join(base, 'sp') },
    keyFile: join(base, 'key'),
    snapshots: { worktree: base, file: join(base, 'session.snapshots.jsonl') },
  });
  assert.ok(readFileSync(out, 'utf8').includes(join(dist, 'bin', 'temper-guard')));
  const { readVersion } = await import(pathToFileURL(join(dist, 'lib', 'version.js')).href);
  assert.equal(readVersion(dist), JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version);
});

test('temper is the only command for the watcher', () => {
  assert.equal(existsSync(join(dist, 'bin', 'temper-watch')), false);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).bin), ['temper']);
});

const OLD_NODE = "Object.defineProperty(process, 'versions', { value: { ...process.versions, node: '18.19.1' } })";

test('on an old Node every temper command says which one it needs, and loads nothing else', () => {
  for (const args of [['--version'], ['status'], ['run'], []]) {
    const preload = ['--import', 'data:text/javascript,' + OLD_NODE];
    const r = spawnSync(process.execPath, [...preload, join(dist, 'bin', 'temper'), ...args], { encoding: 'utf8' });
    const said = 'temper needs Node 26+; found v18.19.1.\n';
    assert.deepEqual([r.status, r.stdout, r.stderr], [1, '', said], args.join(' '));
  }
});

// What an old Node has to read before it can refuse: no syntax from after 2019, which Node 12 has all of, but import().
test('what an old Node reads of temper is in syntax it knows', () => {
  for (const file of ['bin/temper', 'bin/temper-preflight', 'lib/preflight.cjs']) {
    const text = readFileSync(join(dist, file), 'utf8')
      .replace(/^#!.*/, '')
      .replace(/\bimport\(/g, 'load(');
    const found = new Linter().verify(text, { languageOptions: { ecmaVersion: 2019, sourceType: 'commonjs' } });
    assert.deepEqual(found, [], file);
  }
});

test('the temper command runs from the unpacked package, as npm links it', () => {
  const { bin, version } = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
  const link = join(base, 'node_modules', '.bin', 'temper');
  mkdirSync(join(link, '..'), { recursive: true });
  symlinkSync(join(pkg, bin.temper), link);
  const r = spawnSync(link, ['--version'], { encoding: 'utf8' });
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, `${version}\n`, '']);
  const run = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + LINUX, link, 'run'], {
    encoding: 'utf8',
    env: { PATH: base, HOME: base },
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /^temper: .* found no gh on PATH/);
});
