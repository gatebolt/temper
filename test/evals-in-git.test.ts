import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { EVALS_DIR } from '../scripts/eval-files.ts';

const WRITTEN_FILES = ['invocation.json', 'scaffold-case.sh'];
const GENERATED_FILES = ['scaffold.sh', 'prompt.md', 'case.yaml', 'graders/handoff-written.md', 'graders/skill-*.md'];
const NOT_EVALS = ['shared', 'results'];

const gitInEvals = (...args: string[]) => spawnSync('git', args, { cwd: EVALS_DIR, encoding: 'utf8' });

test('every eval folder has its invocation and its part of the scaffold', () => {
  const folders = readdirSync(EVALS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !NOT_EVALS.includes(entry.name))
    .map(({ name }) => name);
  const missing = folders.flatMap((folder) =>
    WRITTEN_FILES.map((file) => join(folder, file)).filter((path) => !existsSync(join(EVALS_DIR, path))),
  );
  assert.deepEqual(missing, []);
});

test('git holds no generated eval file', () => {
  const { status, stdout } = gitInEvals('ls-files', ...GENERATED_FILES.map((file) => `*/${file}`));
  assert.deepEqual([status, stdout], [0, '']);
});

test('git ignores the generated eval files', () => {
  const paths = GENERATED_FILES.map((file) => `engineer-build/${file.replace('*', 'stack-skills')}`);
  assert.deepEqual(
    gitInEvals('check-ignore', ...paths)
      .stdout.trim()
      .split('\n'),
    paths,
  );
});
