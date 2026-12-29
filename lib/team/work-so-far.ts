import { createHash } from 'node:crypto';
import { IGNORE_NESTED_CHANGES, runGit } from '../safe-git.ts';
import type { CardWorktree } from './card-types.ts';
import { scratchDir } from './core/card-files.ts';
import { nulSeparated } from './mirror-git.ts';
import { readInside } from './worktree-safety.ts';

// `files` is one value for all changed files with their content, to compare with that of another time.
export type WorkSoFar = { commit: string; files: string };

const OUTSIDE_SCRATCH = ['.', ':(exclude).scratch/'];
const SESSIONS_OF_COMMIT = '--format=%(trailers:key=Temper-Sessions,valueonly)';

export function workSoFar(worktree: CardWorktree, slug: string): WorkSoFar {
  const commit = worktree.head();
  const changed = [
    ...changedNow(worktree.path, OUTSIDE_SCRATCH),
    ...changedNow(worktree.path, [scratchDir(slug)], ['--ignored']),
  ];
  return { commit, files: hashOf(worktree.path, changed) };
}

// Only a role's commits, and temper's note for its next session, name a session. The note is in .scratch/.
export function hasCodeOfRoleSince(worktree: CardWorktree, from: string): boolean {
  worktree.refuseUnsafe();
  const log = ['log', '--first-parent', SESSIONS_OF_COMMIT, `${from}..HEAD`, '--', ...OUTSIDE_SCRATCH];
  return runGit(['-C', worktree.path, ...log], { maxBuffer: Infinity }).trim() !== '';
}

// The role is at work: a git status that takes the index lock would make its own commit fail.
function changedNow(folder: string, paths: readonly string[], flags: readonly string[] = []): string[] {
  const status = ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', IGNORE_NESTED_CHANGES];
  const args = ['-C', folder, '--no-optional-locks', ...status, ...flags, '--', ...paths];
  return nulSeparated(runGit(args, { maxBuffer: Infinity }));
}

function hashOf(folder: string, changed: readonly string[]): string {
  const all = createHash('sha256');
  for (const entry of changed) {
    const content = createHash('sha256').update(contentOf(folder, entry.slice('XY '.length)));
    all.update(`${entry}\0${content.digest('hex')}\0`);
  }
  return all.digest('hex');
}

function contentOf(folder: string, file: string): Buffer {
  try {
    return readInside(folder, file);
  } catch {
    return Buffer.alloc(0);
  }
}
