import type { Card } from '../board.ts';
import { withSection } from '../description.ts';
import type { Ctx, Options } from '../watch/types.ts';
import { LABEL } from '../workflow.ts';
import type { CardTicket } from './card-ticket.ts';
import type { CardWorktree } from './card-worktree.ts';
import type { AcceptedRound } from './core/decisions/next-step.ts';
import { withDetails } from './core/decisions/stops.ts';
import { reviewRecord } from './core/ticket/review-record.ts';
import { redacted } from './session-result.ts';

type FinishedCard = {
  card: Card;
  worktree: CardWorktree;
  ticket: CardTicket;
  prUrl: string | null;
  rounds: readonly AcceptedRound[];
};

const HANDED_OVER = { now: 'the team is done, and temper runs the gates', next: 'you merge the pull request' };

// `lastAtWork` is whoever could have changed the worktree since the last look, as in "the install".
export function worktreeProblem(worktree: CardWorktree, lastAtWork: string): string | null {
  if (!worktree.isOnBranch()) return `After ${lastAtWork}, the worktree is no longer on the branch ${worktree.branch}.`;
  const changed = worktree.changedFiles();
  if (changed.length === 0) return null;
  return withDetails(`After ${lastAtWork}, these files are changed but not committed`, changed);
}

export function mergeProblem(worktree: CardWorktree, base: string): string | null {
  const { conflicts } = worktree.mergeBase();
  return conflicts.length === 0 ? null : withDetails(`Merging the newest ${base} into the branch conflicts`, conflicts);
}

// The label comes last: from then on the card is landing's.
export async function handToLanding(o: Options, ctx: Ctx, { card, worktree, ticket, prUrl, rounds }: FinishedCard) {
  worktree.clearScratch();
  await ticket.write({ ...HANDED_OVER, prUrl });
  const record = redacted(reviewRecord(rounds), o);
  await ctx.board.rewriteDescription(card, (description) => withSection(description, 'Review record', record));
  await ctx.board.label(card.id, LABEL.readyToLand);
  o.post(`${card.ticket} watch: the team is done — ready to land`);
}

// Kaneo made the label and its answer was lost: the card is landing's already, wherever landing put it.
export const isHandedOver = ({ labels }: Card): boolean => labels.includes(LABEL.readyToLand);

export const sayHandedOver = (ticket: CardTicket): Promise<boolean> => ticket.tryToWrite(HANDED_OVER);
