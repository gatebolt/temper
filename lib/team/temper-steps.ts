import type { Card } from '../board.ts';
import { withSection } from '../description.ts';
import type { Ctx, Memo, Options } from '../watch/types.ts';
import { LABEL } from '../workflow.ts';
import type { CardTicket } from './card-ticket.ts';
import type { CardWorktree } from './card-types.ts';
import { withDetails } from './core/decisions/stops.ts';
import { inertOnGithub, reviewRecord } from './core/ticket/review-record.ts';
import { runsTheGates } from './core/ticket/story-changes.ts';
import type { FinishedCard } from './finished-cards.ts';
import { placeOnCard } from './progress-on-card.ts';
import { redacted } from './session-result.ts';

type HandOver = {
  card: Card;
  ticket: CardTicket;
  prUrl: string | null;
  finished: FinishedCard & { tipAtHandOver: { commit: string } };
};

// `lastAtWork` is whoever could have changed the worktree since the last look, as in "the install".
export function worktreeProblem(worktree: CardWorktree, lastAtWork: string): string | null {
  const elsewhere = branchProblem(worktree, lastAtWork);
  if (elsewhere !== null) return elsewhere;
  const changed = worktree.changedFiles();
  if (changed.length === 0) return null;
  return withDetails(`After ${lastAtWork}, these files are changed but not committed`, changed);
}

export function branchProblem(worktree: CardWorktree, lastAtWork: string): string | null {
  if (worktree.isOnBranch()) return null;
  return `After ${lastAtWork}, the worktree is no longer on the branch ${worktree.branch}.`;
}

// The label comes last: from then on the card is landing's.
export async function handToLanding(o: Options, m: Memo, ctx: Ctx, { card, ticket, prUrl, finished }: HandOver) {
  const { names, tipAtHandOver } = finished;
  const { events } = finished.progress;
  const stage = runsTheGates();
  const place = placeOnCard(
    { o, card, branch: names.branch },
    { events, now: { kind: 'done', tip: tipAtHandOver.commit }, next: stage.next },
  );
  await ticket.write({ ...stage, prUrl, ...place });
  const record = inertOnGithub(redacted(reviewRecord(events), o));
  await ctx.board.rewriteDescription(card, (description) => withSection(description, 'Review record', record));
  // Before the label is made, as Kaneo may make it without an answer.
  m.finishedCards.set(card.id, finished);
  await ctx.board.label(card.id, LABEL.readyToLand);
  o.post(`${card.ticket} watch: the team is done — ready to land`);
}

// Kaneo made the label and its answer was lost: the card is landing's already, wherever landing put it.
export const isHandedOver = ({ labels }: Card): boolean => labels.includes(LABEL.readyToLand);

export const sayHandedOver = (ticket: CardTicket): Promise<boolean> => ticket.tryToWrite(runsTheGates());
