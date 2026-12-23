import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { committedFile } from '../lib/team/card-branch.ts';
// @ts-expect-error plain JavaScript
import { makeRepo } from './helpers/git-fixture.mjs';
// @ts-expect-error plain JavaScript
import { hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { tempDir } from './helpers/temp-dir.ts';

const REPORT = '.scratch/résumé of "it"/the report.md';

before(sealProcessEnv);

const repo = (): string =>
  makeRepo(join(tempDir('temper-card-branch-'), 'clone'), { files: { [REPORT]: ' é\ndone\n' } });

test('a committed file is read exactly, also with spaces, quotes and é in its name', () => {
  assert.equal(committedFile(repo(), 'HEAD', REPORT), ' é\ndone\n');
});

test('a file the commit does not have is null, though it is in the folder', () => {
  const dir = repo();
  writeFileSync(join(dir, 'new.md'), 'new\n');
  assert.equal(committedFile(dir, 'HEAD', 'new.md'), null);
});

test('a file changed or deleted since the commit reads as it was committed', () => {
  const dir = repo();
  writeFileSync(join(dir, REPORT), 'changed\n');
  assert.equal(committedFile(dir, 'HEAD', REPORT), ' é\ndone\n');
  rmSync(join(dir, REPORT));
  assert.equal(committedFile(dir, 'HEAD', REPORT), ' é\ndone\n');
});

test('a file is read at the commit asked for', () => {
  const dir = repo();
  hermeticGit(['-C', dir, 'rm', '-q', REPORT]);
  hermeticGit(['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-C', dir, 'commit', '-qm', 'delete']);
  assert.equal(committedFile(dir, 'HEAD', REPORT), null);
  assert.equal(committedFile(dir, 'HEAD~1', REPORT), ' é\ndone\n');
});

test('a folder, and a path that is not written from the top of the repo, are null', () => {
  const dir = repo();
  for (const path of [
    '.scratch',
    '.scratch/',
    '../elsewhere.md',
    '/etc/hosts',
    `x/../${REPORT}`,
    `./${REPORT}`,
    '.',
    '',
  ])
    assert.equal(committedFile(dir, 'HEAD', path), null, path);
});

test("a commit that does not exist throws git's reason", () => {
  assert.throws(() => committedFile(repo(), 'f'.repeat(40), REPORT), { stderr: /^fatal: / });
});
