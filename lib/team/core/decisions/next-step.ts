import { taskText } from '../parties.ts';
import { isPlannedWithoutTests, type PlanTask } from '../plan.ts';
import { newCardIn } from '../roles/architect.ts';
import { qaFailures } from '../roles/qa.ts';
import type { Model, TaskRef } from '../types.ts';
import { bugStep, rootCauseIn } from './bug-steps.ts';
import { builtAsIn, ofThisRoute, routeIn } from './built-as.ts';
import { changesToMake, commentsToRead } from './comment-round.ts';
import { docsOnlyStep } from './docs-only-steps.ts';
import { criteriaOfTechWriter, docsCriteriaFor, hasDocsToAnswer } from './docs-ownership.ts';
import {
  changedNothing,
  droppedTasks,
  hasDoneCardStep,
  isBaseMergedAfter,
  isFailing,
  isLater,
  isSentUp,
  isScratchClearedForCheck,
  lastChangeAt,
  lastFailureToFix,
  lastRound,
  lastStopAt,
  newestDecisionAfter,
  nextRoundNumber,
  openDoubt,
  roundsToReview,
  type CardEvent,
  type PlacedFailure,
  type PlacedRound,
  type Progress,
} from './history.ts';
import { leftOpenIn } from './left-docs-only.ts';
import { judgeOf, LOOPS, streakOf, waitsForArchitect, whatNow, type Judge, type Streak } from './loops.ts';
import { cardEngineer, reviewerModel, strongerThan, taskEngineer, type ModelChoice } from './models.ts';
import { oneRoleStep, type EndRun } from './one-role-steps.ts';
import { pieceStepFirst, type PieceStep } from './piece-steps.ts';
import { cardSplitIn, docsCriteriaThatCount, isPiecePlannedAfter, pieceToPlan } from './pieces.ts';
import {
  answersFor,
  isLookOpen,
  questionNote,
  talkIn,
  type Expert,
  type Open,
  type OpenQuestion,
} from './questions.ts';
import {
  changesNote,
  commentsNote,
  decisionFor,
  decisionNeededNote,
  docsFailedNote,
  fixNote,
  ownFindingsNote,
  planPieceNote,
  qaLevelNote,
  whatFailedAgain,
  whatWasTriedIn,
  type AskUser,
} from './step-notes.ts';
import { cardStep, designStep, FIRST_SESSION, NO_NOTE, type NoteForRound, type RoleStep } from './role-step.ts';
import { isFromSplit } from './when-full.ts';

export type Step =
  | RoleStep
  | PieceStep
  | { kind: 'merge-base' }
  | { kind: 'clear-scratch' }
  | { kind: 'land' }
  | EndRun
  | AskUser
  | { kind: 'ask-question'; question: OpenQuestion };

type Events = readonly CardEvent[];
export type StepForUser = Extract<Step, { kind: 'ask-user' | 'ask-question' | 'wait-for-sub-ticket' }>;

const WHY_DECIDE = 'a fix did not help, so someone senior decides';
const WHY_ARCHITECT = 'the fix needs a file outside the design, so the Architect decides';
const WHY_ANSWER = 'the answers say what the Engineer changes';
const WHY_ONLY_TEXT = 'the card changes only text';

export function nextStep({ plan, events }: Progress): Step {
  if (events.at(-1)?.kind === 'ready-to-merge') {
    throw new Error('the pull request is ready to merge, so there is no next step');
  }
  const talk = talkIn(events);
  const { open, soFar } = talk;
  // An open look goes first, as only its answer says what is done.
  const first = isLookOpen(talk) ? null : pieceStepFirst({ plan, events });
  if (first !== null) return first;
  if (open?.askedOf === 'user') return { kind: 'ask-question', question: open };
  const step = open === null ? stepWithoutQuestion({ plan, events }) : expertStep(events, open, open.askedOf);
  if (step.kind !== 'run') return step;
  const { model, reason } = soFar ?? step;
  const answers = answersFor(step, talk);
  const cardSplit = cardSplitIn({ plan, events });
  return {
    ...step,
    model,
    reason,
    answers,
    isFromSplit: isFromSplit(events, step.task),
    isWithoutTests: isPlannedWithoutTests(plan?.tasks ?? null, step.task),
    docsCriteria: docsCriteriaFor(step.role, { plan, events }),
    cardSplit,
    builtAs: builtAsIn(events),
    rootCause: rootCauseIn(events),
    leftOpen: leftOpenIn(events),
    soFar,
  };
}

