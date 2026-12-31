import type { Card } from '../board.ts';
import { continueStory } from '../team/card-ticket.ts';
import { runsIn, type Run } from '../team/core/project/run-table.ts';
import { doneSoFar } from '../team/core/project/tree-questions.ts';
import { temperStopped } from '../team/core/ticket/story-changes.ts';
import { endOfRun, moveAfterRun, sayRunPassed } from '../team/e2e-run.ts';
import { lastMoveAt } from '../team/moved-on.ts';
import { clearRun } from '../team/one-role-runs.ts';
import { botId } from '../team/restored-card.ts';
import { COLUMN } from '../workflow.ts';
import { block } from './block.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// temper can end between the comment of a QA card's run and the move of the card. The comment is the proof, so QA does
// not test again.
export async function settleRuns(o: CycleOptions, m: Memo, ctx: Ctx, notToClaim: Set<string>): Promise<void> {
  const mayHaveRun = ({ id, type, column }: Card) =>
    type === 'qa' && column === COLUMN.inProgress && !m.stoppedCards.has(id);
  for (const card of ctx.cards.filter(mayHaveRun)) {
    notToClaim.add(card.id);
    await onCard(o, card.ticket, () =>
      unlessItFails(o, card, async () => {
        const run = await runToSettle(o, ctx, card);
        if (run === null) notToClaim.delete(card.id);
        else await settleRun(o, ctx, card, run);
      }),
    );
  }
}

// Every run ends with a move of the card, so one from before its last move is over.
async function runToSettle(o: CycleOptions, { board }: Ctx, card: Card): Promise<Run | null> {
  const newest = runsIn(await board.comments(card), botId(o)).at(-1);
  if (newest === undefined) return null;
  return newest.writtenAt > (await lastMoveAt(board, card.id)) ? newest : null;
}

async function settleRun(o: CycleOptions, ctx: Ctx, card: Card, run: Run): Promise<void> {
  const end = await endOfRun(o, ctx, card, run);
  // The user may have moved it since the board was read.
  if ((await ctx.board.columnOf(card.id)) !== card.column) return;
  if (end.kind === 'ask') {
    await continueStory(o, ctx.board, card, temperStopped('and the card waits for you'));
    return block(o, ctx, card, { ...end.needs, built: doneSoFar(card, ctx.cards) });
  }
  await continueStory(o, ctx.board, card, sayRunPassed(run, end));
  await moveAfterRun(o, ctx, card, end);
  clearRun(o, ctx, card);
}
