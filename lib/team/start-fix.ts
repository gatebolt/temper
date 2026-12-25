import { DraftsUnavailable, type GitHost } from '../githost/github.ts';
import { prStore, type PrRecord } from '../prs.ts';
import { assignBot } from '../watch/assignment.ts';
import { unredactedFailureText } from '../watch/text.ts';
import type { Ctx } from '../watch/types.ts';
import { blocked, worktreeOf, type Advance, type Build, type PhaseOf } from './build.ts';
import { nextStep } from './core/decisions/next-step.ts';
import { stopped, stoppedUntilBranchIsBack, withDetails } from './core/decisions/stops.ts';
import { temperDid, turnInWords } from './core/ticket/story-changes.ts';
import { failureForTheWatcher } from './failures.ts';
import { dropFix } from './finished-cards.ts';
import { branchesOnGithub } from './mirror-git.ts';

type PullRequestNow = 'draft' | 'no-drafts' | 'none';

const TOOK_THE_BRANCH = 'temper took the newest branch from GitHub';
const WHAT_TEMPER_DID: Record<PullRequestNow, string> = {
  draft: `${TOOK_THE_BRANCH} and made the pull request a draft again`,
  'no-drafts': `${TOOK_THE_BRANCH}. The repo has no drafts, so the pull request stays as it is`,
  none: TOOK_THE_BRANCH,
};

export async function startFix(build: Build, ctx: Ctx, phase: PhaseOf<'starting-fix'>): Promise<Advance> {
  try {
    return await takeUp(build, ctx, phase);
  } catch (err) {
    if (failureForTheWatcher(err) !== null) throw err;
    const happened = withDetails('temper could not start the fix', [unredactedFailureText(err)]);
    return blocked(stopped(happened, build.branch));
  }
}

// The mark comes off last: until then a failure leaves the card waiting for its fix.
async function takeUp(build: Build, ctx: Ctx, phase: PhaseOf<'starting-fix'>): Promise<Advance> {
  const { o, m, card, ticket, progress, branch } = build;
  const pullRequest = prStore(o.paths.prs).get(card.id);
  // Upkeep stops this build at the next poll, and moves the card.
  if (pullRequest !== null && ctx.host.prState(pullRequest.number) !== 'open') return { phase };
  const worktree = worktreeOf(build);
  const taken = worktree.takeFromGithub();
  if (taken !== null) {
    const whatToDo = branchesOnGithub(ctx).includes(branch) ? stopped : stoppedUntilBranchIsBack;
    return blocked(whatToDo(`temper did not start the fix. ${taken.cannot}`, branch));
  }
  const now = draftAgain(ctx.host, pullRequest);
  await assignBot(o, ctx, card);
  await ticket.write({
    ...temperDid(ticket.story(), o.now(), WHAT_TEMPER_DID[now], turnInWords(nextStep(progress))),
    isTooEarlyToMerge: now === 'no-drafts',
  });
  dropFix(m.finishedCards, card.id);
  const changes = { backup: build.startBackup(worktree) };
  return { phase: { kind: 'between', lastAtWork: "temper's own step" }, changes };
}

function draftAgain(host: GitHost, pullRequest: PrRecord | null): PullRequestNow {
  if (pullRequest === null) return 'none';
  try {
    host.markDraft(pullRequest.number);
    return 'draft';
  } catch (err) {
    if (err instanceof DraftsUnavailable) return 'no-drafts';
    throw err;
  }
}
