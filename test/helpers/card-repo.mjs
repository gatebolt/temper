import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { githubHost } from '../../lib/githost/github.ts';
import { fakeBin } from './fake-bin.mjs';
import { makeBare, makeRepo } from './git-fixture.mjs';
import { hermeticGit } from './hermetic.mjs';
import { tempDir } from './temp-dir.ts';

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];

export const git = (dir, ...args) => hermeticGit([...ID, '-C', dir, ...args], { stdio: 'pipe' }).trim();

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
  const pushNestedRepo = (name, sha) => {
    git(elsewhere, 'update-index', '--add', '--cacheinfo', `160000,${sha},${name}`);
    git(elsewhere, 'commit', '-q', '-m', 'move the nested repo');
    git(elsewhere, 'push', '-q', 'origin', 'main');
  };
  return { base, host, clone, ctx: { host, clone, main: 'main', base: 'main' }, pushFiles, pushNestedRepo };
}

export function plantedProgram(base) {
  const program = fakeBin(join(base, 'planted'), 'planted');
  return { program, ran: () => existsSync(`${program}.calls`) };
}

// A repo inside `dir`, in its index as a submodule. Any git that looks into it for changes runs `program`.
export function plantNestedRepo(dir, name, program, { gitFolder } = {}) {
  const nested = makeRepo(join(dir, name), { files: { '.gitattributes': '* filter=x\n', 'a.txt': 'old\n' } });
  git(dir, 'update-index', '--add', '--cacheinfo', `160000,${git(nested, 'rev-parse', 'HEAD')},${name}`);
  if (gitFolder) {
    mkdirSync(dirname(gitFolder), { recursive: true });
    renameSync(join(nested, '.git'), gitFolder);
    write(nested, { '.git': `gitdir: ${gitFolder}\n` });
    git(nested, 'config', 'core.worktree', nested);
  }
  git(nested, 'config', 'filter.x.clean', program);
  git(nested, 'config', 'filter.x.smudge', program);
  git(nested, 'config', 'core.sshCommand', program);
  git(nested, 'remote', 'add', 'origin', 'ssh://host/x');
  write(nested, { 'a.txt': 'new\n' });
  return nested;
}

export function recurseIntoNestedRepos(dir, name) {
  const settings = {
    'submodule.recurse': 'true',
    'fetch.recurseSubmodules': 'true',
    'status.submoduleSummary': 'true',
    'diff.ignoreSubmodules': 'none',
    'diff.submodule': 'log',
    [`submodule.${name}.active`]: 'true',
    [`submodule.${name}.url`]: 'ssh://host/x',
    [`submodule.${name}.ignore`]: 'none',
    [`submodule.${name}.fetchRecurseSubmodules`]: 'true',
  };
  for (const [key, value] of Object.entries(settings)) git(dir, 'config', key, value);
}
