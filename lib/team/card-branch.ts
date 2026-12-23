import { runGit } from '../safe-git.ts';
import { isPathInRepo } from './core/paths.ts';

const BLOB_ENTRY = /^\d+ blob /;
const LISTED_BLOB = /^\d+ blob (\w+)\t(.+)$/s;

const git = (worktree: string, args: string[]) => runGit(['-C', worktree, ...args], { maxBuffer: Infinity });

export function committedFile(worktree: string, commit: string, file: string): string | null {
  if (!isPathInRepo(file)) return null;
  const entry = git(worktree, ['ls-tree', '-z', commit, '--', file]);
  return BLOB_ENTRY.test(entry) ? git(worktree, ['cat-file', 'blob', `${commit}:${file}`]) : null;
}

export function committedFilesIn(worktree: string, commit: string, folder: string): { path: string; bytes: Buffer }[] {
  const entries = git(worktree, ['ls-tree', '-r', '-z', commit, '--', folder]).split('\0');
  return entries.flatMap((entry) => {
    const [, blob, path] = LISTED_BLOB.exec(entry) ?? [];
    return blob === undefined ? [] : [{ path, bytes: blobBytes(worktree, blob) }];
  });
}

function blobBytes(worktree: string, blob: string): Buffer {
  const base64 = runGit(['-C', worktree, 'cat-file', 'blob', blob], { maxBuffer: Infinity, encoding: 'base64' });
  return Buffer.from(base64, 'base64');
}