function expertStep(events: Events, question: Open, expert: Expert): RoleStep {
  return cardStep(events, expert, (round) => questionNote(question, expert, round));
}

function planningStep(events: Events): RoleStep | null {
  const beforePlan = routeIn(events) === 'bug' ? bugStep(events) : designStep(events);
  if (beforePlan !== null) return beforePlan;
  return hasDoneCardStep(events, 'tech-lead') ? null : cardStep(events, 'tech-lead', NO_NOTE);
}

function stepWithoutQuestion({ plan, events }: Progress): Step {
  const withoutPlan = stepWithoutPlan(events);
  if (withoutPlan !== null) return withoutPlan;
  const planning = planningStep(events);
  if (planning !== null) return planning;
  if (plan === null) throw new Error('the Tech lead has finished, but there is no plan');
  const { tasks } = plan;
  const progress = { plan, events };
  return (
    commentsStep(events) ??
    taskStep(tasks, progress) ??
    pieceStep(progress) ??
    changesStep(tasks, events) ??
    cardFixStep(tasks, progress) ??
    docsStep(progress) ??
    qaStep(events) ??
    checkStep(events) ?? { kind: 'land' }
  );
}

// Null on a route with a plan.
function stepWithoutPlan(events: Events): Step | null {
  switch (routeIn(events)) {
    case 'project-design':
      return oneRoleStep(events);
    case 'docs-only':
      return stepOfDocsOnly(events);
    default:
      return null;
  }
}

function stepOfDocsOnly(events: Events): Step {
  const step = docsOnlyStep(events) ?? mergeStep(events) ?? checkStep(events) ?? { kind: 'land' };
  return step.kind === 'run' ? { ...step, reason: WHY_ONLY_TEXT } : step;
}

// Null when it cannot be worked out: that stops the card when it goes on, and must not break a stop.
export function nextStepIfKnown(progress: Progress): Step | null {
  try {
    return nextStep(progress);
  } catch {
    return null;
  }
}

export function stepForUser(progress: Progress): StepForUser | null {
  const step = nextStepIfKnown(progress);
  return step !== null && isForUser(step) ? step : null;
}

export function isForUser(step: Step): step is StepForUser {
  return step.kind === 'ask-user' || step.kind === 'ask-question' || step.kind === 'wait-for-sub-ticket';
}

function commentsStep(events: Events): Step | null {
  const comments = commentsToRead(events);
  if (comments === null) return null;
  return {
    ...cardStep(events, 'tech-lead', (round) => commentsNote(comments, 'tech-lead', round)),
    reason: WHY_ANSWER,
  };
}

function taskStep(tasks: readonly PlanTask[], progress: Progress): Step | null {
  const { events } = progress;
  const dropped = droppedTasks(events);
  for (const planned of tasks.filter(({ n }) => !dropped.has(n))) {
    const step =
      lastRound(events, 'engineer', planned.n) === null
        ? engineerStep(events, planned.n, taskEngineer(planned), NO_NOTE)
        : fixOrReviewStep(progress, planned.n, taskEngineer(planned));
    if (step !== null) return step;
  }
  return null;
}

function pieceStep(progress: Progress): Step | null {
  const piece = pieceToPlan(progress);
  return piece === null ? null : cardStep(progress.events, 'tech-lead', (round) => planPieceNote(piece, round));
}

