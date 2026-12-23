import { runGit } from '../safe-git.ts';

const git = (worktree: string, args: string[]) => runGit(['-C', worktree, ...args], { maxBuffer: Infinity });

export function committedFile(worktree: string, commit: string, file: string): string | null {
  const found = git(worktree, ['ls-tree', '-z', '--name-only', commit, '--', file]);
  return found === '' ? null : git(worktree, ['cat-file', 'blob', `${commit}:${file}`]);
}
