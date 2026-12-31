import type { Card } from '../board.ts';
import type { CycleOptions } from '../watch/types.ts';
import { branchReports } from './branch-reports.ts';
import type { CardNames, CardOnTeam, CardWorktree } from './card-types.ts';
import { openWorktree } from './card-worktree.ts';
import { designPath, planPath } from './core/card-files.ts';
import { criteriaOf } from './core/criteria.ts';
import type { BranchReports } from './core/decisions/branch-texts.ts';
import { isOneRoleCard, needsQaFile } from './core/decisions/built-as.ts';
import { criteriaThatCount, splitIn } from './core/decisions/pieces.ts';
import { leftToUser, stopped, withDetails } from './core/decisions/stops.ts';
import type { Walk } from './core/decisions/walk-the-chain.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import type { Refusal } from './core/types.ts';
import { failureForTheWatcher } from './failures.ts';
import { projectBranchIn, type OnBase } from './on-base.ts';
import { projectDesignFor } from './project-design.ts';
import { readRepoSettings } from './repo-settings.ts';
import { reasonOf } from './session-result.ts';

export type Cannot = { cannot: NeedsYou };
export type ProvenBranch = {
  onTeam: CardOnTeam;
  worktree: CardWorktree;
  walk: Walk;
  reports: BranchReports;
  installCommand: string | null;
};
type OnBranch = { on: OnBase; card: Card; names: CardNames };
type Known = { walkBy: (reports: BranchReports) => Walk | Refusal; takesFromGithub: boolean };

export const CANNOT_GO_ON = 'temper could not go on with the card';

export function orCannot<T>(o: CycleOptions, { branch }: Pick<CardNames, 'branch'>, work: () => T): T | Cannot {
  try {
    return work();
  } catch (err) {
    if (failureForTheWatcher(err) !== null) throw err;
    return { cannot: stopped(withDetails(CANNOT_GO_ON, [reasonOf(err, o)]), branch) };
  }
}

export function opened(on: OnBase, names: CardNames): CardWorktree | Cannot {
  const worktree = openWorktree(on, names);
  return 'cannot' in worktree ? { cannot: stopped(`${CANNOT_GO_ON}. ${worktree.cannot}`, names.branch) } : worktree;
}

// The card's worktree, and the steps that the reports and the commits on its branch prove.
export function provenBranch({ on, card, names }: OnBranch, { walkBy, takesFromGithub }: Known): ProvenBranch | Cannot {
  const { ticket, slug, branch } = names;
  const worktree = opened(on, names);
  if ('cannot' in worktree) return worktree;
  // What it refuses is told when the card goes on: here the branch counts as it is in the clone.
  if (takesFromGithub) worktree.takeFromGithub();
  const reports = branchReports(worktree, slug);
  const walk = walkBy(reports);
  if ('refused' in walk) {
    return { cannot: leftToUser(`${CANNOT_GO_ON}: ${walk.refused}.`, branch, projectBranchIn(on)) };
  }
  // A split card keeps the criteria that it was split by, whatever the card says since then.
  const isSplit = splitIn(walk.progress.events) !== null;
  const criteria = isSplit ? criteriaThatCount(walk.progress, []) : criteriaOnCard(card);
  if ('refused' in criteria) {
    return { cannot: stopped(withDetails('temper cannot read what to build', [criteria.refused]), branch) };
  }
  const settings = readRepoSettings(on.host, on.base, { needsQa: needsQaFile(walk.progress.events) });
  if ('refused' in settings) {
    return { cannot: stopped(withDetails('The repo is not ready for temper', [settings.refused]), branch) };
  }
  putPlanningBack(worktree, names, walk);
  const { gates, install: installCommand } = settings;
  const { designFiles } = walk;
  const projectDesign = projectDesignFor(on, worktree);
  const onTeam = { ticket, slug, base: on.base, criteria, gates, designFiles, projectDesign, said: [] };
  return { onTeam, worktree, walk, reports, installCommand };
}

const criteriaOnCard = (card: Card): string[] | Refusal => (isOneRoleCard(card) ? [] : criteriaOf(card.description));

// A role that goes on may have its draft on disk, which only an unclear place takes from it.
function putPlanningBack(worktree: CardWorktree, { slug }: CardNames, { designText, planText, unclear }: Walk): void {
  for (const [file, text] of [
    [designPath(slug), designText],
    [planPath(slug), planText],
  ] as const) {
    if (text !== null && (unclear !== null || worktree.readOnDisk(file) === null)) worktree.putBack(file, text);
  }
}
