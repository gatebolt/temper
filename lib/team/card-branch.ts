import { IGNORE_NESTED_CHANGES, runGit } from '../safe-git.ts';
import { isPathInRepo } from './core/paths.ts';

const BLOB_ENTRY = /^\d+ blob /;
const LISTED_BLOB = /^\d+ blob (\w+)\t(.+)$/s;

const git = (worktree: string, args: string[]) => runGit(['-C', worktree, ...args], { maxBuffer: Infinity });

export function committedFile(worktree: string, commit: string, file: string): string | null {
  if (!isPathInRepo(file)) return null;
  const entry = git(worktree, ['ls-tree', '-z', commit, '--', file]);
  return BLOB_ENTRY.test(entry) ? git(worktree, ['cat-file', 'blob', `${commit}:${file}`]) : null;
}

// In the branch or on disk. git compares the file on disk, as a checkout can change the ends of its lines.
export function isChangedSince(worktree: string, commit: string, file: string): boolean {
  const inBranch = git(worktree, ['diff-tree', '-r', '--name-only', commit, 'HEAD', '--', file]);
  const onDisk = git(worktree, ['status', '--porcelain', '--untracked-files=all', IGNORE_NESTED_CHANGES, '--', file]);
  return inBranch !== '' || onDisk !== '';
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