function changesStep(tasks: readonly PlanTask[], events: Events): Step | null {
  const asked = changesToMake(events);
  if (asked === null || !isLater(asked, lastRound(events, 'engineer', 'card'))) return null;
  return engineerStep(events, 'card', cardEngineer(tasks), (round) => changesNote(asked, round));
}

function cardFixStep(tasks: readonly PlanTask[], progress: Progress): Step | null {
  return fixOrReviewStep(progress, 'card', cardEngineer(tasks));
}

function fixOrReviewStep(progress: Progress, task: TaskRef, choose: (round: number) => ModelChoice): Step | null {
  const { events } = progress;
  const built = lastRound(events, 'engineer', task);
  const ofTechWriter = criteriaOfTechWriter(progress);
  const failure = ofThisRoute(events, lastFailureToFix(events, task, ofTechWriter));
  if (failure !== null && isFixOwed(failure, built)) {
    const noteFor: NoteForRound = (round) => fixNote(failure.event, 'engineer', round, ofTechWriter(failure.at));
    const fix = engineerStep(events, task, choose, noteFor);
    return stepAfterFailure(progress, judgeOf(failure.event), fix);
  }
  if (built === null || isLater(lastRound(events, 'reviewer', task), built)) return null;
  if (changedNothing(built.round) && !isForReviewer(events, failure, task)) return null;
  return reviewerStep(events, task, choose(built.round.handoff.round).model);
}

function isFixOwed(failure: PlacedFailure, built: PlacedRound | null): boolean {
  return isLater(failure, built) || (built !== null && isSentUp(built.round));
}

// After red CI there is nothing to review. After a new card, only a Reviewer who found the work looks again.
function isForReviewer(events: Events, failure: PlacedFailure | null, task: TaskRef): boolean {
  if (failure?.event.kind === 'landing-failed' && failure.event.failure.reason === 'ci-failed') return false;
  if (failure === null || !movedWork(newestDecisionAfter(events, failure.at))) {
    throw new Error(
      `the Engineer had nothing to fix on ${taskText(task)}, but only red CI or a new card may need no fix`,
    );
  }
  return judgeOf(failure.event) === 'reviewer';
}

function movedWork(decision: PlacedRound | null): boolean {
  return decision !== null && newCardIn(decision.round.handoff) !== null;
}

// Whoever found the work that went to a new card must know, or it would block on that again.
function toldOfMovedWork(events: Events, judge: Judge, step: RoleStep): RoleStep {
  const streak = streakOf(events, judge, step.task);
  return movedWork(streak.decision) ? { ...step, decision: decisionFor(streak, step) } : step;
}

function stepAfterFailure(progress: Progress, judge: Judge, fix: RoleStep): Step {
  const { events } = progress;
  const streak = streakOf(events, judge, fix.task);
  switch (whatNow(events, judge, fix.task)) {
    case 'fix':
      return { ...fix, decision: decisionFor(streak, fix) };
    case 'decide':
      return decisionStep(progress, streak, fix);
    case 'ask-user':
      return { kind: 'ask-user', what: whatFailedAgain(streak), tried: whatWasTriedIn(streak), needsCode: false };
  }
}

function decisionStep(progress: Progress, streak: Streak, fix: RoleStep): RoleStep {
  const docsCriteria = docsCriteriaThatCount(progress);
  const isForArchitect = waitsForArchitect(streak);
  const decider = isForArchitect ? 'architect' : LOOPS[streak.judge].decider(streak.last.event);
  const reason = isForArchitect ? WHY_ARCHITECT : WHY_DECIDE;
  return {
    ...cardStep(progress.events, decider, () => decisionNeededNote(streak, decider, fix, docsCriteria)),
    reason,
  };
}

