import { randomUUID } from 'node:crypto';
import type { CardOnTeam, CardWorktree, RoleOrder } from './card-types.ts';
import { designPath, handoffPathFor, notePathFor, planPath } from './core/card-files.ts';
import {
  commitsOfOthers,
  droppedTasks,
  finishedTasks,
  lastExpertChange,
  startedTasks,
  type AcceptedRound,
  type Progress,
  type PlacedTry,
  type RoundSoFar,
} from './core/decisions/history.ts';
import type { RoleStep } from './core/decisions/next-step.ts';
import { criteriaOfPlan, criteriaThatCount, piecesIn } from './core/decisions/pieces.ts';
import { piecesPlannedBy, pieceTasksProblem, splitProblem } from './core/decisions/split-checks.ts';
import { readDesign, type DesignFile } from './core/design.ts';
import { isFixRound } from './core/note.ts';
import { secondTryInWords, workerInWords } from './core/parties.ts';
import {
  addedTask,
  changedDroppedTask,
  changedFinishedTask,
  droppedStartedTask,
  finishedTaskOutsideDesign,
  readPlan,
  renumberedStartedTask,
  splitTaskProblem,
  type PlanTask,
} from './core/plan.ts';
import { isAboutPlace, isAnswered, isQuestionAboutCard } from './core/roles/answer.ts';
import { splitOf } from './core/roles/tech-lead.ts';
import {
  ROLE_NAMES,
  type CardSplitNote,
  type CardType,
  type DoneHandoff,
  type FailedHow,
  type FailedTryNote,
  type Invocation,
  type Note,
  type NoteFile,
  type Refusal,
  type RetryNote,
  type ReviewInput,
  type Role,
  type SessionResult,
  type TaskRef,
  type TaskSplitNote,
  type TryAgain,
} from './core/types.ts';
import type { SessionEnded } from './role-session.ts';
import {
  brokenTool,
  readSessionResult,
  redacted,
  resultOfBadEnd,
  type ResultOptions,
  type RoundFacts,
} from './session-result.ts';

export type Round = {
  step: RoleStep;
  order: RoleOrder;
  startCommit: string;
  mainAtStart: string;
  failedTries: readonly PlacedTry[]; // oldest first
  earlierSessions: readonly string[]; // oldest first, with those of the failed tries
};
type PlanningFile = { key: 'design' | 'plan'; owner: Role; file: string };
export type AtWork = { step: Pick<RoleStep, 'role' | 'task'>; failedTries: readonly PlacedTry[] };
type KnownText = { commit: string; when: string; mayChange: boolean };
type PlanningRead = { designFiles?: string[]; plan?: PlanTask[] };
export type RoundResult = { result: SessionResult } & PlanningRead;

const AFTER_FAILURE: Record<FailedHow, { note: FailedTryNote['reason']; why: string }> = {
  refused: { note: 'handoff-refused', why: 'its last report was refused' },
  crashed: { note: 'session-crashed', why: 'its last session crashed' },
  stuck: { note: 'session-stuck', why: 'its last session was stuck' },
  'not-started': { note: 'session-not-started', why: 'its last session could not be started' },
};
const CARD_TYPE: CardType = 'story';
const COMMIT_IT = 'commit it with git add -f';
// Those that plan for the criteria, or judge by them.
const TOLD_OF_CARD_SPLIT: readonly Role[] = ['tech-lead', 'tech-writer', 'qa', 'check'];

