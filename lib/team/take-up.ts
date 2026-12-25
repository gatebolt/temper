import { DraftsUnavailable, type GitHost } from '../githost/github.ts';
import { prStore, type PrRecord } from '../prs.ts';
import { assignBot } from '../watch/assignment.ts';
import { unredactedFailureText } from '../watch/text.ts';
import type { Ctx } from '../watch/types.ts';
import { blocked, worktreeOf, type Advance, type Build, type Phase, type PhaseOf } from './build.ts';
import type { Progress } from './core/decisions/history.ts';
import { nextStep } from './core/decisions/next-step.ts';
import { stopped, stoppedUntilBranchIsBack, withDetails } from './core/decisions/stops.ts';
import { temperDid, turnInWords } from './core/ticket/story-changes.ts';
import { failureForTheWatcher } from './failures.ts';
import { dropFix } from './finished-cards.ts';

type TakingUp = PhaseOf<'starting-fix' | 'going-on'>;
type PullRequestNow = 'draft' | 'no-drafts' | 'none';
type Wording = { couldNot: string; didNot: string; isDraft: string };

const TOOK_THE_BRANCH = 'temper took the newest branch from GitHub';
const NOT_ON_GITHUB = 'temper goes on with its own copy of the branch, as GitHub has none yet';
const WORDING: Record<TakingUp['kind'], Wording> = {
  'starting-fix': {
    couldNot: 'temper could not start the fix',
    didNot: 'temper did not start the fix',
    isDraft: 'made the pull request a draft again',
  },
  'going-on': {
    couldNot: 'temper could not go on with the card',
    didNot: 'temper did not go on with the card',
    isDraft: 'goes on. The pull request is a draft until the team is done',
  },
};

// What a finished card's fix and a stopped card that goes on have in common.
export async function takeUp(build: Build, ctx: Ctx, phase: TakingUp): Promise<Advance> {
  try {
    return await takeUpBranch(build, ctx, phase);
  } catch (err) {
    if (failureForTheWatcher(err) !== null) throw err;
    const happened = withDetails(WORDING[phase.kind].couldNot, [unredactedFailureText(err)]);
    return blocked(stopped(happened, build.branch));
  }
}

// The mark comes off last: until then a failure leaves the card waiting for its fix.
async function takeUpBranch(build: Build, ctx: Ctx, phase: TakingUp): Promise<Advance> {
  const { o, m, card, ticket, branch } = build;
  const pullRequest = prStore(o.paths.prs).get(card.id);
  // Upkeep stops this build at the next poll, and moves the card.
  if (pullRequest !== null && ctx.host.prState(pullRequest.number) !== 'open') return { phase };
  const worktree = worktreeOf(build);
  const taken = worktree.takeFromGithub();
  // A card can stop before its first push.
  const isNotPushedYet = taken !== null && taken.isBranchGone && pullRequest === null;
  if (taken !== null && !isNotPushedYet) {
    const whatToDo = taken.isBranchGone ? stoppedUntilBranchIsBack : stopped;
    return blocked(whatToDo(`${WORDING[phase.kind].didNot}. ${taken.cannot}`, branch));
  }
  const progress = withCommitsOfOthers(build, worktree.head());
  const now = draftAgain(ctx.host, pullRequest);
  const did = isNotPushedYet ? NOT_ON_GITHUB : whatTemperDid(phase, now);
  await assignBot(o, ctx, card);
  await ticket.write({
    ...temperDid(ticket.story(), o.now(), did, turnInWords(nextStep(progress))),
    isTooEarlyToMerge: now === 'no-drafts',
  });
  dropFix(m.finishedCards, card.id);
  return { phase: phaseAfter(build), changes: { progress, headAtStop: null, backup: build.startBackup(worktree) } };
}

function phaseAfter({ isInstalled, newCard }: Build): Phase {
  const lastAtWork = "temper's own step";
  if (!isInstalled) return { kind: 'checked-out' };
  if (newCard !== null) return { kind: 'making-card', wanted: newCard, made: null, isLinked: false, lastAtWork };
  return { kind: 'between', lastAtWork };
}

function withCommitsOfOthers({ progress, headAtStop }: Build, head: string): Progress {
  if (headAtStop === null || headAtStop === head) return progress;
  const { plan, events } = progress;
  return { plan, events: [...events, { kind: 'others-committed', from: headAtStop, to: head }] };
}

function whatTemperDid({ kind }: TakingUp, now: PullRequestNow): string {
  switch (now) {
    case 'draft':
      return `${TOOK_THE_BRANCH} and ${WORDING[kind].isDraft}`;
    case 'no-drafts':
      return `${TOOK_THE_BRANCH}. The repo has no drafts, so the pull request stays as it is`;
    case 'none':
      return TOOK_THE_BRANCH;
  }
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
