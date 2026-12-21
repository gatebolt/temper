// A card's branch and worktree, named as contract 1 names them: <kind>/<TICKET>-<slug> in
// .claude/worktrees/<TICKET>-<slug>. Before the branch exists its slug comes from the card's title.
import path from 'node:path';
import type { Card } from '../board.ts';
import { cardType } from '../conventional.ts';
import { ticketBranches } from '../safe-git.ts';
import { slugOf } from '../watch/landing.ts';

export type CardBranch = { branch: string; slug: string; exists: boolean };

// Of several branches for the ticket, the one of the card's own kind, else the first by name.
export function cardBranch(clone: string, card: Pick<Card, 'ticket' | 'title' | 'type'>): CardBranch {
  const kind = cardType(card);
  const found = ticketBranches(clone, card.ticket).sort();
  const branch = found.find((b) => b.startsWith(`${kind}/`)) ?? found[0];
  if (branch) {
    const slug = branch.slice(branch.indexOf('/') + 1 + card.ticket.length + 1);
    return { branch, slug, exists: true };
  }
  const slug = slugOf(card.title);
  return { branch: `${kind}/${card.ticket}-${slug}`, slug, exists: false };
}

export const worktreeOf = (clone: string, ticket: string, slug: string) =>
  path.join(clone, '.claude', 'worktrees', `${ticket}-${slug}`);
