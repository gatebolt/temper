import type { Card } from '../board.ts';
import { deleteBranch, removeDetachedWorktree, removeWorktree } from '../clone-worktrees.ts';
import { ticketBranches } from '../safe-git.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { isRunBranch } from '../workflow.ts';
import type { CardNames } from './card-types.ts';
import { namesOfBranch } from './card-worktree.ts';

// Deletes what a run left in the clone without asking the user: what is kept of a run is not on its branch.
export function clearRun(o: CycleOptions, ctx: Ctx, card: Card): void {
  for (const branch of ticketBranches(ctx.clone, card.ticket).filter(isRunBranch)) {
    const names = namesOfBranch(card.ticket, branch);
    removeFolderOf(o, ctx, names);
    deleteBranch(withSteps(o, ctx, names), branch);
  }
}

export function removeFolderOf(o: CycleOptions, ctx: Ctx, names: CardNames): void {
  const repo = withSteps(o, ctx, names);
  removeWorktree(repo, names.branch);
  removeDetachedWorktree(repo, names.slug);
}

function withSteps(o: CycleOptions, { clone, host }: Ctx, { ticket }: CardNames) {
  return { clone, host, step: (name: string, what: string) => o.post(`${ticket} watch: ${name} — ${what}`) };
}
