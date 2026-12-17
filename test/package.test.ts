import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readVersion } from '../lib/version.ts';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const LINUX = "Object.defineProperty(process, 'platform', { value: 'linux' }); process.getuid = () => 1000";
let base: string;
let pkg: string;
let dist: string;
let files: string[];

before(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'temper-package-')));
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
  const r = spawnSync(process.execPath, [join(dist, 'bin', 'temper-review-plan'), '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^usage: temper-review-plan/);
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
  const refused = guard('temper-watch status');
  assert.equal(refused.status, 0, refused.stderr);
  const reason = JSON.parse(refused.stdout).hookSpecificOutput.permissionDecisionReason;
  assert.equal(reason, "temper guard: temper-watch is the watcher's, never a card session's");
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
    stateDir: join(base, 's'),
    mirrorsDir: join(base, 'm'),
    safetyNet: { dir: join(base, 'sn'), pkgDir: join(base, 'sp') },
    keyFile: join(base, 'key'),
  });
  assert.ok(readFileSync(out, 'utf8').includes(join(dist, 'bin', 'temper-guard')));
  const { readVersion } = await import(pathToFileURL(join(dist, 'lib', 'version.js')).href);
  assert.equal(readVersion(dist), JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version);
});

test('temper-watch loads its modules from the compiled copy', () => {
  const r = spawnSync(process.execPath, [join(dist, 'bin', 'temper-watch')], { encoding: 'utf8' });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /usage: temper-watch/);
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
