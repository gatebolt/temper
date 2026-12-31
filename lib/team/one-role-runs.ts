import type { Card } from '../board.ts';
import { deleteBranch, removeDetachedWorktree, removeWorktree } from '../clone-worktrees.ts';
import { baseOf } from '../watch/project-branch.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import type { Advance, Build } from './build.ts';
import type { CardFacts } from './card-build.ts';
import type { CardNames, CardWorktree } from './card-types.ts';
import { cardNames, namesOfBranch } from './card-worktree.ts';
import { isQaRun } from './core/decisions/built-as.ts';
import { notStarted, withDetails } from './core/decisions/stops.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { endE2eRun } from './e2e-run.ts';
import { branchNamesOfCard } from './mirror-git.ts';
import { onBase } from './on-base.ts';
import { endProjectDesign } from './project-design.ts';
import { opened, type Cannot } from './proven-branch.ts';
import { readRepoSettings } from './repo-settings.ts';

// The design of a project is named after the project branch, as renaming the Initiative keeps that.
function runNames(card: Card, base: string): CardNames {
  const branch = card.type === 'initiative' ? base : cardNames(card).branch;
  return namesOfBranch(card.ticket, branch.replace(/^[^/]+\//, 'run/'));
}

export async function factsOfRun(o: CycleOptions, ctx: Ctx, card: Card): Promise<CardFacts | NeedsYou> {
  const base = await baseOf(o, ctx, card);
  const settings = readRepoSettings(ctx.host, base, { needsQa: card.type === 'qa' });
  if ('refused' in settings) return notStarted(withDetails('The repo is not ready for temper', [settings.refused]));
  clearRun(o, ctx, card);
  return { names: runNames(card, base), criteria: [], settings, base };
}

// Deletes what a run left in the clone without asking the user: what is kept of a run is not on its branch.
export function clearRun(o: CycleOptions, ctx: Ctx, card: Card): void {
  for (const branch of branchNamesOfCard(ctx, card).inClone) {
    const names = namesOfBranch(card.ticket, branch);
    removeFolderOf(o, ctx, names);
    deleteBranch(withSteps(o, ctx, names), branch);
  }
}

function removeFolderOf(o: CycleOptions, ctx: Ctx, names: CardNames): void {
  const repo = withSteps(o, ctx, names);
  removeWorktree(repo, names.branch);
  removeDetachedWorktree(repo, names.slug);
}

function withSteps(o: CycleOptions, { clone, host }: Ctx, { ticket }: CardNames) {
  return { clone, host, step: (name: string, what: string) => o.post(`${ticket} watch: ${name} — ${what}`) };
}

// Its branch in a new folder, without the files that were left in the old one.
export function checkOutAgain({ o, names, onTeam }: Build, ctx: Ctx): CardWorktree | Cannot {
  removeFolderOf(o, ctx, names);
  return opened(onBase(ctx, onTeam.base), names);
}

export async function endRun(build: Build, ctx: Ctx): Promise<Advance> {
  const notDone = await (isQaRun(build.progress.events) ? endE2eRun(build, ctx) : endProjectDesign(build, ctx));
  if (notDone !== null) return notDone;
  clearRun(build.o, ctx, build.card);
  return { phase: { kind: 'finished' } };
}
