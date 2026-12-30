import type { Card } from '../board.ts';
import { awaitsDesign } from '../build-queue.ts';
import { continueStory } from '../team/card-ticket.ts';
import { stopped, withDetails } from '../team/core/decisions/stops.ts';
import { DESIGN_DONE } from '../team/core/ticket/built-so-far.ts';
import type { NeedsYou } from '../team/core/ticket/needs-you.ts';
import { temperStopped } from '../team/core/ticket/story-changes.ts';
import { clearRun } from '../team/one-role-runs.ts';
import { hasDesign, markDesigned, projectIsDesigned } from '../team/project-design.ts';
import { CANNOT_GO_ON } from '../team/proven-branch.ts';
import { reasonOf } from '../team/session-result.ts';
import { refusedForGood } from '../team/ticket-writer.ts';
import { block } from './block.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import { projectBranchOf } from './project-branch.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// temper can end between the push of a project's design and its label. The design on the project branch is the proof, so
// nobody designs it again. When the label fails, the next poll tries again, unless Kaneo refuses it for good: then the
// user is asked.
export async function settleDesigns(o: CycleOptions, m: Memo, ctx: Ctx, notToClaim: Set<string>): Promise<void> {
  const mayHaveDesign = (card: Card) => awaitsDesign(card, ctx.cards) && !m.stoppedCards.has(card.id);
  for (const card of ctx.cards.filter(mayHaveDesign)) {
    await onCard(o, card.ticket, () =>
      unlessItFails(o, card, async () => {
        const branch = projectBranchOf(o, ctx, card);
        if (branch === null || !hasDesign(ctx, branch)) return;
        notToClaim.add(card.id);
        await settleDesign(o, ctx, card, branch);
      }),
    );
  }
}

async function settleDesign(o: CycleOptions, ctx: Ctx, card: Card, projectBranch: string): Promise<void> {
  try {
    await continueStory(o, ctx.board, card, projectIsDesigned(projectBranch));
    await markDesigned(o, ctx, card);
  } catch (err) {
    if (!refusedForGood(err)) throw err;
    return blockUnlessMoved(o, ctx, card, stopped(withDetails(CANNOT_GO_ON, [reasonOf(err, o)]), projectBranch));
  }
  clearRun(o, ctx, card);
}

// The user may have moved it since the board was read.
async function blockUnlessMoved(o: CycleOptions, ctx: Ctx, card: Card, needs: NeedsYou): Promise<void> {
  if ((await ctx.board.columnOf(card.id)) !== card.column) return;
  await continueStory(o, ctx.board, card, temperStopped('and the card waits for you'));
  await block(o, ctx, card, { ...needs, built: DESIGN_DONE });
}
