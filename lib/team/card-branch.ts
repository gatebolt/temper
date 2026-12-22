import { existsSync } from 'node:fs';
import path from 'node:path';
import { runGit } from '../safe-git.ts';
import type { Refusal } from './core/types.ts';
import { filesBetween } from './worktree-snapshots.ts';

const git = (worktree: string, args: string[]) => runGit(['-C', worktree, ...args], { maxBuffer: Infinity });

export function committedHandoff(worktree: string, file: string): { text: string } | Refusal | null {
  if (git(worktree, ['ls-tree', '-z', '--name-only', 'HEAD', '--', file]) !== '') {
    return { text: git(worktree, ['cat-file', 'blob', `HEAD:${file}`]) };
  }
  if (!existsSync(path.join(worktree, file))) return null;
  // The session that reads this is the next one, and its handoff has another path.
  return {
    refused: `the handoff at ${file} is not committed. Write yours at the path your rules give, and commit it with git add -f, in a commit of its own`,
  };
}

export function changedFiles(worktree: string, range: string): string[] {
  const [from, to] = range.split('..');
  return filesBetween(worktree, from, to);
}
