import type { Card, Comment } from '../board.ts';
import type { FoundPr } from '../githost/pull-requests.ts';
import { hasPrLine, numberInPrLine } from '../pr-line.ts';
import { prStore, type KindOfTicketPr, type PrRecord } from '../prs.ts';
import { isTicketBranch, ticketBranches } from '../safe-git.ts';
import { beginStoryAgain } from '../team/card-ticket.ts';
import { cardNames } from '../team/card-worktree.ts';
import { notAllOnGithub, stopped } from '../team/core/decisions/stops.ts';
import type { NeedsYou } from '../team/core/ticket/needs-you.ts';
import type { Recorded, RecordedPlace } from '../team/core/ticket/read-progress.ts';
import { whyPlaceIsLost } from '../team/finished-again.ts';
import { workAtEnd } from '../team/finished-cards.ts';
import { branchesOnGithub, hasCommitOnGithub, makeBranchFromGithub } from '../team/mirror-git.ts';
import { botId, placeOf } from '../team/restored-card.ts';
import { progressOnCard } from '../team/ticket-writer.ts';
import { COLUMN, isProjectBranch, LABEL } from '../workflow.ts';
import { cardSpeaker, isFollowed } from './card-speaker.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import { baseOf } from './project-branch.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

type OnCard = { o: CycleOptions; m: Memo; ctx: Ctx; card: Card };
type Found = Pick<PrRecord, 'number' | 'url' | 'branch'>;
type Finished = { branch: string; events: readonly Recorded[]; tip: string; progress: string[] };

const LOOKED_IN: readonly string[] = [COLUMN.ready, COLUMN.inProgress, COLUMN.inReview, COLUMN.blocked, COLUMN.backlog];
const LEFT_CLOSED_IN: readonly string[] = [COLUMN.ready, COLUMN.backlog];

