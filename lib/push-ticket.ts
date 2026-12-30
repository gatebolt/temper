// Pushes a ticket's branch once the gates have passed on it, and opens or updates its pull request.
import type { Card } from './board.ts';
import { prTitle, withTrailers } from './conventional.ts';
import { sectionText } from './description.ts';
import type { GitHost } from './githost/github.ts';
import { gateBranch } from './land-gates.ts';
import { makeScratch, type Land } from './land-run.ts';
import { PullRequestEnded, Refusal } from './not-landed.ts';
import { isNoLongerTeamsDraft, type PrRecord } from './prs.ts';
import { ticketBranches } from './safe-git.ts';
import { runsTheGates } from './team/core/ticket/pull-request-story.ts';
import { makeBranchFromGithub } from './team/mirror-git.ts';

export type Pr = { number: number; url: string };
// `tip`: the commit that the gates passed on.
export type Pushed = { pr: Pr; tip: string };

const reviewSummary = (description: string) => sectionText(description, 'Review record') || 'No review record on the card.';

export const prText = (card: Card, sessions: string[]) => ({
  title: prTitle(card),
  body: withTrailers(reviewSummary(card.description), { card: card.ticket, sessions }),
});

// More than one branch per ticket is the user's to sort out.
function findBranch(clone: string, ticket: string) {
  const found = ticketBranches(clone, ticket);
  if (found.length > 1) throw new Refusal(`several branches for ${ticket}: ${found.join(', ')}`);
  return found[0] ?? null;
}

// The record of a project's ticket that has landed before. Its branch on GitHub can be ahead of the clone's: upkeep
// merges the base in there, and people push.
function landedInProject({ prs, card }: Land): PrRecord | null {
  const rec = prs.get(card.id);
  return rec?.kind === 'project-ticket' && isNoLongerTeamsDraft(rec) ? rec : null;
}

// A computer that has not built the card has no branch of it.
function branchFromGithub(land: Land): string | null {
  const rec = landedInProject(land);
  if (rec === null) return null;
  land.host.fetch();
  makeBranchFromGithub(land, rec.branch);
  return rec.branch;
}

export function branchToLand(land: Land): string {
  const { clone, card } = land;
  // Before the branch, as the project branch has the name of one of its branches.
  if (card.type === 'initiative') throw new Refusal('an Initiative has no work of its own to land');
  const branch = findBranch(clone, card.ticket) ?? branchFromGithub(land);
  if (!branch) throw new Refusal(`no branch for ${card.ticket}`);
  return branch;
}

function isAncestor(sg: Land['sg'], dir: string, commit: string, of: string) {
  try { sg(dir, ['merge-base', '--is-ancestor', commit, of]); return true; } catch { return false; }
}

// The card's branch, taken from the clone into the host's mirror, checked out in the scratch clone: its commit.
function checkoutBranch(land: Land, scratch: string, branch: string) {
  const tip = land.host.take(land.clone, branch);
  land.host.fetchInto(scratch, [`+${tip}:refs/heads/${branch}`]);
  land.sg(scratch, ['checkout', '-q', branch]);
  return tip;
}

function checkoutNewest(land: Land, scratch: string, branch: string) {
  const tip = checkoutBranch(land, scratch, branch);
  const onGithub = `refs/remotes/origin/${branch}`;
  if (landedInProject(land) === null || !isAncestor(land.sg, scratch, tip, onGithub)) return tip;
  land.sg(scratch, ['merge', '-q', '--ff-only', onGithub]);
  return land.sg(scratch, ['rev-parse', 'HEAD']);
}

export async function pushTicket(land: Land, branch: string): Promise<Pushed> {
  const { card, host, target, prs } = land;
  const scratch = makeScratch(land);
  const tip = checkoutNewest(land, scratch, branch);
  await land.tell(card, runsTheGates(target));
  await gateBranch(land, scratch, branch);
  const tracked = prs.get(card.id);
  // The user may have closed or merged it while the gates ran.
  const state = tracked && host.prState(tracked.number);
  if (state === 'merged' || state === 'closed') throw new PullRequestEnded(state);
  host.push(tip, branch);
  const text = prText(card, land.sessions);
  const open = tracked?.branch === branch ? tracked : openPrOf(host, branch);
  if (open === null) return { pr: host.openPr({ head: branch, base: target, ...text }), tip };
  host.describePr(open.number, text);
  host.markReady(open.number);
  return { pr: { number: open.number, url: open.url }, tip };
}

function openPrOf(host: GitHost, branch: string): Pr | null {
  const found = host.findPr(branch);
  return found?.state === 'OPEN' ? found : null;
}
