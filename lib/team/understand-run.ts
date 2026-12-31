import { realpathSync } from 'node:fs';
import type { Card } from '../board.ts';
import { answersIn } from '../watch/answers.ts';
import { leaveWithUser } from '../watch/block.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import type { Advance, Build } from './build.ts';
import { lineNotThere } from './cited-lines.ts';
import { isWhereTemperPutIt, movedTo, readColumn } from './closing.ts';
import { clearRun } from './clear-run.ts';
import { hasCriteriaSection } from './core/criteria.ts';
import { isCommentRun } from './core/decisions/built-as.ts';
import { lastRound } from './core/decisions/history.ts';
import { fileOfLocation, lineOfLocation } from './core/line-format.ts';
import { commentsIn, firstTitleOf, withUnderstanding, type Understanding } from './core/project/comment-ticket.ts';
import { isQuoteOf } from './core/project/user-quotes.ts';
import { sourcesOf, understandingIn } from './core/roles/comment-understanding.ts';
import type { DoneHandoff, Refusal } from './core/types.ts';
import { placeOnCard } from './progress-on-card.ts';
import { redacted, redactedAll } from './session-result.ts';

type Change = Extract<Understanding, { asksFor: 'change' }>;
type MoveOfTicket = { to: string; why: string; next: string };

const AS_MADE = 'type:improvement';
// In this order, so that the card is never without a type.
const LABELS_FOR: Record<Change['kind'], readonly string[]> = {
  improvement: [],
  bug: ['type:bug'],
  docs: [LABEL.docsOnly, 'type:chore'],
};
const BUILD_IT: MoveOfTicket = {
  to: COLUMN.ready,
  why: 'The Tech lead has understood the comment, so the team builds it',
  next: 'the team builds it',
};
export const USER_SAYS_WHAT_TO_BUILD = 'The card says what to build now';
const NOTHING_TO_BUILD: MoveOfTicket = {
  to: COLUMN.done,
  why: 'Nothing has to change for this comment. The end of this card says why',
  next: 'nothing: this card is done',
};

// What a quote can come from. An answer from before this run counts too.
export async function readWhatUserSaid(build: Build, ctx: Ctx): Promise<void> {
  const { o, card, progress } = build;
  if (isCommentRun(progress.events)) build.onTeam = { ...build.onTeam, said: await saidByUser(o, ctx, card) };
}

async function saidByUser(o: CycleOptions, { board, cards }: Ctx, card: Card): Promise<string[]> {
  const { description } = cards.find(({ id }) => id === card.id) ?? card;
  const answers = answersIn(await board.comments(card), o.keys.botUser()!.id, new Map());
  return [...commentsIn(description), ...answers.map(({ text }) => text)].map((text) => redacted(text, o));
}

// Both must be redacted, as a secret stands on the card as `***`.
export function sourceProblem(handoff: DoneHandoff, said: readonly string[], worktree: string): Refusal | null {
  for (const { key, source } of sourcesOf(handoff)) {
    const problem = source.startsWith('"') ? quoteProblem(said, source) : lineProblem(source, worktree);
    if (problem !== null) return { refused: `${key}: ${problem}` };
  }
  return null;
}

function quoteProblem(said: readonly string[], source: string): string | null {
  if (isQuoteOf(said, source)) return null;
  return `${source} is no quote of the user: give at least two whole words of theirs, word for word, or all of a comment or an answer, or ask them what should be different`;
}

function lineProblem(source: string, worktree: string): string | null {
  if (lineNotThere([`${source} — it is there`], [realpathSync(worktree)]) === null) return null;
  return `${fileOfLocation(source)} has no line ${lineOfLocation(source)}`;
}

// Each step can be done again, so a failure in between loses nothing. Null once the card is where the run sends it.
export async function endUnderstanding(build: Build, ctx: Ctx): Promise<Advance | null> {
  const { o, card, ticket, progress } = build;
  const column = await readColumn(build, ctx.board);
  // Deleted: the next poll ends the build.
  if (column === null) return { phase: build.phase };
  if (!isWhereTemperPutIt(build, column)) {
    return { phase: { kind: 'closing' }, changes: { ending: movedTo(column) } };
  }
  const it = redactedAll(understandingOf(build), o);
  const move = it.asksFor === 'change' ? BUILD_IT : await moveForNothing(ctx, card);
  const { next } = move;
  const place = placeOnCard(build, { progress, now: { kind: 'temper' }, next });
  await ticket.write({ now: 'the comment is understood', next, ...place });
  if (move === NOTHING_TO_BUILD) {
    // Nobody looks at a card in Done again, so its text comes before the move.
    await writeOnCard(ctx, card, it);
    // A branch that is left there after the move would bring this report back when the user reopens the ticket.
    clearRun(o, ctx, card);
    build.worktree = null;
    await moveTicket(build, ctx, move);
  } else {
    await moveTicket(build, ctx, move);
    if (it.asksFor === 'change') await nameTicket(ctx, card, it);
    // Last: until then the card still waits to be understood, so a run that was cut off does the rest.
    await writeOnCard(ctx, card, it);
  }
  ctx.dirty = true;
  return null;
}

// What the user wrote as criteria meanwhile is built all the same.
async function moveForNothing({ board }: Ctx, { id }: Card): Promise<MoveOfTicket> {
  const now = await board.findCard(id);
  const isToBuild = now !== null && hasCriteriaSection(now.description);
  return isToBuild ? { ...BUILD_IT, why: USER_SAYS_WHAT_TO_BUILD } : NOTHING_TO_BUILD;
}

function understandingOf({ progress }: Build): Understanding {
  const looked = lastRound(progress.events, 'tech-lead', 'card');
  if (looked === null) throw new Error('the run is over, and the Tech lead gave no report');
  return understandingIn(looked.round.handoff);
}

async function moveTicket(build: Build, ctx: Ctx, { to, why }: MoveOfTicket): Promise<void> {
  const { o, card } = build;
  await leaveWithUser(o, ctx, card);
  // Kaneo may move the card without an answer, and that is no move of the user. A second try says nothing twice.
  const isThere = build.column === to && (await ctx.board.columnOf(card.id)) === to;
  build.column = to;
  if (!isThere) await ctx.board.moveCard(card.id, to, why);
}

// A type or a title that the user has given the card since then stays.
async function nameTicket({ board }: Ctx, { id }: Card, { kind, title }: Change): Promise<void> {
  const now = await board.findCard(id);
  if (now === null) return;
  if (kind !== 'improvement' && now.labels.includes(AS_MADE)) {
    for (const label of LABELS_FOR[kind]) await board.label(id, label);
    await board.unlabel(id, AS_MADE);
  }
  if (now.title === firstTitleOf(now.description)) await board.updateCard(id, { title });
}

function writeOnCard({ board }: Ctx, card: Card, it: Understanding): Promise<void> {
  return board.rewriteDescription(card, (description) => withUnderstanding(description, it));
}