// The records of the pull requests that the team finished, made again from the cards on a computer that has none.
// Upkeep then follows them as before, also one that has ended since.
export async function pullRequestsAgain(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void> {
  for (const { id } of ctx.cards) m.notLookedAt.delete(id);
  for (const card of cardsToLookAt(o, m, ctx)) {
    if (o.signal?.aborted) return;
    m.notLookedAt.add(card.id);
    await onCard(o, card.ticket, () =>
      unlessItFails(o, card, async () => {
        const isLeftClosed = await followAgain({ o, m, ctx, card });
        m.lookedForPullRequest.set(card.id, isLeftClosed ? null : card.column);
        m.notLookedAt.delete(card.id);
      }),
    );
  }
}

// By what is there already, as this is asked at every poll. A project's own pull request is looked for by `projectPrs`.
function cardsToLookAt(o: CycleOptions, m: Memo, ctx: Ctx): Card[] {
  const recorded = new Set(
    prStore(o.paths.prs)
      .all()
      .map(({ cardId }) => cardId),
  );
  const isLookedAt = ({ id, column }: Card) => {
    const lookedIn = m.lookedForPullRequest.get(id);
    return lookedIn === null || lookedIn === column;
  };
  const unknown = ctx.cards.filter(
    (card) =>
      card.type !== 'initiative' &&
      LOOKED_IN.includes(card.column) &&
      !recorded.has(card.id) &&
      !isLookedAt(card) &&
      m.build?.card.id !== card.id,
  );
  if (unknown.length === 0) return [];
  const branches = branchesOnGithub(ctx);
  // One that was looked at before had a branch then, which GitHub may have deleted since.
  return unknown.filter(
    (card) =>
      m.lookedForPullRequest.has(card.id) ||
      hasPrLine(card) ||
      branches.some((branch) => isTicketBranch(branch, card.ticket)),
  );
}

// Gives whether the user closed the pull request and took the card over.
async function followAgain(on: OnCard): Promise<boolean> {
  const { o, ctx, card } = on;
  const comments = await ctx.board.comments(card);
  const place = placeOf(o, card, comments);
  if (place !== null) return followFrom(on, place, comments);
  const whyLost = whyPlaceIsLost(o, card, comments);
  if (whyLost !== null) await followWithoutPlace(on, whyLost);
  return false;
}

async function followFrom(
  on: OnCard,
  { branch, events, now }: RecordedPlace,
  comments: readonly Comment[],
): Promise<boolean> {
  const { o, ctx, card } = on;
  const newest = ctx.host.findPr(branch);
  const isMerged = newest?.state === 'MERGED';
  const found = isMerged && hasBranchInClone(on) ? null : newest;
  const progress = progressOnCard(comments, botId(o)) ?? [];
  if (found !== null && isMerged) {
    await followMerged(on, { ...found, branch }, progress);
    return false;
  }
  if (now.kind !== 'done') return false;
  // The user put the card there after they closed it.
  if (found?.state === 'CLOSED' && LEFT_CLOSED_IN.includes(card.column)) return true;
  await followFinished(on, { branch, events, tip: now.tip, progress }, found);
  return false;
}

// With a branch in the clone, a merged pull request is that of an older build: temper deletes the branch once it is
// merged, and a card that is built again gets one of the same name.
function hasBranchInClone({ ctx, card }: OnCard): boolean {
  return ticketBranches(ctx.clone, card.ticket).length > 0;
}

async function followFinished(
  on: OnCard,
  { branch, events, tip, progress }: Finished,
  found: FoundPr | null,
): Promise<void> {
  const { o, card } = on;
  const base = await baseToGoOn(on, found?.number ?? null);
  beginStoryAgain(o, card, base, { prUrl: found?.url ?? null, progress });
  const phase = phaseOf(card, events, found?.isDraft ?? false);
  if (card.labels.includes(LABEL.readyToLand)) await takeBranchToLand(on, { branch, tip });
  // Landing opens it.
  if (found !== null) record(on, { ...found, branch, base }, phase);
}

// However far the team was, so that the card is not built once more.
async function followMerged(on: OnCard, found: Found, progress: string[]): Promise<void> {
  const base = await baseToGoOn(on, found.number);
  beginStoryAgain(on.o, on.card, base, { prUrl: found.url, progress });
  record(on, { ...found, base }, phaseOf(on.card, [], false));
}

// Only landing writes the pull request on the card, so a card in In Progress that has it was finished. For any other
// one the branch still says how far the team was.
async function followWithoutPlace(on: OnCard, whyLost: string): Promise<void> {
  const { o, ctx, card } = on;
  const { host } = ctx;
  const branch = branchesOnGithub(ctx).find((one) => isTicketBranch(one, card.ticket)) ?? cardNames(card).branch;
  const number = numberInPrLine(card, host.repo);
  const url = number === null ? null : `https://github.com/${host.repo}/pull/${number}`;
  if (number !== null && url !== null && !hasBranchInClone(on) && host.prState(number) === 'merged') {
    await followMerged(on, { number, url, branch }, []);
    return;
  }
  if (!isFollowed(card) || (card.column === COLUMN.inProgress && !hasPrLine(card))) return;
  beginStoryAgain(o, card, await baseToGoOn(on, number), { prUrl: url, progress: [] });
  await block(on, stopped(whyLost, branch));
}

async function block({ o, m, ctx, card }: OnCard, needs: NeedsYou): Promise<void> {
  await cardSpeaker(o, m, ctx).block(card, needs);
  card.column = COLUMN.blocked;
  ctx.dirty = true;
}

// Landing takes the branch from the clone. A branch that lacks some of the team's work must not land.
async function takeBranchToLand(on: OnCard, { branch, tip }: { branch: string; tip: string }): Promise<void> {
  const { ctx, card } = on;
  if (hasBranchInClone(on)) return;
  if (hasCommitOnGithub(ctx, tip, branch)) {
    makeBranchFromGithub(ctx, branch);
    return;
  }
  await block(on, notAllOnGithub(tip, branch));
  await ctx.board.unlabel(card.id, LABEL.readyToLand);
}

// As the pull request itself says it, since the card can be in another project by now.
const baseToGoOn = async ({ o, ctx, card }: OnCard, number: number | null): Promise<string> =>
  number === null ? baseOf(o, ctx, card) : ctx.host.prBase(number);

function record(
  { o, ctx, card }: OnCard,
  { number, url, branch, base }: Found & { base: string },
  phase: PrRecord['phase'],
): void {
  const { projectId, host } = ctx;
  const kind: KindOfTicketPr = isProjectBranch(base) ? { kind: 'project-ticket', base } : { kind: 'ticket' };
  prStore(o.paths.prs).track({
    cardId: card.id,
    projectId,
    repo: host.repo,
    number,
    url,
    branch,
    phase,
    ...kind,
  });
}

export function phaseOf(
  { column, labels }: Pick<Card, 'column' | 'labels'>,
  events: readonly Recorded[],
  isDraft: boolean,
): PrRecord['phase'] {
  if (column === COLUMN.inReview) return 'review';
  if (isDraft || labels.includes(LABEL.readyToLand) || workAtEnd(events) !== null) return 'building';
  return column === COLUMN.inProgress ? 'ci' : 'blocked';
}
