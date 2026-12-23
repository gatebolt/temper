import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { githubHost } from '../../lib/githost/github.ts';
import { makeBare, makeRepo } from './git-fixture.mjs';
import { hermeticGit } from './hermetic.mjs';
import { tempDir } from './temp-dir.ts';

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];

export const git = (dir, ...args) => hermeticGit([...ID, '-C', dir, ...args]).trim();

export function write(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}

export function commitFiles(dir, files, message = 'work') {
  write(dir, files);
  git(dir, 'add', '-A', '-f', '--', ...Object.keys(files));
  git(dir, 'commit', '-q', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
}

// GitHub as a bare repo, with the watcher's host, mirror and clone of it. `pushFiles` is somebody else's push.
export function cardRepo({ files = { 'README.md': '# a repo\n' } } = {}) {
  const base = tempDir('temper-card-repo-');
  const remote = makeBare(join(base, 'remote.git'));
  const elsewhere = makeRepo(join(base, 'elsewhere'), { files, remote });
  git(elsewhere, 'push', '-q', 'origin', 'main');
  const host = githubHost({
    repo: 'o/r',
    remote,
    mirror: join(base, 'mirrors', 'o', 'r.git'),
    gh: join(base, 'no-gh'),
  });
  const clone = join(base, 'clones', 'o', 'r');
  host.fetch();
  host.ensureClone(clone, 'main');
  git(clone, 'config', 'user.name', 'The user');
  git(clone, 'config', 'user.email', 'user@example.com');
  const pushFiles = (changed, branch = 'main') => {
    const sha = commitFiles(elsewhere, changed, 'work elsewhere');
    git(elsewhere, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`);
    return sha;
  };
  return { base, host, clone, ctx: { host, clone, main: 'main' }, pushFiles };
}
