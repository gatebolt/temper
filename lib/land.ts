// The runner's own code, never Claude: lands a card from the watcher's clone onto GitHub, working in a private
// scratch clone. A ticket's branch is pushed and gets a PR to main, or to its project's branch. A card session could
// have written the clone's git config and hooks, so every git command here turns hooks and fsmonitor off, and a land
// refuses to start while the config names a command to run. The card's commits are taken into the host's mirror and
// pushed from there, never from the clone. Pushes are never forced.
import { trustedWorktreeOf } from './clone-worktrees.ts';
import { redact } from './events.ts';
import { movedAwayTo, newLand, removeScratches, type Land, type LandOptions } from './land-run.ts';
import { configRefusal, Refusal, whyNotLanded, type NotLanded, type Waiting } from './not-landed.ts';
import { recordPr } from './pr-line.ts';
import { leaveToUserFromNowOn } from './prs.ts';
import { branchToLand, pushTicket, type Pr, type Pushed } from './push-ticket.ts';
import { requireRepoPath, worktreesDirProblem } from './safe-git.ts';
import { notGivenToTeam, notStarted, withDetails } from './team/core/decisions/stops.ts';
import { waitsForChecks } from './team/core/ticket/pull-request-story.ts';
import { temperStopped } from './team/core/ticket/story-changes.ts';
import { kindOfPr, projectBranchIn } from './team/on-base.ts';
import { withJsonForms } from './transcripts.ts';
import { LABEL, LANDABLE } from './workflow.ts';

// What a land came to: `skip` to leave the card labelled for the next land, `aborted` when the watcher was stopping.
export type LandResult =
  | { ok: true; pr: Pr }
  | { ok: false; reason: string; skip?: boolean; aborted?: boolean };

// The board side of a land. The label comes off last, so a Kaneo failure anywhere here leaves the card
// labelled: the next cycle comes back through it and finishes.
async function finishTicket(land: Land, branch: string, { pr, tip }: Pushed): Promise<LandResult> {
  const { card, board, host, target, isInProject, prs, projectId, version, step } = land;
  await recordPr(board, card, pr.url, version);
  const kind = kindOfPr({ base: target, isInProject });
  prs.track({
    cardId: card.id, projectId, repo: host.repo, number: pr.number, url: pr.url, branch,
    ...(kind.kind === 'project-ticket' ? { ...kind, gatedHead: tip } : kind),
  });
  await land.tell(card, waitsForChecks(pr.url, target));
  await board.unlabel(card.id, LABEL.readyToLand);
  step('pushed', `${branch}, PR ${pr.url}`);
  return { ok: true, pr };
}

// What a refusal quotes, from GitHub or a gate, can hold a secret.
async function leaveToUser(
  land: Land, refusal: Refusal, branch: string | null, whyNotSent: string | null,
): Promise<LandResult> {
  const { board, card, secrets, step, target, isInProject } = land;
  const reason = redact(refusal.message, withJsonForms(secrets()));
  const happened = notGivenToTeam(withDetails('temper could not land the card', [reason]), whyNotSent);
  const whatToDo = (on: string) => (land.isHeld(card)
    ? refusal.whatToDo(happened, on)
    : refusal.whatToDoAlone(happened, on, projectBranchIn({ base: target, isInProject })));
  // Before the card is Blocked: when Kaneo fails at that, the next poll follows the pull request again and lands it.
  leaveToUserFromNowOn(land.prs, card.id);
  await land.block(card, branch === null ? notStarted(happened) : whatToDo(branch));
  await board.unlabel(card.id, LABEL.readyToLand);
  step('blocked', reason);
  return { ok: false, reason };
}

async function leaveWhereMoved({ tell, board, card, step }: Land, column: string): Promise<LandResult> {
  await tell(card, temperStopped(`as the card was moved to ${column}`));
  await board.unlabel(card.id, LABEL.readyToLand);
  const reason = `card is ${column}`;
  step('skipped', reason);
  return { ok: false, reason, skip: true };
}

async function waitForNextLand({ card, secrets, step, tell }: Land, waiting: Waiting): Promise<LandResult> {
  step('waiting', waiting.reason);
  const reason = redact(waiting.reason, withJsonForms(secrets()));
  await tell(card, waiting.inWords(reason));
  return { ok: false, skip: true, reason };
}

async function stopWithWatcher({ card, step, tell }: Land): Promise<LandResult> {
  step('stopped', 'the watcher is stopping; the card stays labelled for the next land');
  await tell(card, { now: 'temper was stopped while it ran the gates, and runs them again once it is started' });
  return { ok: false, reason: 'stopped', aborted: true };
}

// To the team when it can fix it, or else to the user.
async function giveBack(land: Land, refusal: Refusal, branch: string | null): Promise<LandResult> {
  const { failure } = refusal;
  const sent = failure === null ? null : await land.sendToTeam(land.card, { kind: 'landing-failed', failure });
  if (sent?.isSent) return { ok: false, reason: refusal.message };
  const column = await movedAwayTo(land);
  if (column !== null) return leaveWhereMoved(land, column);
  return leaveToUser(land, refusal, branch, sent?.whyNot ?? null);
}

function refuseUnsafeClone({ clone, host }: Land) {
  const risky = configRefusal(clone, host);
  if (risky) throw risky;
  const problem = worktreesDirProblem(clone);
  if (problem) throw new Refusal(`clone ${problem}`);
}

type Attempt = { kind: 'pushed'; branch: string; pushed: Pushed } | (NotLanded & { branch: string | null });

async function tryToPush(land: Land): Promise<Attempt> {
  let branch: string | null = null;
  let worktree: string | null = null;
  try {
    refuseUnsafeClone(land);
    branch = branchToLand(land);
    worktree = trustedWorktreeOf(land.clone, branch);
    return { kind: 'pushed', branch, pushed: await pushTicket(land, branch) };
  } catch (err) {
    return { ...whyNotLanded(err, worktree), branch };
  } finally {
    removeScratches(land);
  }
}

export async function landCard(options: LandOptions): Promise<LandResult> {
  const { card: given, board, clone, target } = options;
  requireRepoPath(clone, 'clone');
  if (typeof target !== 'string' || !target) throw new Error('target is missing');
  const card = await board.getCard(given.id);
  const land = newLand(card, options);
  if (!LANDABLE.has(card.column)) return leaveWhereMoved(land, card.column);
  const attempt = await tryToPush(land);
  switch (attempt.kind) {
    case 'pushed': return finishTicket(land, attempt.branch, attempt.pushed);
    case 'moved-away': return leaveWhereMoved(land, attempt.column);
    case 'waiting': return waitForNextLand(land, attempt);
    case 'aborted': return stopWithWatcher(land);
    case 'refused': return giveBack(land, attempt.refusal, attempt.branch);
  }
}
