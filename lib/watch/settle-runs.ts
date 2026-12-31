import type { Card } from '../board.ts';
import { unfinishedBeside } from '../build-queue.ts';
import { continueStory } from '../team/card-ticket.ts';
import { runsIn, type Run } from '../team/core/project/run-table.ts';
import { doneSoFar } from '../team/core/project/tree-questions.ts';
import { temperStopped } from '../team/core/ticket/story-changes.ts';
import type { NeedsYou } from '../team/core/ticket/needs-you.ts';
import { endOfRun, moveAfterRun, sayRunEnded } from '../team/e2e-run.ts';
import { testsOnCards } from '../team/e2e-tests.ts';
import { lastMoveAt } from '../team/moved-on.ts';
import { clearRun } from '../team/one-role-runs.ts';
import { botId } from '../team/restored-card.ts';
import { COLUMN } from '../workflow.ts';
import { block } from './block.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import { failedAgain, isLasting } from './lasting-failure.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// The same for every failure, so that all of them count together.
const NOT_SETTLED = 'the run is not settled';

// temper can end between the comment of a QA card's run and the move of the card. The comment is the proof, so QA does
// not test again.
export async function settleRuns(o: CycleOptions, m: Memo, ctx: Ctx, notToClaim: Set<string>): Promise<void> {
  for (const card of ctx.cards.filter(({ type }) => type === 'qa')) {
    if (card.column !== COLUMN.inProgress || m.stoppedCards.has(card.id)) m.unsettledRuns.delete(card.id);
    else if (!isGivenUp(o, m, card)) await settleOrHoldUp(o, m, ctx, card, notToClaim);
  }
}

// The cards beside it have their turn then, so the run no longer counts, and the card goes the way of any that was cut off.
function isGivenUp(o: CycleOptions, { unsettledRuns }: Memo, { id }: Card): boolean {
  const failure = unsettledRuns.get(id);
  return failure !== undefined && isLasting(failure, o.now());
}

// A ticket that is built before the run is settled would seem to be tested by it.
async function settleOrHoldUp(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, notToClaim: Set<string>): Promise<void> {
  if (await isSettled(o, ctx, card, notToClaim)) {
    m.unsettledRuns.delete(card.id);
    return;
  }
  m.unsettledRuns.set(card.id, failedAgain(m.unsettledRuns.get(card.id), NOT_SETTLED, o.now()));
  for (const { id } of unfinishedBeside(card, ctx.cards)) notToClaim.add(id);
}

// False when something failed on the card.
async function isSettled(o: CycleOptions, ctx: Ctx, card: Card, notToClaim: Set<string>): Promise<boolean> {
  let isOver = false;
  notToClaim.add(card.id);
  await onCard(o, card.ticket, () =>
    unlessItFails(o, card, async () => {
      const run = await runToSettle(o, ctx, card);
      if (run === null) notToClaim.delete(card.id);
      else await settleRun(o, ctx, card, run);
      isOver = true;
    }),
  );
  return isOver;
}

// Every run ends with a move of the card, so one from before its last move is over.
async function runToSettle(o: CycleOptions, { board }: Ctx, card: Card): Promise<Run | null> {
  const newest = runsIn(await board.comments(card), botId(o)).at(-1);
  if (newest === undefined) return null;
  return newest.writtenAt > (await lastMoveAt(board, card.id)) ? newest : null;
}

async function settleRun(o: CycleOptions, ctx: Ctx, card: Card, run: Run): Promise<void> {
  const tests = await testsOnCards(o, ctx, card);
  const end = await endOfRun(o, ctx, card, { run, tests: 'refused' in tests ? [] : tests });
  // The user may have moved it since the board was read.
  if ((await ctx.board.columnOf(card.id)) !== card.column) return;
  if (end.kind === 'ask') {
    await continueStory(o, ctx.board, card, temperStopped('and the card waits for you'));
    return askAbout(o, ctx, card, { ...end.needs, built: doneSoFar(card, ctx.cards) });
  }
  await continueStory(o, ctx.board, card, sayRunEnded(run, end));
  // A branch that is left there after the move would look like a run that stopped.
  clearRun(o, ctx, card);
  await moveAfterRun(o, ctx, card, end);
}

async function askAbout(o: CycleOptions, ctx: Ctx, card: Card, needs: NeedsYou): Promise<void> {
  try {
    await block(o, ctx, card, needs);
  } catch (err) {
    // Kaneo may have moved the card without an answer, and nothing would ask the question then.
    if ((await ctx.board.columnOf(card.id)) !== COLUMN.blocked) throw err;
    await block(o, ctx, card, needs);
  }
}