function docsStep(progress: Progress): Step | null {
  const { events } = progress;
  const written = ofThisRoute(events, lastRound(events, 'tech-writer', 'card'));
  if (written === null) return cardStep(events, 'tech-writer', NO_NOTE);
  const tested = lastRound(events, 'qa', 'card');
  const failures = tested !== null && isLater(tested, written) ? docsFailuresIn(progress, tested) : [];
  const last = written.round.handoff;
  if (failures.length > 0) {
    const fix = cardStep(events, 'tech-writer', (round) => docsFailedNote(failures, last, round));
    return stepAfterFailure(progress, 'qa', fix);
  }
  if (!isFailing(last)) {
    const hasMoreToWrite = isPiecePlannedAfter(events, written.at) || hasDocsToAnswer(progress, written);
    return hasMoreToWrite ? cardStep(events, 'tech-writer', NO_NOTE) : null;
  }
  const again = cardStep(events, 'tech-writer', (round) => ownFindingsNote(last, round));
  return toldOfMovedWork(events, 'tech-writer', again);
}

function docsFailuresIn(progress: Progress, { at, round }: PlacedRound): string[] {
  return qaFailures(round.handoff, criteriaOfTechWriter(progress)(at)).docs;
}

function qaStep(events: Events): Step | null {
  const tested = lastRound(events, 'qa', 'card');
  if (tested === null || tested.at <= lastChangeAt(events)) {
    return mergeStep(events) ?? cardStep(events, 'qa', qaLevelNote);
  }
  if (isFailing(tested.round.handoff)) throw new Error('QA failed, but its report names nothing that failed');
  return null;
}

function mergeStep(events: Events): Step | null {
  return isBaseMergedAfter(events, lastChangeAt(events)) ? null : { kind: 'merge-base' };
}

function checkStep(events: Events): Step | null {
  // What the user put right on main has to reach the branch, its gates included.
  if (hasStoppedSinceMerge(events)) return { kind: 'merge-base' };
  if (!isScratchClearedForCheck(events)) return { kind: 'clear-scratch' };
  const doubt = ofThisRoute(events, openDoubt(events));
  const checked = ofThisRoute(events, lastRound(events, 'check', 'card'));
  if (doubt === null && hasPassedSinceLastChange(events, checked)) return null;
  const last = (doubt ?? checked)?.round.handoff;
  const step = cardStep(events, 'check', (round) => (last === undefined ? null : ownFindingsNote(last, round)));
  const hasFailed = checked !== null && isFailing(checked.round.handoff);
  return hasFailed ? toldOfMovedWork(events, 'check', step) : step;
}

function hasPassedSinceLastChange(events: Events, checked: PlacedRound | null): boolean {
  return checked !== null && checked.at > lastChangeAt(events) && !isFailing(checked.round.handoff);
}

function hasStoppedSinceMerge(events: Events): boolean {
  const stoppedAt = lastStopAt(events);
  return stoppedAt !== -1 && !isBaseMergedAfter(events, stoppedAt);
}

function engineerStep(
  events: Events,
  task: TaskRef,
  choose: (round: number) => ModelChoice,
  noteFor: NoteForRound,
): RoleStep {
  const round = nextRoundNumber(events, 'engineer', task);
  return {
    kind: 'run',
    role: 'engineer',
    task,
    round,
    ...choose(round),
    note: noteFor(round),
    ...FIRST_SESSION,
  };
}

function reviewerStep(events: Events, task: TaskRef, engineer: Model): RoleStep {
  const round = nextRoundNumber(events, 'reviewer', task);
  const last = lastRound(events, 'reviewer', task)?.round.handoff;
  const isAgain = last !== undefined && isFailing(last);
  const note = isAgain ? ownFindingsNote(last, round) : null;
  const [first, ...later] = roundsToReview(events, task);
  const reviewed = { ...(later.at(-1) ?? first), startCommit: first.startCommit };
  const choice = { model: reviewerModel(engineer), reason: strongerThan('the Engineer', engineer) };
  const step: RoleStep = { kind: 'run', role: 'reviewer', task, round, ...choice, note, ...FIRST_SESSION, reviewed };
  return isAgain ? toldOfMovedWork(events, 'reviewer', step) : step;
}
