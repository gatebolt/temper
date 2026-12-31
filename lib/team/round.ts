import { randomUUID } from 'node:crypto';
import type { CardOnTeam, CardWorktree, RoleOrder } from './card-types.ts';
import { handoffPathFor, notePathFor } from './core/card-files.ts';
import type { PlacedTry, RoundSoFar } from './core/decisions/history.ts';
import type { RoleStep } from './core/decisions/role-step.ts';
import { isFixRound } from './core/note.ts';
import { secondTryInWords, workerInWords } from './core/parties.ts';
import type {
  CardSplitNote,
  DocsCriteriaNote,
  FailedHow,
  FailedTryNote,
  Invocation,
  LeftDocsOnlyNote,
  NoteFile,
  NoTestsPlannedNote,
  RetryNote,
  ReviewInput,
  Role,
  RootCauseNote,
  TaskSplitNote,
  TryAgain,
} from './core/types.ts';

export type Round = {
  step: RoleStep;
  order: RoleOrder;
  startCommit: string;
  sessionStart: string; // the commit where its newest session began
  mainAtStart: string;
  failedTries: readonly PlacedTry[]; // oldest first
  earlierSessions: readonly string[]; // oldest first, with those of the failed tries
};
export type AtWork = { step: Pick<RoleStep, 'role' | 'task'>; failedTries: readonly PlacedTry[] };

const AFTER_FAILURE: Record<FailedHow, { note: FailedTryNote['reason']; why: string }> = {
  refused: { note: 'handoff-refused', why: 'its last report was refused' },
  crashed: { note: 'session-crashed', why: 'its last session crashed' },
  stuck: { note: 'session-stuck', why: 'its last session was stuck' },
  'not-started': { note: 'session-not-started', why: 'its last session could not be started' },
};
// Those that plan for the criteria, or judge by them.
const TOLD_OF_CARD_SPLIT: readonly Role[] = ['tech-lead', 'tech-writer', 'qa', 'check'];
const TOLD_OF_ROOT_CAUSE: readonly Role[] = ['architect', 'tech-lead', 'engineer', 'reviewer'];
const TOLD_OF_LEFT_DOCS_ONLY: readonly Role[] = ['architect', 'tech-lead'];

// The step's note, decision, answers, pieces and docs criteria are committed as they are, so they must be redacted already.
export function orderRound(card: CardOnTeam, step: RoleStep, worktree: CardWorktree): Round {
  const { soFar } = step;
  const failedTries = soFar?.failedTries ?? [];
  const invocation = invocationFor(card, step, failedTries);
  commitNote(invocation, worktree);
  const sessionStart = worktree.head();
  const startCommit = soFar?.startCommit ?? sessionStart;
  return {
    step,
    order: { invocation, model: step.model, worktree: worktree.path },
    startCommit,
    sessionStart,
    mainAtStart: worktree.baseInBranch(startCommit),
    failedTries,
    earlierSessions: soFar?.sessions ?? [],
  };
}

export function soFarOf({ step, order, startCommit, failedTries, earlierSessions }: Round): RoundSoFar {
  const { model, reason } = step;
  const sessions = [...earlierSessions, order.invocation.sessionId];
  return { startCommit, sessions, failedTries, model, reason };
}

// What failed is committed as it is, so it must be redacted already.
export function secondTry(round: Round, failed: TryAgain, worktree: CardWorktree): Round {
  const { step, order, earlierSessions } = round;
  const { sessionId } = order.invocation;
  const failedTries = [...round.failedTries, { sessionId, ...failed, answersBefore: step.answers.length }];
  const invocation = invocationToTryAgain(order.invocation, step, failedTries);
  commitNote(invocation, worktree);
  return {
    ...round,
    order: { ...order, invocation },
    sessionStart: worktree.head(),
    failedTries,
    earlierSessions: [...earlierSessions, sessionId],
  };
}

// The Check's gates must not see temper's notes, so its own goes out of the branch too, and stays on disk.
function commitNote(invocation: Invocation, worktree: CardWorktree): void {
  worktree.commitNote(invocation);
  if (invocation.role === 'check') worktree.clearScratch();
}

// Undefined too when the role goes on after a question or a stop, though its round has a failed try.
export function whyTriedAgain({ failedTries, earlierSessions }: Round): string | undefined {
  const failed = failedTries.at(-1);
  return failed !== undefined && failed.sessionId === earlierSessions.at(-1)
    ? AFTER_FAILURE[failed.how].why
    : undefined;
}

export function workerOf({ step, failedTries }: AtWork): string {
  return failedTries.length === 0 ? workerInWords(step) : secondTryInWords(step);
}

