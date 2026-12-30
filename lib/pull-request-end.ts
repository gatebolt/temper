import type { Board, Card } from './board.ts';
import { cleanUp, leftBranchOf, type LeftBranches } from './branch-clean-up.ts';
import type { GitHost } from './githost/github.ts';
import type { PrRecord, PrStore } from './prs.ts';
import { pullRequestEnded } from './team/core/ticket/pull-request-story.ts';
import type { CardSpeaker } from './watch/card-speaker.ts';
import { COLUMN, LABEL } from './workflow.ts';

type Ended = Pick<CardSpeaker, 'tell'> & {
  rec: PrRecord; board: Board; host: GitHost; clone: string; prs: PrStore; left: Pick<LeftBranches, 'add'>;
  whoWaits: (card: Card) => string; say: (what: string) => void;
};
type HowItEnded = 'merged' | 'closed';

// The card goes to where its pull request has brought it, and temper follows the pull request no more.
export async function endPullRequest(on: Ended, card: Card, how: HowItEnded): Promise<'done' | 'backlog'> {
  const { board, tell } = on;
  await tell(card, pullRequestEnded(how));
  // Before the move, or landing would give the move as the reason why temper stopped.
  if (card.labels.includes(LABEL.readyToLand)) await board.unlabel(card.id, LABEL.readyToLand);
  // The build can take long to stop, and the user may have moved the card.
  const column = await board.columnOf(card.id);
  const to = how === 'merged' || column === COLUMN.done ? COLUMN.done : COLUMN.backlog;
  if (column !== null && column !== to) await board.moveCard(card.id, to, noteOfEnd(on, card, how));
  forgetPullRequest(on, how);
  return to === COLUMN.done ? 'done' : 'backlog';
}

function noteOfEnd({ rec, whoWaits }: Ended, card: Card, how: HowItEnded): string {
  if (how === 'merged') return `Merged: ${rec.url}`;
  const waiting = rec.kind === 'project-ticket' ? whoWaits(card) : '';
  return [`PR closed without merging: ${rec.url}`, waiting].filter(Boolean).join('\n\n');
}

export function forgetPullRequest({ rec, host, clone, prs, left, say }: Ended, how: HowItEnded): void {
  if (cleanUp({ clone, host, say }, rec) === 'github-failed') left.add(leftBranchOf(clone, rec));
  prs.drop(rec.cardId);
  say(`${how} — ${rec.url}`);
}
