import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, delimiter, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { caseDirs } from '../scripts/eval-files.ts';
// @ts-expect-error plain JavaScript
import { fakeBin } from './helpers/fake-bin.mjs';
import { GENERATED_EVALS } from './helpers/generated-evals.ts';
import { tempDir } from './helpers/temp-dir.ts';

const yaml = createRequire(import.meta.url)('js-yaml');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(ROOT, 'scripts', 'eval-folder.ts');
const IDS = [
  'mattpocock-skills@claude-plugins-official',
  'superpowers@claude-plugins-official',
  'plain-english-content@openhands-extensions',
  'avoid-ai-writing@claude-code-workflows',
];
const NAMES = IDS.map((id) => id.split('@')[0]);

function installed(ids: string[]) {
  const plugins = ids.map((id, index) => {
    const installPath = tempDir('plugin-');
    mkdirSync(join(installPath, '.claude-plugin'));
    writeFileSync(join(installPath, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: id.split('@')[0] }));
    return { id, version: `1.0.${index}`, installPath };
  });
  writeFileSync(join(plugins[0].installPath, 'CLAUDE.md'), 'rules\n');
  symlinkSync('CLAUDE.md', join(plugins[0].installPath, 'AGENTS.md'));
  return [{ id: 'built-in@claude-code', version: '1.0.0' }, ...plugins.reverse()];
}

function evalFolder(args: string[], ids: string[] = IDS) {
  const bin = tempDir('bin-');
  const list = join(bin, 'list.json');
  writeFileSync(list, JSON.stringify(installed(ids)));
  fakeBin(bin, 'claude', `#!/bin/sh\n[ "$*" = "plugin list --json" ] || exit 9\ncat "${list}"\n`);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` };
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env });
}

function newFolder(): string {
  return join(tempDir('eval-folder-'), 'folder');
}

function builtFolder(): { folder: string; stdout: string } {
  const folder = newFolder();
  const run = evalFolder([folder]);
  assert.equal(run.status, 0, run.stderr);
  return { folder, stdout: run.stdout };
}

test('the folder holds temper and a copy of each plugin it depends on', () => {
  const { folder } = builtFolder();
  assert.ok(existsSync(join(folder, '.claude-plugin', 'plugin.json')));
  for (const name of NAMES) {
    assert.ok(existsSync(join(folder, 'dependencies', name, '.claude-plugin', 'plugin.json')), name);
  }
  assert.ok(!existsSync(join(folder, 'node_modules')));
  assert.ok(!existsSync(join(folder, '.git')));
});

test('every case lists temper and its plugins', () => {
  const { folder } = builtFolder();
  const plugins = ['../..', ...NAMES.map((name) => `../../dependencies/${name}`)];
  const dirs = caseDirs(join(folder, 'evals'));
  assert.equal(dirs.length, caseDirs(join(ROOT, 'evals')).length);
  for (const dir of dirs) {
    const listed = yaml.load(readFileSync(join(dir, 'case.yaml'), 'utf8'));
    const context = { scaffold_script: 'scaffold.sh' };
    assert.deepEqual(listed, { schema_version: '1.1', name: basename(dir), context, plugins });
    for (const plugin of plugins) assert.ok(existsSync(resolve(dir, plugin)), plugin);
  }
});

test('every case has its generated prompt and scaffold', () => {
  const { folder } = builtFolder();
  for (const dir of caseDirs(join(folder, 'evals'))) {
    for (const file of ['prompt.md', 'scaffold.sh']) {
      const expected = readFileSync(join(GENERATED_EVALS, basename(dir), file), 'utf8');
      assert.equal(readFileSync(join(dir, file), 'utf8'), expected, `${basename(dir)}/${file}`);
    }
  }
});

test('the version of each plugin is printed', () => {
  const { stdout } = builtFolder();
  assert.equal(stdout, IDS.map((id, index) => `${id} 1.0.${index}\n`).join(''));
});

test('a copied link still points inside its copy', () => {
  const { folder } = builtFolder();
  assert.equal(readlinkSync(join(folder, 'dependencies', NAMES[0], 'AGENTS.md')), 'CLAUDE.md');
});

test('plugins that are not installed are all named, and nothing is written', () => {
  const folder = newFolder();
  const run = evalFolder([folder], IDS.slice(0, 2));
  assert.equal(run.status, 1);
  for (const id of IDS.slice(2)) assert.ok(run.stderr.includes(id), run.stderr);
  assert.ok(!existsSync(folder));
});

test('wrong arguments exit 2', () => {
  for (const args of [[], [newFolder(), newFolder()]]) {
    const run = evalFolder(args);
    assert.equal(run.status, 2);
    assert.match(run.stderr, /^usage: /);
  }
});

test('a folder that exists is refused', () => {
  const folder = tempDir('taken-');
  writeFileSync(join(folder, 'kept.txt'), 'kept\n');
  const run = evalFolder([folder]);
  assert.equal(run.status, 1);
  assert.ok(run.stderr.includes(folder), run.stderr);
  assert.equal(readFileSync(join(folder, 'kept.txt'), 'utf8'), 'kept\n');
});
