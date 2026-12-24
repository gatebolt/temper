import { changesBetween, type FileChange } from './worktree-snapshots.ts';

// The newest main commit in the branch: when the round started, and now.
export type MainInBranch = { atStart: string; now: string };

export function ownChanges(worktree: string, range: { from: string; to: string }, main: MainInBranch): FileChange[] {
  const { from, to } = range;
  const changes = changesBetween(worktree, from, to);
  const unlikeMainAtStart = filesChanged(worktree, main.atStart, from);
  const unlikeMainNow = filesChanged(worktree, main.now, to);
  return changes.filter(({ file }) => unlikeMainAtStart.has(file) || unlikeMainNow.has(file));
}

function filesChanged(worktree: string, from: string, to: string): Set<string> {
  return new Set(changesBetween(worktree, from, to).map(({ file }) => file));
}
