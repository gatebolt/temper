import { runGit } from '../safe-git.ts';
import { changesBetween, type FileChange } from './worktree-snapshots.ts';

// The newest main commit in the branch: at the start of the work, and at its end.
export type MainInBranch = { atStart: string; now: string };

export type CommitRange = { from: string; to: string };

export function ownChanges(worktree: string, range: CommitRange, main: MainInBranch): FileChange[] {
  const { from, to } = range;
  const changes = changesBetween(worktree, from, to);
  const unlikeMainAtStart = filesChanged(worktree, main.atStart, from);
  const unlikeMainNow = filesChanged(worktree, main.now, to);
  return changes.filter(({ file }) => unlikeMainAtStart.has(file) || unlikeMainNow.has(file));
}

export function changedByCardAndMain(worktree: string, beforeRound: string, main: MainInBranch): string[] {
  const oldestMain = runGit(['-C', worktree, 'merge-base', main.atStart, main.now]).trim();
  const byMain = filesChanged(worktree, oldestMain, main.now);
  return [...filesChanged(worktree, main.atStart, beforeRound)].filter((file) => byMain.has(file));
}

function filesChanged(worktree: string, from: string, to: string): Set<string> {
  return new Set(changesBetween(worktree, from, to).map(({ file }) => file));
}