// The step's note, decision, answers and pieces are committed as they are, so they must be redacted already.
export function orderRound(card: CardOnTeam, step: RoleStep, worktree: CardWorktree): Round {
  const { soFar } = step;
  const failedTries = soFar?.failedTries ?? [];
  const invocation = invocationFor(card, step, failedTries);
  commitNote(invocation, worktree);
  const startCommit = soFar?.startCommit ?? worktree.head();
  return {
    step,
    order: { invocation, model: step.model, worktree: worktree.path },
    startCommit,
    mainAtStart: worktree.mainInBranch(startCommit),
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

export function resultOfRound(
  options: ResultOptions,
  card: CardOnTeam,
  round: Round,
  ended: SessionEnded,
  progress: Progress,
  worktree: CardWorktree,
): RoundResult {
  const badEnd = resultOfBadEnd(ended);
  if (badEnd !== null) return { result: badEnd };
  try {
    worktree.refuseUnsafe();
    const facts = factsOf(card, round, progress, worktree);
    const result = readSessionResult(options, round.order, ended, facts);
    if (result.kind !== 'accepted' || result.handoff.kind !== 'done') return { result };
    const planning =
      planningFilesProblem(card, round, result.handoff, progress, worktree) ??
      readPlanning(card, round, result.handoff, progress, worktree);
    if ('refused' in planning) return { result: { kind: 'refused', refused: redacted(planning.refused, options) } };
    return { result, ...planning };
  } catch (err) {
    return { result: brokenTool(err, options) };
  }
}

function invocationFor(
  { ticket, slug, base, gates }: CardOnTeam,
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
    cardType: CARD_TYPE,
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

// In the order they happened, as the note file shows the newest on top. The card's split stands on every round, so it
// comes first.
function retryNotesFor(step: RoleStep, failedTries: readonly PlacedTry[]): RetryNote[] {
  const { role, task, round, decision, answers } = step;
  const about = { role, task, round };
  const untilLastFailure = failedTries.flatMap(({ how, why, answersBefore }, index): RetryNote[] => [
    ...answers.slice(failedTries[index - 1]?.answersBefore ?? 0, answersBefore),
    { reason: AFTER_FAILURE[how].note, to: role, about, why },
  ]);
  const sinceLastFailure = answers.slice(failedTries.at(-1)?.answersBefore ?? 0);
  return [
    ...cardSplitNotes(step),
    ...(decision === null ? [] : [decision]),
    ...taskSplitNotes(step),
    ...untilLastFailure,
    ...sinceLastFailure,
  ];
}

function cardSplitNotes({ role, task, round, cardSplit }: RoleStep): CardSplitNote[] {
  if (cardSplit === null || !TOLD_OF_CARD_SPLIT.includes(role)) return [];
  return [{ reason: 'card-split', to: role, about: { role, task, round }, ...cardSplit }];
}

// An Engineer in a fix round gives a reason for each finding, and not one for the whole round as this note says.
function taskSplitNotes({ role, task, round, note, isFromSplit }: RoleStep): TaskSplitNote[] {
  if (!isFromSplit || (role === 'engineer' && isFixRound(note))) return [];
  return [{ reason: 'task-split', to: role, about: { role, task, round } }];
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

function factsOf(
  card: CardOnTeam,
  { step, startCommit, mainAtStart, earlierSessions }: Round,
  progress: Progress,
  worktree: CardWorktree,
): RoundFacts {
  const { plan, events } = progress;
  return {
    startCommit,
    main: { atStart: mainAtStart, now: worktree.mainInBranch() },
    byOthers: commitsOfOthers(events, startCommit),
    reviewed: step.reviewed === null ? null : reviewedWork(step.reviewed, worktree),
    earlierSessionIds: earlierSessions,
    criteria: criteriaThatCount(progress, card.criteria),
    designFiles: card.designFiles,
    testFiles: step.role === 'engineer' ? testFilesOf(step.task, plan) : [],
  };
}

function reviewedWork({ startCommit: from, endCommit: to }: AcceptedRound, worktree: CardWorktree) {
  return { from, to, main: { atStart: worktree.mainInBranch(from), now: worktree.mainInBranch(to) } };
}

function testFilesOf(task: TaskRef, plan: readonly PlanTask[] | null): string[] {
  if (task === 'card') return testFilesOfEveryTask(plan);
  const planned = plan?.find(({ n }) => n === task);
  if (planned === undefined) throw new Error(`the Engineer built task ${task}, which is not in the plan`);
  return planned.tests;
}

function testFilesOfEveryTask(plan: readonly PlanTask[] | null): string[] {
  if (plan === null) throw new Error('the Engineer worked on the whole card, which has no plan');
  return [...new Set(plan.flatMap(({ tests }) => tests))];
}

// The next role reads the plan and the design on disk, so after a decision, an answer, the plan of a piece or a
// round about comments both must be what temper knows.
function planningFilesProblem(
  { slug }: CardOnTeam,
  round: Round,
  handoff: DoneHandoff,
  { events }: Progress,
  worktree: CardWorktree,
): Refusal | null {
  const { step, startCommit } = round;
  const mayPlan = isAnswered(step.note) || step.note?.reason === 'plan-piece';
  if (!mayPlan && step.note?.reason !== 'changes-requested') return null;
  const mayChange = mayPlan && !isAboutPlace(step.note);
  for (const planningFile of planningFilesOf(slug)) {
    const changedByExpert = lastExpertChange(events, step, planningFile.key);
    const known =
      changedByExpert === null
        ? { commit: startCommit, when: 'before this round', mayChange }
        : { commit: changedByExpert, when: `at commit ${changedByExpert}`, mayChange };
    const problem = planningFileProblem(planningFile, known, handoff, worktree);
    if (problem !== null) return { refused: `${planningFile.file}: ${problem}` };
  }
  return null;
}

export function planningFilesOf(slug: string): PlanningFile[] {
  return [
    { key: 'design', owner: 'architect', file: designPath(slug) },
    { key: 'plan', owner: 'tech-lead', file: planPath(slug) },
  ];
}

function planningFileProblem(
  { key, owner, file }: PlanningFile,
  known: KnownText,
  { role, fields }: DoneHandoff,
  worktree: CardWorktree,
): string | null {
  const putBack = `put back the text the branch last had ${known.when}, and commit that`;
  const isGiven = fields[key] !== undefined;
  const onDisk = worktree.readOnDisk(file);
  const committed = worktree.lastText(file, 'HEAD');
  const isAsReported = isGiven || committed === worktree.lastText(file, known.commit);
  if (onDisk === committed && isAsReported) return null;
  if (onDisk === null) {
    return `it is gone from disk, or is not a plain file there: ${isGiven ? `write it there and ${COMMIT_IT}` : putBack}`;
  }
  if (isGiven) return `its text on disk is not committed: ${COMMIT_IT}`;
  if (!known.mayChange) return `it changed, but this round leaves it as it is: ${putBack}`;
  return role === owner
    ? `it changed, but the report has no ${key} key: ${COMMIT_IT} and give the key, or ${putBack}`
    : `it changed, but only the ${ROLE_NAMES[owner]} changes it: ${putBack}`;
}

function readPlanning(
  card: CardOnTeam,
  { step, mainAtStart }: Round,
  handoff: DoneHandoff,
  progress: Progress,
  worktree: CardWorktree,
): PlanningRead | Refusal {
  const { role, fields } = handoff;
  // An Architect whose answer leaves the design as it is writes no design.
  if (role === 'architect' && fields.design !== undefined) {
    // Main has none of the card's own files, so a file that a task has made is still new.
    const design = readCardDesign(card, worktree.filesAt(mainAtStart), progress, worktree);
    return 'refused' in design ? design : { designFiles: design.map(({ path }) => path) };
  }
  // A Tech lead whose answer leaves the plan as it is, or whose piece is too big, writes no plan.
  if (role === 'tech-lead' && fields.plan !== undefined) {
    const plan = readCardPlan(card, step, handoff, progress, worktree);
    return 'refused' in plan ? plan : { plan };
  }
  return {};
}

function readCardDesign(
  { slug }: CardOnTeam,
  filesOnMain: ReadonlySet<string>,
  progress: Progress,
  worktree: CardWorktree,
): DesignFile[] | Refusal {
  return readCommitted(worktree, designPath(slug), (text) => {
    const design = readDesign(text, filesOnMain);
    if ('refused' in design) return design;
    const paths = design.map(({ path }) => path);
    return unlessProblem(design, finishedTaskOutsideDesign(finishedTasks(progress), paths));
  });
}

function readCardPlan(
  card: CardOnTeam,
  { note }: RoleStep,
  handoff: DoneHandoff,
  progress: Progress,
  worktree: CardWorktree,
): PlanTask[] | Refusal {
  const made = piecesIn(handoff);
  const cannotSplit = made === null ? null : splitProblem(made, { criteria: card.criteria, progress });
  if (cannotSplit !== null) return { refused: cannotSplit };
  const pieces = piecesPlannedBy(handoff, note, progress);
  const criteria = criteriaOfPlan(progress, card.criteria);
  const mustCover = pieces === null ? criteria : [];
  return readCommitted(worktree, planPath(card.slug), (text) => {
    const plan = readPlan(text, { cardType: CARD_TYPE, designFiles: card.designFiles, criteria, mustCover });
    if ('refused' in plan) return plan;
    const problem =
      changedPlanProblem(plan, note, handoff, progress) ?? (pieces === null ? null : pieceTasksProblem(plan, pieces));
    return unlessProblem(plan, problem);
  });
}

function changedPlanProblem(
  plan: readonly PlanTask[],
  note: Note | null,
  { fields }: DoneHandoff,
  progress: Progress,
): string | null {
  const started = startedTasks(progress);
  const before = progress.plan ?? [];
  const split = splitOf(note, fields);
  return (
    changedFinishedTask(finishedTasks(progress), plan) ??
    changedDroppedTask(droppedTasks(progress.events), before, plan) ??
    droppedStartedTask(started, plan) ??
    renumberedStartedTask(started, plan) ??
    (isQuestionAboutCard(note) ? addedTask(before, plan) : null) ??
    (split === null ? null : splitTaskProblem(before, plan, split))
  );
}

function unlessProblem<T>(read: T[], problem: string | null): T[] | Refusal {
  return problem === null ? read : { refused: problem };
}

function readCommitted<T>(worktree: CardWorktree, file: string, parse: (text: string) => T[] | Refusal): T[] | Refusal {
  const text = worktree.read(file);
  const parsed = text === null ? { refused: `it is not committed: ${COMMIT_IT}` } : parse(text);
  return 'refused' in parsed ? { refused: `${file}: ${parsed.refused}` } : parsed;
}
