import type { Card } from '../board.ts';
import { hasPrLine } from '../land.ts';
import { prStore, type PrRecord } from '../prs.ts';
import { isTicketBranch, ticketBranches } from '../safe-git.ts';
import { beginStoryAgain } from '../team/card-ticket.ts';
import type { Recorded } from '../team/core/ticket/read-progress.ts';
import { workAtEnd } from '../team/finished-cards.ts';
import { branchesOnGithub, hasCommitOnGithub, makeBranchFromGithub } from '../team/mirror-git.ts';
import { botId, placeOf } from '../team/restored-card.ts';
import { progressOnCard } from '../team/ticket-writer.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import { onCard, unlessGithubFails } from './forbidden.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

const LOOKED_IN: readonly string[] = [COLUMN.ready, COLUMN.inProgress, COLUMN.inReview, COLUMN.blocked, COLUMN.backlog];
const LEFT_CLOSED_IN: readonly string[] = [COLUMN.ready, COLUMN.backlog];

// The records of the pull requests that the team finished, made again from the cards on a computer that has none.
// Upkeep then follows them as before, also one that has ended since.
export async function pullRequestsAgain(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void> {
  for (const card of cardsToLookAt(o, m, ctx)) {
    if (o.signal?.aborted) return;
    await onCard(o, card.ticket, () =>
      unlessGithubFails(o, card, async () => {
        await followFinished(o, ctx, card);
        // Last, so that the next poll looks again when Kaneo or GitHub fails.
        m.lookedForPullRequest.add(card.id);
      }),
    );
  }
}

// By what is there already, as this is asked at every poll.
function cardsToLookAt(o: CycleOptions, m: Memo, ctx: Ctx): Card[] {
  const recorded = new Set(
    prStore(o.paths.prs)
      .all()
      .map(({ cardId }) => cardId),
  );
  const unknown = ctx.cards.filter(
    ({ id, column }) =>
      LOOKED_IN.includes(column) && !recorded.has(id) && !m.lookedForPullRequest.has(id) && m.build?.card.id !== id,
  );
  if (unknown.length === 0) return [];
  const branches = branchesOnGithub(ctx);
  return unknown.filter((card) => hasPrLine(card) || branches.some((branch) => isTicketBranch(branch, card.ticket)));
}

async function followFinished(o: CycleOptions, ctx: Ctx, card: Card): Promise<void> {
  const comments = await ctx.board.comments(card);
  const place = placeOf(o, card, comments);
  if (place === null || place.now.kind !== 'done') return;
  const { branch, events, now } = place;
  const found = ctx.host.findPr(branch);
  // The user put the card there after they closed it.
  if (found?.state === 'CLOSED' && LEFT_CLOSED_IN.includes(card.column)) return;
  const progress = progressOnCard(comments, botId(o)) ?? [];
  beginStoryAgain(o, card, { prUrl: found?.url ?? null, progress });
  if (card.labels.includes(LABEL.readyToLand)) takeBranchToLand(ctx, card, { branch, tip: now.tip });
  // Landing opens it.
  if (found === null) return;
  const { number, url, isDraft } = found;
  prStore(o.paths.prs).track({
    cardId: card.id,
    projectId: ctx.projectId,
    repo: ctx.host.repo,
    number,
    url,
    branch,
    kind: 'ticket',
    phase: phaseOf(card, events, isDraft),
  });
}

// Landing takes the branch from the clone. It has to refuse a branch that lacks some of the team's work.
function takeBranchToLand(ctx: Ctx, { ticket }: Card, { branch, tip }: { branch: string; tip: string }): void {
  if (ticketBranches(ctx.clone, ticket).length > 0) return;
  if (hasCommitOnGithub(ctx, tip, branch)) makeBranchFromGithub(ctx, branch);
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
