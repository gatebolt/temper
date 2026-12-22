import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeCardHooks } from '../lib/card-hooks.ts';
import { writeScript } from '../lib/script-file.ts';
import { tempDir } from './helpers/temp-dir.ts';
// @ts-expect-error plain JavaScript
import { waitFor } from './helpers/wait-for.mjs';

const TEXT = '#!/bin/sh\nexit 0\n';
const HOOK_COMMAND = { commitMsg: 'true' };

const modeOf = (file: string) => statSync(file).mode & 0o777;
const identityOf = (file: string) => {
  const { ino, ctimeMs } = statSync(file);
  return { ino, ctimeMs };
};

function script(text = TEXT) {
  const folder = tempDir('temper-script-');
  const file = join(folder, 'hook');
  writeScript(file, text);
  return { folder, file };
}

test('a new script has its text and can be run by anyone', () => {
  const { folder, file } = script();
  assert.equal(readFileSync(file, 'utf8'), TEXT);
  assert.equal(modeOf(file), 0o755);
  assert.deepEqual(readdirSync(folder), ['hook']);
});

test('a script that is already right is left alone', () => {
  const { file } = script();
  const before = identityOf(file);
  writeScript(file, TEXT);
  assert.deepEqual(identityOf(file), before);
});

test('a script with another text is replaced by a new file with the same mode', () => {
  const { folder, file } = script('#!/bin/sh\nexit 1\n');
  const before = identityOf(file);
  writeScript(file, TEXT);
  assert.notEqual(identityOf(file).ino, before.ino);
  assert.equal(readFileSync(file, 'utf8'), TEXT);
  assert.equal(modeOf(file), 0o755);
  assert.deepEqual(readdirSync(folder), ['hook']);
});

test('a script that lost its mode gets it back', () => {
  const { file } = script();
  chmodSync(file, 0o644);
  writeScript(file, TEXT);
  assert.equal(modeOf(file), 0o755);
});

test('the mode is right, and stays so, when the umask is strict', () => {
  const umask = process.umask(0o077);
  try {
    const { file } = script();
    const before = identityOf(file);
    writeScript(file, TEXT);
    assert.equal(modeOf(file), 0o755);
    assert.deepEqual(identityOf(file), before);
  } finally {
    process.umask(umask);
  }
});

test('a script that cannot be put in place leaves no temporary file', () => {
  const folder = tempDir('temper-script-');
  mkdirSync(join(folder, 'hook', 'in-the-way'), { recursive: true });
  assert.throws(() => writeScript(join(folder, 'hook'), TEXT));
  assert.deepEqual(readdirSync(folder), ['hook']);
});

test('a hook that runs while the hooks are written finishes with its own text', async () => {
  const folder = tempDir('temper-hooks-');
  const hook = join(folder, 'commit-msg');
  const [started, go, ended] = ['started', 'go', 'ended'].map((name) => join(folder, name));
  const longerThanAnyReadAhead = `# ${'x'.repeat(200_000)}`;
  const lines = [
    '#!/bin/sh',
    `touch '${started}'`,
    `while [ ! -e '${go}' ]; do sleep 0.01; done`,
    longerThanAnyReadAhead,
    `touch '${ended}'`,
  ];
  writeFileSync(hook, lines.join('\n'));
  chmodSync(hook, 0o755);
  const running = spawn(hook);
  await waitFor(() => existsSync(started), 'the hook to start');
  writeCardHooks(folder, HOOK_COMMAND);
  writeFileSync(go, '');
  assert.deepEqual(await once(running, 'exit'), [0, null]);
  assert.ok(existsSync(ended), 'the hook lost the rest of its text');
  assert.match(readFileSync(hook, 'utf8'), /^#!\/bin\/sh\n# temper: commit-msg for a card session\n/);
});
