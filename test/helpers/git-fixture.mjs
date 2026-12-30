import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { assertInside, hermeticGit, tempRoot } from './hermetic.mjs';

const git = (args, opts = {}) => hermeticGit(args, opts);
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];

// Every fixture lives under a temp root: a missing or outside dir throws before git runs.
export function makeBare(dir, { objectFormat = 'sha1' } = {}) {
  tempRoot(dir);
  git(['init', '--bare', '-q', '-b', 'main', `--object-format=${objectFormat}`, dir]);
  return dir;
}

// GitHub keeps each pull request's head under refs/pull, whatever becomes of its branch.
export function keepPullHeads(remote, prs) {
  for (const { number, head } of prs) {
    try {
      git(['--git-dir', remote, 'update-ref', `refs/pull/${number}/head`, `refs/heads/${head}`]);
    } catch { /* the branch is gone, and its pull ref is as it was */ }
  }
}

export function makeRepo(dir, { files = { 'README.md': '# fixture\n' }, remote, objectFormat = 'sha1' } = {}) {
  const root = tempRoot(dir);
  git(['init', '-q', '-b', 'main', `--object-format=${objectFormat}`, dir]);
  assertInside(root, dir);
  for (const [name, text] of Object.entries(files)) {
    if (text === undefined) continue;
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  git([...ID, '-C', dir, 'add', '-A']);
  git([...ID, '-C', dir, 'commit', '-q', '-m', 'init']);
  if (remote) git(['-C', dir, 'remote', 'add', 'origin', remote]);
  return dir;
}

export const refsOf = (gitDir) => git(['--git-dir', gitDir, 'for-each-ref']);
