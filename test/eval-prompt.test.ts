import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { GENERATED_EVALS } from './helpers/generated-evals.ts';

const SCRIPT = fileURLToPath(new URL('../scripts/eval-prompt.ts', import.meta.url));
const evalPrompt = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

test('the whole prompt of an eval is printed, as its run gets it', () => {
  const { status, stdout, stderr } = evalPrompt('engineer-build');
  assert.deepEqual([status, stderr], [0, '']);
  assert.equal(stdout, readFileSync(join(GENERATED_EVALS, 'engineer-build', 'prompt.md'), 'utf8'));
});

test('an eval that does not exist is refused by name', () => {
  const { status, stdout, stderr } = evalPrompt('engineer-biuld');
  assert.deepEqual([status, stdout, stderr], [1, '', 'no eval is called engineer-biuld\n']);
});

test('anything but one name exits 2', () => {
  for (const args of [[], ['engineer-build', 'qa-pass']]) {
    const { status, stderr } = evalPrompt(...args);
    assert.equal(status, 2);
    assert.match(stderr, /^usage: pnpm evals:prompt <name>\n$/);
  }
});
