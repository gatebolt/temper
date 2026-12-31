import type { GitHost } from '../githost/github.ts';
import { DraftsUnavailable } from '../githost/host-error.ts';
import { prStore, type PrRecord } from '../prs.ts';
import { assignBot } from '../watch/assignment.ts';
import { unredactedFailureText } from '../watch/text.ts';
import type { Ctx } from '../watch/types.ts';
import { betweenSteps, blocked, worktreeOf, type Advance, type Build, type Phase, type PhaseOf } from './build.ts';
import type { CardWorktree } from './card-types.ts';
import { hasLeftDocsOnly, isQaRun } from './core/decisions/built-as.ts';
import type { Progress } from './core/decisions/history.ts';
import { stopped, stoppedUntilBranchIsBack, withDetails } from './core/decisions/stops.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { keepTests, testsOfRun } from './e2e-tests.ts';
import { failureForTheWatcher } from './failures.ts';
import { checkOutAgain } from './one-role-runs.ts';
import { ownStepDone } from './progress-on-card.ts';
import { readRepoSettings } from './repo-settings.ts';

type TakingUp = PhaseOf<'taking-up'>;
type PullRequestNow = 'draft' | 'no-drafts' | 'none';

const NOT_STARTED = {
  fix: 'temper did not start the fix',
  change: 'temper did not start the change',
  card: 'temper did not go on with the card',
};
const COULD_NOT_START = {
  fix: 'temper could not start the fix',
  change: 'temper could not start the change',
  card: 'temper could not go on with the card',
};
const GOES_ON = 'temper goes on with the card';
const TOOK_THE_BRANCH = 'temper took the newest branch from GitHub';
const FIX_STARTS: Record<PullRequestNow, string> = {
  draft: `${TOOK_THE_BRANCH} and made the pull request a draft again`,
  'no-drafts': `${TOOK_THE_BRANCH}. The repo has no drafts, so the pull request stays as it is`,
  none: TOOK_THE_BRANCH,
};

// For a finished card that broke, and for a card that stopped until the user said something or put something right.
export async function takeUp(build: Build, ctx: Ctx, phase: TakingUp): Promise<Advance> {
  try {
    const again = isQaRun(build.progress.events) ? await freshForQa(build, ctx) : {};
    if ('happened' in again) return blocked(again);
    const { phase: next, changes } = await startAgain({ ...build, ...again }, ctx, phase);
    return { phase: next, changes: { ...again, ...changes } };
  } catch (err) {
    if (failureForTheWatcher(err) !== null) throw err;
    const happened = withDetails(COULD_NOT_START[phase.what], [unredactedFailureText(err)]);
    return blocked(stopped(happened, build.branch));
  }
}

// The product, the tests and the install may have changed since QA stopped, and what QA left is not needed. The tests come
// before the merge of the base: what a merge brought is found only while it is the newest commit.
async function freshForQa(
  build: Build,
  ctx: Ctx,
): Promise<NeedsYou | Partial<Pick<Build, 'worktree' | 'isInstalled' | 'tests' | 'onTeam'>>> {
  const tests = await testsOfRun(build, ctx);
  if ('happened' in tests) return tests;
  const worktree = checkOutAgain(build, ctx);
  if ('cannot' in worktree) return worktree.cannot;
  return { ...keepTests(build, worktree, tests), worktree, isInstalled: false };
}

// finishedCards lets go of the card last: until then a failure leaves it waiting there. After that only the build
// knows how far the card is.
async function startAgain(build: Build, ctx: Ctx, phase: TakingUp): Promise<Advance> {
  const { o, m, card, ticket, branch } = build;
  const pullRequest = prStore(o.paths.prs).get(card.id);
  // Upkeep stops this build at the next poll, and moves the card.
  if (pullRequest !== null && ctx.host.prState(pullRequest.number) !== 'open') return { phase };
  const worktree = worktreeOf(build);
  const wasOnGithub = build.backup?.wasOnGithub() ?? false;
  const taken = worktree.takeFromGithub();
  if (taken !== null && (wasOnGithub || !taken.isBranchGone)) {
    const canBeRestored = taken.isBranchGone && pullRequest !== null;
    const whatToDo = canBeRestored ? stoppedUntilBranchIsBack : stopped;
    return blocked(whatToDo(`${NOT_STARTED[phase.what]}. ${taken.cannot}`, branch));
  }
  const notReady = whyRepoIsNotReady(build, ctx);
  if (notReady !== null) return blocked(notReady);
  const progress = withCodeOfOthers(build, worktree);
  const now = draftAgain(ctx.host, pullRequest);
  await assignBot(o, ctx, card);
  const did = phase.what === 'card' ? [GOES_ON, ...build.checked].join('\n  - ') : FIX_STARTS[now];
  await ticket.write({
    ...ownStepDone(build, progress, did),
    isTooEarlyToMerge: now === 'no-drafts',
  });
  m.finishedCards.delete(card.id);
  const newBackup = build.startBackup(worktree, wasOnGithub);
  return { phase: whereItStopped(build), changes: { progress, checked: [], tipAtLastStop: null, backup: newBackup } };
}

// The whole team needs all of the settings, and nobody has looked at them since the card was claimed.
function whyRepoIsNotReady({ progress, branch, onTeam }: Build, ctx: Ctx): NeedsYou | null {
  if (!hasLeftDocsOnly(progress.events)) return null;
  const settings = readRepoSettings(ctx.host, onTeam.base, { needsQa: true });
  if (!('refused' in settings)) return null;
  return stopped(withDetails('The repo is not ready for temper', [settings.refused]), branch);
}

// With no tip to compare with, all of it is tested and checked, and nothing in it is taken for the work of others.
function withCodeOfOthers({ progress, tipAtLastStop }: Build, worktree: CardWorktree): Progress {
  if (tipAtLastStop === null) return progress;
  const to = worktree.tip();
  const from = tipAtLastStop.commit ?? to;
  if (tipAtLastStop.commit !== null && !worktree.isCodeChanged(from, to)) return progress;
  return { plan: progress.plan, events: [...progress.events, { kind: 'others-committed', from, to }] };
}

// Once a round has ended, the base is merged only where the steps say so.
function whereItStopped(build: Build): Phase {
  const { isInstalled, progress } = build;
  if (isInstalled) return betweenSteps(build, "temper's own step");
  const hasNoReport = !progress.events.some((event) => 'handoff' in event);
  return { kind: 'checked-out', isBaseNewer: hasNoReport || isQaRun(progress.events) };
}

export function draftAgain(host: GitHost, pullRequest: PrRecord | null): PullRequestNow {
  if (pullRequest === null) return 'none';
  try {
    host.markDraft(pullRequest.number);
    return 'draft';
  } catch (err) {
    if (err instanceof DraftsUnavailable) return 'no-drafts';
    throw err;
  }
}
