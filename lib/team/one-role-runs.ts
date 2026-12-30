import type { Card } from '../board.ts';
import { deleteBranch, removeDetachedWorktree, removeWorktree } from '../clone-worktrees.ts';
import { baseOf } from '../watch/project-branch.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import type { Advance, Build } from './build.ts';
import type { CardFacts } from './card-build.ts';
import type { CardNames } from './card-types.ts';
import { namesOfBranch } from './card-worktree.ts';
import { notStarted, withDetails } from './core/decisions/stops.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { branchNamesOfCard } from './mirror-git.ts';
import { endProjectDesign } from './project-design.ts';
import { readRepoSettings } from './repo-settings.ts';

// Named after the project branch, as renaming the Initiative keeps that.
export function runNames(ticket: string, projectBranch: string): CardNames {
  return namesOfBranch(ticket, projectBranch.replace(/^project\//, 'run/'));
}

export async function factsOfRun(o: CycleOptions, ctx: Ctx, card: Card): Promise<CardFacts | NeedsYou> {
  const base = await baseOf(o, ctx, card);
  const settings = readRepoSettings(ctx.host, base, { needsQa: false });
  if ('refused' in settings) return notStarted(withDetails('The repo is not ready for temper', [settings.refused]));
  clearRun(o, ctx, card);
  return { names: runNames(card.ticket, base), criteria: [], settings, base };
}

// Deletes what a run left in the clone without asking the user: what is kept of a run is not on its branch.
export function clearRun(o: CycleOptions, { clone, host }: Ctx, card: Card): void {
  const step = (name: string, what: string) => o.post(`${card.ticket} watch: ${name} — ${what}`);
  for (const branch of branchNamesOfCard({ clone, host }, card).inClone) {
    removeWorktree({ clone, host, step }, branch);
    removeDetachedWorktree({ clone, host, step }, namesOfBranch(card.ticket, branch).slug);
    deleteBranch({ clone, host, step }, branch);
  }
}

export async function endRun(build: Build, ctx: Ctx): Promise<Advance> {
  const notDone = await endProjectDesign(build, ctx);
  if (notDone !== null) return notDone;
  clearRun(build.o, ctx, build.card);
  return { phase: { kind: 'finished' } };
}
