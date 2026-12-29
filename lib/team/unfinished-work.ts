import type { CardWorktree } from './card-types.ts';
import { strayCommitProblem } from './core/roles/field-checks.ts';
import type { Role } from './core/types.ts';
import { planningFilesOf } from './planning-files.ts';
import { workerOf, type AtWork } from './round.ts';

// Files that the role may not commit stay as they are, and stop the card. A merge in conflict is not saved: the role
// merges again.
export function saveUnfinishedWork(atWork: AtWork, slug: string, worktree: CardWorktree): string | null {
  const { role } = atWork.step;
  worktree.removeIndexLock();
  worktree.deleteHalfWritten();
  worktree.undoConflict();
  if (strayCommitProblem(role, worktree.changedFiles()) !== null) return null;
  return worktree.saveUnfinished(workerOf(atWork), changedDraftOf(role, slug, worktree));
}

// The next role's report is refused for a design or a plan that is not committed, so the draft must be.
function changedDraftOf(role: Role, slug: string, worktree: CardWorktree): string | null {
  const own = planningFilesOf(slug).find(({ owner }) => owner === role);
  if (own === undefined) return null;
  const onDisk = worktree.readOnDisk(own.file);
  return onDisk === null || onDisk === worktree.lastText(own.file, 'HEAD') ? null : own.file;
}
