import { MARKER, type Card, type Comment } from '../board.ts';
import { answersIn } from '../watch/answers.ts';
import { redactedCardLink } from '../watch/card-link.ts';
import { listAgain } from '../watch/sub-tickets.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import type { Asked } from './core/decisions/test-stops.ts';
import { screenshotsOfStep, ticketFor } from './core/project/bug-card.ts';
import type { Journey } from './core/project/journeys.ts';
import { bugCardIn } from './core/project/made-cards.ts';
import {
  failuresIn,
  isSameTest,
  runsIn,
  withTickets,
  type PlacedRun,
  type Run,
  type TestResult,
} from './core/project/run-table.ts';
import { MOST_TRIES, triesOf, type Tries } from './core/project/tries.ts';
import { makeCardOnce } from './made-cards.ts';
import { printedFiles } from './printed-files.ts';
import { redacted } from './session-result.ts';

// `tests`: as the run had them, as far as they are known.
export type RunOnCard = { run: Run; tests: readonly Journey[] };
// Finished links. `asked`: null when every failed test has its card.
export type Settled = { made: readonly string[]; asked: Asked | null };
type Failure = { test: TestResult; tries: Tries };
type OnQaCard = { o: CycleOptions; ctx: Ctx; qaCard: Card; on: RunOnCard; comments: readonly Comment[] };

// Every step finds what it did before, so all of it can be done again. The count goes by the runs before this one, so it
// comes to the same then.
export async function settleFailures(o: CycleOptions, ctx: Ctx, card: Card, on: RunOnCard): Promise<Settled> {
  const { run } = on;
  ctx.dirty = true;
  await listAgain(ctx);
  const qaCard = ctx.cards.find(({ id }) => id === card.id) ?? card;
  const comments = await ctx.board.comments(card);
  const runs = runsIn(comments, o.keys.botUser()!.id);
  const placed = runs.find(({ n }) => n === run.n);
  if (placed === undefined) throw new Error(`run ${run.n} is not on ${card.ticket} as a whole`);
  const before = runs.filter(({ n }) => n < run.n);
  const failures = failuresIn(run).map((test) => ({ test, tries: triesOf(test, before) }));
  const isToAsk = ({ tries }: Failure): boolean => tries.tickets.length >= MOST_TRIES;
  const links = new Map<string, string>();
  for (const failure of failures.filter((one) => !isToAsk(one))) {
    const made = await makeTicket({ o, ctx, qaCard, on, comments }, failure);
    links.set(failure.test.id, redactedCardLink(o, ctx, made));
  }
  await nameTickets(ctx, placed, comments, links);
  const made = [...links.values()];
  return { made, asked: askedAbout(failures.filter(isToAsk), made, linksOnBoard(o, ctx)) };
}

async function makeTicket({ o, ctx, qaCard, on, comments }: OnQaCard, { test, tries }: Failure): Promise<Card> {
  const { run, tests } = on;
  const { ticket, parentId } = qaCard;
  const { type, labels, title, description } = ticketFor({
    foundOn: redactedCardLink(o, ctx, qaCard),
    ticketOfQaCard: ticket,
    run,
    test,
    journey: tests.find((journey) => isSameTest(journey, test)) ?? null,
    tries,
    linkTo: linksOnBoard(o, ctx),
    said: saidSince(o, comments, tries.askedAt),
    printed: printedFiles(o, ctx, qaCard, screenshotsOfStep({ run, test })),
  });
  const isIt = (card: Card): boolean => {
    const from = bugCardIn(card.description);
    return from?.qaCard === ticket && from.run === run.n && from.test === test.id;
  };
  const parent = parentId === null ? null : { id: parentId };
  const wanted = { isIt, type, labels, title, description, parent, blocks: qaCard };
  // The run ends the QA card's turn itself, so one that is Done was put there by the user.
  return makeCardOnce(ctx.board, { ...wanted, reopensDone: null });
}

function linksOnBoard(o: CycleOptions, ctx: Ctx): (ticket: string) => string {
  return (ticket) => {
    const card = ctx.cards.find((one) => one.ticket === ticket);
    return card === undefined ? `${ticket} (no longer on the board)` : redactedCardLink(o, ctx, card);
  };
}

function saidSince(o: CycleOptions, comments: readonly Comment[], askedAt: number | null): string[] {
  if (askedAt === null) return [];
  const newer = comments.filter(({ createdAt }) => Date.parse(createdAt ?? '') > askedAt);
  return answersIn(newer, o.keys.botUser()!.id, new Map()).map(({ text }) => redacted(text, o));
}

// `links`: by the id of the test.
async function nameTickets(
  { board }: Ctx,
  { commentIds }: PlacedRun,
  comments: readonly Comment[],
  links: ReadonlyMap<string, string>,
): Promise<void> {
  for (const { id, content } of comments.filter((comment) => commentIds.includes(comment.id))) {
    const text = content.slice(`${MARKER} `.length);
    const named = withTickets(text, links);
    if (named !== text) await board.editComment(id, named);
  }
}

function askedAbout(
  failures: readonly Failure[],
  others: readonly string[],
  linkTo: (ticket: string) => string,
): Asked | null {
  if (failures.length === 0) return null;
  const tickets = new Set(failures.flatMap(({ tries }) => tries.tickets));
  return { tests: failures.map(({ test }) => test), fixes: [...tickets].map(linkTo), others };
}
