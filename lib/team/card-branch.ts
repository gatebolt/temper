import { runGit } from '../safe-git.ts';
import { isPathInRepo } from './core/paths.ts';

const BLOB_ENTRY = /^\d+ blob /;

const git = (worktree: string, args: string[]) => runGit(['-C', worktree, ...args], { maxBuffer: Infinity });

export function committedFile(worktree: string, commit: string, file: string): string | null {
  if (!isPathInRepo(file)) return null;
  const entry = git(worktree, ['ls-tree', '-z', commit, '--', file]);
  return BLOB_ENTRY.test(entry) ? git(worktree, ['cat-file', 'blob', `${commit}:${file}`]) : null;
}
