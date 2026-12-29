import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runGit, safeGitEnv } from '../safe-git.ts';
import { nulSeparated } from './mirror-git.ts';

type Undo = { files: readonly string[]; asAt: string; message: string; identity: readonly string[] };

// Gives a new commit on top of HEAD, in which these files are as they were at that commit. It is made beside the
// worktree, in an index of its own, so the worktree and its index stay as they are.
export function commitOfUndo(worktree: string, { files, asAt, message, identity }: Undo): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'temper-undo-'));
  const env = { ...safeGitEnv(), GIT_INDEX_FILE: path.join(folder, 'index') };
  const git = (args: readonly string[], input?: string) =>
    runGit(['-C', worktree, ...args], { env, input, maxBuffer: Infinity });
  try {
    const undone = new Set(files);
    const before = nulSeparated(git(['ls-tree', '-r', '-z', asAt])).filter((entry) => undone.has(fileOf(entry)));
    git(['read-tree', 'HEAD']);
    // All of them go out before any comes back, as a file can have become a folder.
    git(['update-index', '--force-remove', '-z', '--stdin'], nulEnded(files));
    git(['update-index', '-z', '--index-info'], nulEnded(before));
    const tree = git(['write-tree']).trim();
    return git([...identity, 'commit-tree', tree, '-p', 'HEAD', '-m', message]).trim();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const fileOf = (treeEntry: string): string => treeEntry.slice(treeEntry.indexOf('\t') + 1);
const nulEnded = (items: readonly string[]): string => items.map((item) => `${item}\0`).join('');
