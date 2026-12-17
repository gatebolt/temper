// The watcher's clones of made-up repos, in a fake VM's home, and what else lies around them there.
import fs, { mkdirSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { cloneDir, mirrorDir } from '../../lib/paths.ts';
// @ts-expect-error plain JavaScript
import { makeRepo } from './git-fixture.mjs';
// @ts-expect-error plain JavaScript
import { hermeticGit } from './hermetic.mjs';

// Docker with the compose projects named in ~/docker, one per line. Each has one container.
export const DOCKER = `
file="$HOME/docker"
[ -e "$file" ] || { echo 'Cannot connect to the Docker daemon' >&2; exit 1; }
case "$*" in
  'ps -a --filter label=com.docker.compose.project --format '*) /bin/cat "$file" ;;
  'ps -aq --filter label=com.docker.compose.project='*)
    while read -r name; do [ "$name" != "\${4#label=com.docker.compose.project=}" ] || echo "id-$name"; done < "$file" ;;
  'rm -f -v id-'*)
    [ ! -e "$HOME/docker-stuck" ] || exit 1
    while read -r name; do [ "id-$name" = "$4" ] || echo "$name"; done < "$file" > "$file.new"; /bin/mv "$file.new" "$file" ;;
  'ps -q') ;;
  'network ls '*|'volume ls '*|'image ls '*) ;;
  *) echo "fake docker: $*" >&2; exit 64 ;;
esac`;

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];
export const git = (dir: string, ...args: string[]): string => hermeticGit([...ID, '-C', dir, ...args]).trim();

// `onGithub` takes each commit that GitHub has beside its branches.
export function cloner(home: string, onGithub: Set<string>) {
  // A clone and its mirror, as the watcher makes them.
  const clone = (repo: string, temperMd?: string) => {
    const files = { 'README.md': '# a repo\n', ...(temperMd && { '.claude/temper.md': temperMd }) };
    const source = makeRepo(join(home, '..', 'github', repo), { files });
    const mirror = mirrorDir(home, repo);
    const dir = cloneDir(home, repo);
    mkdirSync(mirror, { recursive: true });
    mkdirSync(dir, { recursive: true });
    hermeticGit(['init', '-q', '--bare', mirror]);
    git(mirror, 'fetch', '-q', source, '+refs/heads/*:refs/remotes/origin/*');
    hermeticGit(['init', '-q', '-b', 'main', dir]);
    git(dir, 'remote', 'add', 'origin', `https://github.com/${repo}.git`);
    git(dir, 'fetch', '-q', mirror, '+refs/remotes/origin/*:refs/remotes/origin/*');
    git(dir, 'checkout', '-q', '-B', 'main', '--track', 'refs/remotes/origin/main');
    return dir;
  };
  // A card's worktree with one commit. `at` says where GitHub has it: in a branch, in its pull request only, or nowhere.
  const build = (repo: string, branch: string, at: 'branch' | 'pr' | 'nowhere' = 'pr') => {
    const dir = cloneDir(home, repo);
    const tree = join(dir, '.claude', 'worktrees', branch.split('/')[1]);
    git(dir, 'worktree', 'add', '-q', '-b', branch, tree, 'origin/main');
    const sha = commit(tree, branch);
    if (at === 'branch') {
      git(mirrorDir(home, repo), 'fetch', '-q', dir, `+refs/heads/${branch}:refs/remotes/origin/${branch}`);
    }
    if (at === 'pr') onGithub.add(sha);
    return tree;
  };
  const commit = (tree: string, text: string) => {
    writeFileSync(join(tree, 'work.txt'), text);
    git(tree, 'add', '-A');
    git(tree, 'commit', '-q', '-m', text);
    return git(tree, 'rev-parse', 'HEAD');
  };
  return { clone, build, commit };
}

// As if a disk were mounted at `dir`: no test can mount one without root.
export function onAnotherDisk(dir: string) {
  const { lstatSync: stat, renameSync: rename } = fs;
  const live = fs as { -readonly [name in keyof typeof fs]: (typeof fs)[name] };
  const isThere = (file: unknown) => String(file).startsWith(`${dir}/`) || file === dir;
  live.lstatSync = ((file: string, options: object) => {
    const st = stat(file, options);
    if (st && isThere(file)) Object.assign(st, { dev: Number(st.dev) + 1 });
    return st;
  }) as typeof fs.lstatSync;
  live.renameSync = (from, to) => {
    if (isThere(from) !== isThere(to)) throw Object.assign(new Error('EXDEV: cross-device link'), { code: 'EXDEV' });
    rename(from, to);
  };
  syncBuiltinESMExports();
}
