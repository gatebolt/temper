import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (file: string) => JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));

test('npm and the plugin share one version', () => {
  assert.equal(readJson('package.json').version, readJson('.claude-plugin/plugin.json').version);
});

test('the package has no runtime dependencies', () => {
  assert.equal(readJson('package.json').dependencies, undefined);
});

test('temper-preflight still runs as CommonJS beside a module package', () => {
  const r = spawnSync(process.execPath, ['bin/temper-preflight', 'node'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