function invocationFor(
  { ticket, slug, base, gates, projectDesign }: CardOnTeam,
  step: RoleStep,
  failedTries: readonly PlacedTry[],
): Invocation {
  const { role, task, round } = step;
  const sessionId = randomUUID();
  return {
    ...reviewInputFor(step, slug),
    ...noteFileFor(step, failedTries, notePathFor({ slug, task, role, round, sessionId })),
    ticket,
    slug,
    base,
    gates,
    cardType: step.builtAs.type,
    docsOnly: step.builtAs.docsOnly,
    projectDesign,
    task,
    round,
    sessionId,
  };
}

function invocationToTryAgain(failed: Invocation, step: RoleStep, failedTries: readonly PlacedTry[]): Invocation {
  const { slug, role, task, round } = failed;
  const sessionId = randomUUID();
  const notePath = notePathFor({ slug, task, role, round, sessionId });
  return { ...failed, sessionId, ...noteFileFor(step, failedTries, notePath) };
}

function noteFileFor(step: RoleStep, failedTries: readonly PlacedTry[], notePath: string): NoteFile {
  const { note } = step;
  const retryNotes = retryNotesFor(step, failedTries);
  const newest = retryNotes.at(-1);
  if (newest !== undefined) return { note, retryNotes: [...retryNotes.slice(0, -1), newest], notePath };
  return note === null ? { note, retryNotes: [], notePath: null } : { note, retryNotes: [], notePath };
}

// In the order they happened, as the note file shows the newest on top. The root cause, what docs-only left
// open, the card's split and the docs criteria stand on every round, so they come first.
function retryNotesFor(step: RoleStep, failedTries: readonly PlacedTry[]): RetryNote[] {
  const { role, task, round, decision, answers } = step;
  const about = { role, task, round };
  const untilLastFailure = failedTries.flatMap(({ how, why, answersBefore }, index): RetryNote[] => [
    ...answers.slice(failedTries[index - 1]?.answersBefore ?? 0, answersBefore),
    { reason: AFTER_FAILURE[how].note, to: role, about, why },
  ]);
  const sinceLastFailure = answers.slice(failedTries.at(-1)?.answersBefore ?? 0);
  return [
    ...rootCauseNotes(step),
    ...leftDocsOnlyNotes(step),
    ...cardSplitNotes(step),
    ...docsCriteriaNotes(step),
    ...(decision === null ? [] : [decision]),
    ...taskSplitNotes(step),
    ...noTestsPlannedNotes(step),
    ...untilLastFailure,
    ...sinceLastFailure,
  ];
}

function rootCauseNotes({ role, task, round, rootCause }: RoleStep): RootCauseNote[] {
  if (rootCause === null || !TOLD_OF_ROOT_CAUSE.includes(role)) return [];
  return [{ reason: 'root-cause-found', to: role, about: { role, task, round }, ...rootCause }];
}

function leftDocsOnlyNotes({ role, task, round, leftOpen }: RoleStep): LeftDocsOnlyNote[] {
  if (leftOpen === null || !TOLD_OF_LEFT_DOCS_ONLY.includes(role)) return [];
  return [{ reason: 'left-docs-only', to: role, about: { role, task, round }, open: leftOpen }];
}

function cardSplitNotes({ role, task, round, cardSplit }: RoleStep): CardSplitNote[] {
  if (cardSplit === null || !TOLD_OF_CARD_SPLIT.includes(role)) return [];
  return [{ reason: 'card-split', to: role, about: { role, task, round }, ...cardSplit }];
}

export function docsCriteriaNotes({ role, task, round, docsCriteria }: RoleStep): DocsCriteriaNote[] {
  if (docsCriteria.length === 0) return [];
  return [{ reason: 'docs-criteria', to: role, about: { role, task, round }, criteria: docsCriteria }];
}

// An Engineer in a fix round gives a reason for each finding, and not one for the whole round as this note says.
function taskSplitNotes({ role, task, round, note, isFromSplit }: RoleStep): TaskSplitNote[] {
  if (!isFromSplit || (role === 'engineer' && isFixRound(note))) return [];
  return [{ reason: 'task-split', to: role, about: { role, task, round } }];
}

export function noTestsPlannedNotes({ role, task, round, isWithoutTests, builtAs }: RoleStep): NoTestsPlannedNote[] {
  // No task of a chore needs a failing test.
  if (!isWithoutTests || builtAs.type === 'chore') return [];
  return [{ reason: 'no-tests-planned', to: role, about: { role, task, round } }];
}

function reviewInputFor({ role, reviewed }: RoleStep, slug: string): ReviewInput {
  if (role !== 'reviewer') return { role, reviewRange: null, engineerHandoff: null };
  if (reviewed === null) throw new Error('the Reviewer has no round to review');
  const { handoff, startCommit, endCommit } = reviewed;
  return {
    role,
    reviewRange: `${startCommit}..${endCommit}`,
    engineerHandoff: handoffPathFor({ slug, ...handoff }),
  };
}
