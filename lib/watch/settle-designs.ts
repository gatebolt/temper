import type { Card } from '../board.ts';
import { awaitsDesign } from '../build-queue.ts';
import { continueStory } from '../team/card-ticket.ts';
import { clearRun } from '../team/one-role-runs.ts';
import { hasDesign, markDesigned, projectIsDesigned } from '../team/project-design.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import { projectBranchOf } from './project-branch.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// temper can end between the push of a project's design and its label. The design on the project branch is the proof, so
// nobody designs it again. When the label fails, the next poll tries again.
export async function settleDesigns(o: CycleOptions, m: Memo, ctx: Ctx, notToClaim: Set<string>): Promise<void> {
  const mayHaveDesign = (card: Card) => awaitsDesign(card, ctx.cards) && !m.stoppedCards.has(card.id);
  for (const card of ctx.cards.filter(mayHaveDesign)) {
    await onCard(o, card.ticket, () =>
      unlessItFails(o, card, async () => {
        const branch = projectBranchOf(o, ctx, card);
        if (branch === null || !hasDesign(ctx, branch)) return;
        notToClaim.add(card.id);
        await continueStory(o, ctx.board, card, projectIsDesigned(branch));
        await markDesigned(o, ctx, card);
        clearRun(o, ctx, card);
      }),
    );
  }
}
