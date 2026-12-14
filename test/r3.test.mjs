import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PATHS = [
  ...['bug', 'feature', 'refactor', 'overhaul', 'review', 'setup', 'cleanup'].map((n) => `commands/${n}.md`),
  ...['start', 'baseline', 'reshape', 'check', 'finish', 'progress'].map((n) => `skills/${n}/SKILL.md`),
];

// The one test that reads the plugin's own checkout. It only reads, takes no optional locks, and finds the
// repo from this file's folder, never from an inherited GIT_DIR or GIT_WORK_TREE.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const readOnly = (args) => spawnSync('git', ['--no-optional-locks', ...args], { cwd: ROOT, env });

test('existing commands and skills are unchanged', () => {
  const ref = readOnly(['rev-parse', '--verify', '--quiet', 'origin/main']);
  assert.equal(ref.status, 0, 'R3 test needs origin/main: run git fetch');
  const diff = readOnly(['diff', '--quiet', 'origin/main', '--', ...PATHS]);
  assert.equal(diff.status, 0, 'a file under commands/ or skills/ differs from origin/main');
});
