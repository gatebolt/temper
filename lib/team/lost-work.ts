import type { Card, Comment } from '../board.ts';
import { baseOnGithub } from '../watch/project-branch.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { isOneRoleCard } from './core/decisions/built-as.ts';
import { leftToUser, notStarted, runStartsAgain } from './core/decisions/stops.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import type { RecordedPlace } from './core/ticket/read-progress.ts';
import { branchNamesOfCard } from './mirror-git.ts';
import { onBase, projectBranchIn } from './on-base.ts';
import { orCannot } from './proven-branch.ts';
import { placeOf, pullRequestOf, pullRequestOnGithub } from './restored-card.ts';

// For a card with no branch any more. Null when no step of the team was done on it, or its pull request has ended.
export async function lostBranch(
  o: CycleOptions,
  ctx: Ctx,
  card: Card,
  comments: readonly Comment[],
): Promise<NeedsYou | null> {
  const place = placeOf(o, card, comments);
  if (place === null || !hasStepDone(place)) return null;
  if (pullRequestOf({ o, ctx, card }, place.branch)?.isOpen === false) return null;
  return workIsGone(o, ctx, card, place);
}

// For a card that says where it stopped, when it can't be restored. Null when it doesn't say so, or when its pull request
// has ended.
export async function whyNothingIsLeft(
  o: CycleOptions,
  ctx: Ctx,
  card: Card,
  comments: readonly Comment[],
): Promise<NeedsYou | null> {
  const place = placeOf(o, card, comments);
  if (place === null) return null;
  const { branch } = place;
  const found = orCannot(o, { branch }, () => {
    // GitHub deletes the branch at a merge, and temper's record can still say that the pull request is open.
    if (pullRequestOnGithub(ctx, branch)?.isOpen === false) return null;
    const { inClone, onGithub } = branchNamesOfCard(ctx, card);
    return { isThere: [...inClone, ...onGithub].includes(branch) };
  });
  if (found === null) return null;
  if ('cannot' in found) return found.cannot;
  return found.isThere ? noWorkOfTeam(o, ctx, card, branch) : workIsGone(o, ctx, card, place);
}

export async function noWorkOfTeam(o: CycleOptions, ctx: Ctx, card: Card, branch: string): Promise<NeedsYou> {
  if (isOneRoleCard(card)) return runStartsAgain();
  const projectBranch = await projectBranchOfTicket(o, ctx, card);
  return leftToUser('temper has no work of the team to go on from.', branch, projectBranch);
}

async function workIsGone(o: CycleOptions, ctx: Ctx, card: Card, place: RecordedPlace): Promise<NeedsYou> {
  if (isOneRoleCard(card)) return runStartsAgain();
  const { branch } = place;
  if (!hasStepDone(place)) {
    return notStarted(`temper stopped before the team's first step was done, and the branch ${branch} is gone.`);
  }
  const happened = `The branch ${branch} is gone, and the team's work with it.`;
  return leftToUser(happened, branch, await projectBranchOfTicket(o, ctx, card));
}

async function projectBranchOfTicket(o: CycleOptions, ctx: Ctx, card: Card): Promise<string | null> {
  const base = await baseOnGithub(o, ctx, card);
  return base === null ? null : projectBranchIn(onBase(ctx, base));
}

const hasStepDone = ({ events }: RecordedPlace): boolean => events.some((event) => 'name' in event);
