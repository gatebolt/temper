import type { ChangesDuringRun } from './core/check-proof.ts';
import { changesBetween, type Snapshot } from './worktree-snapshots.ts';

export function changesDuringRun(
  worktree: string,
  run: { toolUseId: string; endedAt: number },
  snapshots: ReadonlyMap<string, Snapshot>,
): ChangesDuringRun {
  const atStart = snapshots.get(run.toolUseId);
  if (atStart === undefined || 'problem' in atStart) return 'unknown';
  const later = snapshotsUntilAfter(run.endedAt, atStart, snapshots);
  if (later === null) return 'unknown';
  const trees = new Set<string>();
  for (const snapshot of later) {
    if ('problem' in snapshot) return 'unknown';
    trees.add(snapshot.tree);
  }
  const changes = [...trees].flatMap((tree) => changesBetween(worktree, atStart.tree, tree));
  return { changed: [...new Set(changes.map(({ file }) => file))].sort() };
}

// Each snapshot is taken before its call, so what the last call before the end changed shows only in the first one after it.
function snapshotsUntilAfter(
  endedAt: number,
  atStart: Snapshot,
  snapshots: ReadonlyMap<string, Snapshot>,
): Snapshot[] | null {
  const later = [...snapshots.values()].filter(({ at }) => at >= atStart.at).sort((a, b) => a.at - b.at);
  const firstAfterEnd = later.findIndex(({ at }) => at > endedAt);
  return firstAfterEnd === -1 ? null : later.slice(0, firstAfterEnd + 1);
}
