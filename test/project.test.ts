import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CLAUDE_MIN } from '../lib/preflight.cjs';
import { PLUGINS } from '../lib/vm/checks.ts';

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

test('the plugin requires each plugin the watcher installs', () => {
  const required = readJson('.claude-plugin/plugin.json').dependencies.map(
    ({ name, marketplace }: { name: string; marketplace: string }) => `${name}@${marketplace}`,
  );
  assert.deepEqual(new Set(required), new Set(PLUGINS.map((p) => p.id)));
});

test('temper may require plugins from each marketplace they come from', () => {
  const allowed = readJson('.claude-plugin/marketplace.json').allowCrossMarketplaceDependenciesOn;
  assert.deepEqual(allowed, [...new Set(PLUGINS.map((p) => p.marketplace.name))]);
});

test('setup gives the install line of each plugin, and adds a pinned marketplace at its commit', () => {
  const setup = readFileSync(path.join(ROOT, 'commands/setup.md'), 'utf8');
  for (const { id, marketplace } of PLUGINS) {
    assert.ok(setup.includes(`/plugin install ${id}\n`), id);
    if (marketplace.ref !== null)
      assert.ok(setup.includes(`/plugin marketplace add ${marketplace.repo}@${marketplace.ref}\n`), marketplace.repo);
  }
});

const README = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const INSTALL = README.slice(README.indexOf('## Install'), README.indexOf('### From a clone'));

test("the README's clone section gives the install line of each plugin, and adds a pinned marketplace at its commit", () => {
  for (const { id, marketplace } of PLUGINS) {
    assert.ok(README.includes(`claude plugin install ${id}\n`), id);
    if (marketplace.ref !== null)
      assert.ok(
        README.includes(`claude plugin marketplace add ${marketplace.repo}@${marketplace.ref}\n`),
        marketplace.repo,
      );
  }
});

test("the README's install adds each pinned marketplace at its commit before it installs temper", () => {
  const temper = INSTALL.indexOf('/plugin install temper@temper\n');
  for (const { repo, ref } of PLUGINS.map((p) => p.marketplace).filter((m) => m.ref !== null)) {
    const pinned = INSTALL.indexOf(`/plugin marketplace add ${repo}@${ref}\n`);
    assert.ok(pinned !== -1 && pinned < temper, repo);
  }
});

test("the README's minimum Claude Code is the one temper checks for", () => {
  const minimums = [...README.matchAll(/Claude Code(?:\]\([^)]*\))?\s+(\d+\.\d+\.\d+) or newer/g)].map((m) => m[1]);
  assert.deepEqual(minimums, [CLAUDE_MIN.join('.'), CLAUDE_MIN.join('.')]);
});
