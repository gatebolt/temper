import { COMMENT_MAX, MARKER, type Card } from '../board.ts';
import { unfinishedBeside } from '../build-queue.ts';
import { leaveWithUser } from '../watch/block.ts';
import { redactedCardLink } from '../watch/card-link.ts';
import { baseOf } from '../watch/project-branch.ts';
import { listAgain } from '../watch/sub-tickets.ts';
import { listInWords } from '../watch/text.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import { blocked, worktreeOf, type Advance, type Build } from './build.ts';
import { isWhereTemperPutIt, movedTo, readColumn } from './closing.ts';
import { lastRound } from './core/decisions/history.ts';
import { testsFailed } from './core/decisions/test-stops.ts';
import { awaitsUnderstanding } from './core/project/comment-ticket.ts';
import { changedTests } from './core/project/e2e-tests.ts';
import { nextRunNumber, partsWritten, runComments, runOf, type Run } from './core/project/run-table.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import type { CardStory } from './core/ticket/story.ts';
import { settleFailures, type RunOnCard } from './e2e-cards.ts';
import { testsOnCards } from './e2e-tests.ts';
import { placeOnCard } from './progress-on-card.ts';
import { redactedAll } from './session-result.ts';

type MoveOfRun = { kind: 'move'; to: string; why: string; next: string };
export type RunEnd = MoveOfRun | { kind: 'ask'; needs: NeedsYou };

const BOT_COMMENT_ROOM = COMMENT_MAX - `${MARKER} `.length;

// Each step can be done again, so a failure in between loses nothing. Null once the card is where the run sends it.
export async function endE2eRun(build: Build, ctx: Ctx): Promise<Advance | null> {
  const { o, card, ticket, progress } = build;
  const column = await readColumn(build, ctx.board);
  // Deleted: the next poll ends the build.
  if (column === null) return { phase: build.phase };
  if (!isWhereTemperPutIt(build, column)) return leftToUser(column);
  build.run ??= await runToWrite(build, ctx);
  await writeRun(build, ctx, build.run);
  // Kept, as a ticket that the run did not test can be Done at the next try. A ticket can also come until the card is in
  // Done, so that end alone is worked out again.
  if (build.runEnd === null || isMoveToDone(build.runEnd)) {
    build.runEnd = await endOfRun(o, ctx, card, { run: build.run, tests: build.tests });
  }
  const end = build.runEnd;
  if (end.kind === 'ask') return blocked(end.needs);
  // Making cards takes time, and the user can have moved this one meanwhile.
  const columnNow = await readColumn(build, ctx.board);
  if (columnNow === null) return { phase: build.phase };
  if (!isWhereTemperPutIt(build, columnNow)) return leftToUser(columnNow);
  const said = sayRunEnded(build.run, end);
  await ticket.write({ ...said, ...placeOnCard(build, { progress, now: { kind: 'temper' }, next: said.next }) });
  // Kaneo may move the card without an answer, and that is no move of the user.
  build.column = end.to;
  await moveAfterRun(o, ctx, card, end);
  return null;
}

const leftToUser = (column: string): Advance => ({
  phase: { kind: 'closing' },
  changes: { ending: movedTo(column) },
});

const isMoveToDone = (end: RunEnd): boolean => end.kind === 'move' && end.to === COLUMN.done;

// Its number and its time stay the same, however often temper tries to write it.
async function runToWrite(build: Build, ctx: Ctx): Promise<Run> {
  const { o, card, progress, tests } = build;
  const tested = lastRound(progress.events, 'qa', 'card');
  if (tested === null) throw new Error('the run is over, and QA gave no report');
  const n = nextRunNumber(await ctx.board.comments(card), o.keys.botUser()!.id);
  const facts = { n, commit: worktreeOf(build).baseInBranch(), at: o.now() };
  return redactedAll(runOf(tested.round.handoff, tests, facts), o);
}

// Kaneo can have made a comment without an answer, so each part is looked for before it is written.
async function writeRun({ o, card, tests }: Build, ctx: Ctx, run: Run): Promise<void> {
  const written = partsWritten(await ctx.board.comments(card), o.keys.botUser()!.id, run.n);
  if (written.length === textsOfRun(run).length) return;
  const changed = changedTests(tests, await testsOnCards(o, ctx, card));
  for (const [index, text] of textsOfRun(run, changed).entries()) {
    if (!written.includes(index + 1)) await ctx.board.comment(card.id, text);
  }
}

// The only place that works out the room, as a run keeps its parts only with the same room.
export function textsOfRun(run: Run, changed: readonly string[] = []): string[] {
  return runComments(run, BOT_COMMENT_ROOM, changed);
}

// Of a run that is on the card already.
export async function endOfRun(o: CycleOptions, ctx: Ctx, card: Card, on: RunOnCard): Promise<RunEnd> {
  const { run } = on;
  if (run.result === 'failed') return afterFailedRun(o, ctx, card, on);
  await listAgain(ctx);
  const unfinished = unfinishedBeside(card, ctx.cards);
  // The Tech lead can find that a comment asks for nothing. When it asks for a change, `testLateTickets` brings the card
  // back.
  if (unfinished.every(awaitsUnderstanding)) {
    return { kind: 'move', to: COLUMN.done, why: `Run ${run.n} passed`, next: 'nothing: this card is done' };
  }
  const links = unfinished.map((other) => redactedCardLink(o, ctx, other));
  return waitFor(links, ({ cards, are, them }) => `${cards} ${are} not Done yet, so the tests run again after ${them}`);
}

async function afterFailedRun(o: CycleOptions, ctx: Ctx, card: Card, on: RunOnCard): Promise<RunEnd> {
  const { made, asked } = await settleFailures(o, ctx, card, on);
  if (asked !== null) return { kind: 'ask', needs: testsFailed(on.run, asked, await baseOf(o, ctx, card)) };
  return waitFor(
    made,
    ({ cards, are, them }) => `Run ${on.run.n} failed: ${cards} ${are} to fix it. All tests run again after ${them}`,
  );
}

function waitFor(links: readonly string[], whyIn: (words: Record<'cards' | 'are' | 'them', string>) => string): RunEnd {
  const cards = listInWords(links);
  const [are, them] = links.length === 1 ? ['is', 'it'] : ['are', 'them'];
  const next = `the tests run again once ${cards} ${are} Done`;
  return { kind: 'move', to: COLUMN.ready, why: whyIn({ cards, are, them }), next };
}

export function sayRunEnded(
  { n, result }: Pick<Run, 'n' | 'result'>,
  { next }: MoveOfRun,
): Pick<CardStory, 'now'> & { next: string } {
  return { now: `the e2e tests ${result}: run ${n}`, next };
}

export async function moveAfterRun(o: CycleOptions, ctx: Ctx, card: Card, { to, why }: MoveOfRun): Promise<void> {
  await leaveWithUser(o, ctx, card);
  await ctx.board.moveCard(card.id, to, why);
  ctx.dirty = true;
}
