import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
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
  for (const f of [
    'skills/card/SKILL.md',
    'agents/comments-reviewer.md',
    '.claude-plugin/plugin.json',
    'bin/temper-guard',
    'bin/package.json',
    'lib/preflight.cjs',
  ])
    assert.ok(existsSync(join(dist, f)), f);
});

test('the package carries no source, tests or scratch files', () => {
  assert.ok(files.length > 20);
  assert.deepEqual(
    files.filter((f) => /\.ts$|^test\/|\.scratch|\.claude\//.test(f)),
    [],
  );
});

test('the guard denies a push from inside node_modules', () => {
  const contextFile = join(base, 'context.json');
  writeFileSync(
    contextFile,
    JSON.stringify({
      clone: base,
      projectId: 'p',
      kaneoUrl: 'http://localhost:1',
      stateDir: base,
      safetyNetDir: base,
      mirrorsDir: base,
    }),
  );
  const r = spawnSync(process.execPath, [join(dist, 'bin', 'temper-guard'), '--context', contextFile], {
    input: JSON.stringify({
      tool_name: 'Bash',
      tool_input: { command: 'git push origin main' },
      cwd: base,
      hook_event_name: 'PreToolUse',
    }),
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny');
});

test('the launchers import compiled files', () => {
  for (const name of ['temper-guard', 'temper-board', 'temper-gates', 'temper-review-plan', 'temper-watch'])
    assert.doesNotMatch(readFileSync(join(dist, 'bin', name), 'utf8'), /\.ts'/, name);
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
