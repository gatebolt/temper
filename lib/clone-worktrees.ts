// The worktrees and branches that cards have in the watcher's clone.
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type { GitHost } from './githost/github.ts';
import { distrustedConfig, safeGit as git, worktreesDirProblem } from './safe-git.ts';
import { branchInRebase } from './team/worktree-safety.ts';
import { firstLine } from './watch/text.ts';
import { isRunBranch } from './workflow.ts';

type WorktreeEntry = { folder: string; lines: string[] };

// The lock of a git that was killed while it made the worktree, maybe before it had any files.
const HALF_MADE = 'locked initializing';

export function worktreeEntry(clone: string, branch: string): { folder: string; isHalfMade: boolean } | null {
  const entry = worktreeEntries(clone).find(({ lines }) => lines.includes(`branch refs/heads/${branch}`));
  return entry === undefined
    ? null
    : { folder: entry.folder, isHalfMade: entry.lines.includes(HALF_MADE) };
}

function worktreeEntries(clone: string): WorktreeEntry[] {
  const listed = git(clone, ['worktree', 'list', '--porcelain', '-z']).split('\0\0').map((e) => e.split('\0'));
  return listed.flatMap((lines) => {
    const folder = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
    return folder === undefined ? [] : [{ folder, lines }];
  });
}

const worktreeOf = (clone: string, branch: string): string | null => worktreeEntry(clone, branch)?.folder ?? null;

const worktreesFolder = (clone: string) => path.join(clone, '.claude', 'worktrees');

// A path from .git/worktrees, which a card can write, is trusted only when it is a real folder directly in
// .claude/worktrees, or was one that is gone.
export function isCardWorktree(clone: string, folder: string): boolean {
  try {
    const isElsewhere = realpathSync(path.dirname(folder)) !== realpathSync(worktreesFolder(clone));
    return !isElsewhere && (lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() ?? true);
  } catch { return false; }
}

function detachedWorktreeIn(clone: string, slug: string): string | null {
  const entry = worktreeEntries(clone).find(({ folder, lines }) =>
    lines.includes('detached') && path.basename(folder) === slug && isCardWorktree(clone, folder));
  return entry === undefined || isOfUser(entry) ? null : entry.folder;
}

// One whose git folder can't be read may be the user's too.
function isOfUser({ folder, lines }: WorktreeEntry): boolean {
  if (lines.some((line) => /^locked\b/.test(line) && line !== HALF_MADE)) return true;
  if (!existsSync(folder)) return false;
  try {
    const branch = branchInRebase(folder);
    return branch !== null && !isRunBranch(branch);
  } catch { return true; }
}

export function trustedWorktreeOf(clone: string, branch: string): string | null {
  const folder = worktreeOf(clone, branch);
  return folder !== null && existsSync(folder) && isCardWorktree(clone, folder) ? folder : null;
}

type RepoWithSteps = { clone: string; host: GitHost; step: (name: string, what: string) => void };

// Force twice (leftovers, Claude Code's lock). For a folder that is gone, git drops its entry.
export function removeWorktree(repo: RepoWithSteps, branch: string) {
  removeWorktreeFoundBy(repo, () => worktreeOf(repo.clone, branch));
}

// One on no branch, which `removeWorktree` can't find. One that is on a branch, locked or in the middle of a rebase of
// a branch of the user's stays.
export function removeDetachedWorktree(repo: RepoWithSteps, slug: string) {
  removeWorktreeFoundBy(repo, () => detachedWorktreeIn(repo.clone, slug));
}

function removeWorktreeFoundBy({ clone, host, step }: RepoWithSteps, find: () => string | null) {
  const risky = distrustedConfig(clone, host.remote) ?? worktreesDirProblem(clone);
  if (risky) return step('clone', `card worktree not removed: ${risky}`);
  const wt = find();
  if (!wt || !existsSync(worktreesFolder(clone))) return;
  if (!isCardWorktree(clone, wt)) {
    return step('clone', `card worktree not removed: ${wt} is not a folder in .claude/worktrees`);
  }
  try {
    git(clone, ['worktree', 'remove', '--force', '--force', wt]);
  } catch (err) {
    step('clone', `card worktree not removed: ${firstLine(err)}`);
  }
}

export function deleteBranch({ clone, host, step }: RepoWithSteps, branch: string) {
  const risky = distrustedConfig(clone, host.remote);
  if (risky) return step('clone', `card branch not deleted: ${risky}`);
  try { git(clone, ['branch', '-q', '-D', branch]); } catch (err) {
    step('clone', `card branch not deleted: ${firstLine(err)}`);
  }
}
