import type { Card, Comment } from '../board.ts';
import { prStore } from '../prs.ts';
import { baseOf } from '../watch/project-branch.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import type { CardNames } from './card-types.ts';
import { cardNames, namesOfBranch } from './card-worktree.ts';
import type { BranchReports } from './core/decisions/branch-texts.ts';
import { commitAtStop, eventsToGoOnFrom } from './core/decisions/restored-place.ts';
import { stopped } from './core/decisions/stops.ts';
import { walkOfRebased, walkTheChain, type Elsewhere, type Walk } from './core/decisions/walk-the-chain.ts';
import type { RecordedPlace } from './core/ticket/read-progress.ts';
import type { PrComment, Refusal } from './core/types.ts';
import { isWork, markReadyToMerge, workAtEnd, type FinishedCard } from './finished-cards.ts';
import { branchesOnGithub } from './mirror-git.ts';
import { onBase } from './on-base.ts';
import { orCannot, provenBranch, type Cannot, type ProvenBranch } from './proven-branch.ts';
import { botId, elsewhere, placeInStory, placeOf, pullRequestOf, saidOnPullRequest } from './restored-card.ts';
import { progressChangedAt, progressOnCard } from './ticket-writer.ts';
import { logWalk, whereItGoesOn } from './walk-in-log.ts';

// `said`: the comments on GitHub, when PROGRESS names any.
export type FinishedAgain = { finished: FinishedCard; said: readonly PrComment[] };
type Done = { place: RecordedPlace; tip: string; names: CardNames; isOnGithub: boolean };

// What temper held of a finished card before it ended, from the card and its branch. Null when the team has not
// finished it, or when its pull request has ended.
export async function finishedAgain(o: CycleOptions, ctx: Ctx, card: Card): Promise<FinishedAgain | Cannot | null> {
  const comments = await ctx.board.comments(card);
  const place = placeOf(o, card, comments);
  if (place === null) {
    const whyLost = whyPlaceIsLost(o, card, comments);
    if (whyLost === null) return null;
    const branch = prStore(o.paths.prs).get(card.id)?.branch ?? cardNames(card).branch;
    return { cannot: stopped(whyLost, branch) };
  }
  const { now } = place;
  if (now.kind !== 'done') return null;
  const names = namesOfBranch(card.ticket, place.branch);
  const on = onBase(ctx, await baseOf(o, ctx, card));
  return orCannot(o, names, () => {
    const pullRequest = pullRequestOf({ o, ctx, card }, names.branch);
    if (pullRequest?.isOpen === false) return null;
    const said = saidOnPullRequest(ctx, place, pullRequest);
    const walkBy = (reports: BranchReports) => walkOfFinished(place, reports, elsewhere(o, comments, said));
    const proven = provenBranch({ on, card, names }, { walkBy, takesFromGithub: false });
    if ('cannot' in proven) return proven;
    const isOnGithub = pullRequest !== null || branchesOnGithub(ctx).includes(names.branch);
    const finished = finishedFrom(card, { place, tip: now.tip, names, isOnGithub }, proven);
    logWalk(o, card.ticket, proven.walk.checked, whatIsLeftOf(finished));
    return { finished, said };
  });
}

export function walkOfFinished(place: RecordedPlace, reports: BranchReports, said: Elsewhere): Walk | Refusal {
  const walk = walkTheChain(place, reports, said);
  const isRebased = 'refused' in walk && !('tasksWithoutProof' in walk);
  return isRebased ? walkOfRebased(place, reports, said) : walk;
}

// For a card whose place cannot be told. Null when temper never wrote PROGRESS on it, as far as this machine knows.
export function whyPlaceIsLost(o: CycleOptions, card: Card, comments: readonly Comment[]): string | null {
  if (progressOnCard(comments, botId(o)) !== null) return "temper can't read its PROGRESS comment.";
  const hasPart = progressChangedAt(comments, botId(o)) !== null;
  const isDoneInStory = placeInStory(o, card)?.now.kind === 'done';
  return hasPart || isDoneInStory ? "temper can't find all of its PROGRESS comment." : null;
}

function whatIsLeftOf({ progress }: FinishedCard): string {
  const isUnclear = progress.events.at(-1)?.kind === 'place-unclear';
  const isDone = workAtEnd(progress.events) === null && !isUnclear;
  return isDone ? 'nothing is left for the team' : whereItGoesOn(progress);
}

function finishedFrom(
  card: Card,
  { place, tip, names, isOnGithub }: Done,
  { onTeam, worktree, walk, reports, installCommand }: ProvenBranch,
): FinishedCard {
  const events = eventsToGoOnFrom(walk, place.now);
  const finished: FinishedCard = {
    onTeam,
    names,
    worktree,
    progress: { plan: walk.progress.plan, events },
    isToFix: false,
    isInstalled: false,
    installCommand,
    tipAtHandOver: { commit: commitAtStop({ recorded: tip, noted: null }, walk, reports) },
    wasOnGithub: isOnGithub,
  };
  // A card in In Review was ready, whether its PROGRESS had time to say so or not.
  const wasReady = walk.unclear === null && card.column === COLUMN.inReview && !isWork(events.at(-1));
  if (wasReady) markReadyToMerge(finished);
  return finished;
}
