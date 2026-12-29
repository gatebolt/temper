import { taskText } from '../parties.ts';
import type { PlanTask } from '../plan.ts';
import { endsAsAnswer, isAnswered } from '../roles/answer.ts';
import { newCardIn } from '../roles/architect.ts';
import { COMMENTS, commentAnswerItem } from '../roles/comment-answers.ts';
import { qaFailures } from '../roles/qa.ts';
import type { Answered, Decision, Fields, MemoryFullNote, Model, Note, Role, TaskRef } from '../types.ts';
import { changesToMake, commentsToRead } from './comment-round.ts';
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
  lastFailureForEngineer,
  lastRound,
  lastStopAt,
  newestDecisionAfter,
  nextRoundNumber,
  openDoubt,
  roundsToReview,
  type AcceptedRound,
  type CardEvent,
  type PlacedFailure,
  type PlacedRound,
  type Progress,
  type RoundSoFar,
} from './history.ts';
import { judgeOf, LOOPS, streakOf, waitsForArchitect, whatNow, type Judge, type Streak } from './loops.ts';
import { cardFixModel, engineerModel, reviewerModel, roleModel, strongestModel, type CardRole } from './models.ts';
import { pieceStepFirst, type PieceStep } from './piece-steps.ts';
import { cardSplitIn, pieceToPlan, type ToldOfSplit } from './pieces.ts';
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
  engineerNote,
  ownFindingsNote,
  planPieceNote,
  qaLevelNote,
  whatFailedAgain,
  whatWasTriedIn,
  type Tried,
} from './step-notes.ts';
import { isFromSplit } from './when-full.ts';

export type RoleStep = {
  kind: 'run';
  role: Role;
  task: TaskRef;
  round: number;
  model: Model;
  reason: string;
  note: Note | null;
  decision: Decision | null;
  reviewed: AcceptedRound | null;
  answers: readonly (Answered | MemoryFullNote)[]; // oldest first
  isFromSplit: boolean; // of a task that was split as a memory was full
  cardSplit: ToldOfSplit | null; // null: the card is not split
  soFar: RoundSoFar | null; // null: the round starts with this step
};
export type Step =
  | RoleStep
  | PieceStep
  | { kind: 'merge-base' }
  | { kind: 'clear-scratch' }
  | { kind: 'land' }
  | { kind: 'ask-user'; what: string; tried: readonly [Tried, ...Tried[]] }
  | { kind: 'ask-question'; question: OpenQuestion };

type Events = readonly CardEvent[];
type ModelChoice = Pick<RoleStep, 'model' | 'reason'>;
export type StepForUser = Extract<Step, { kind: 'ask-user' | 'ask-question' | 'wait-for-sub-ticket' }>;
type NoteForRound = (round: number) => Note | null;

const MODEL_REASONS: Record<CardRole, string> = {
  researcher: 'it looks up facts, and the role that asked decides',
  architect: 'every later step builds on the design',
  'tech-lead': 'every task is built from the plan',
  'tech-writer': 'the code is finished, and the docs only describe it',
  qa: 'the criteria on the card say what to try',
  check: 'every task has already been reviewed',
};

const WHY_DECIDE = 'a fix did not help, so someone senior decides';
const WHY_ARCHITECT = 'the fix needs a file outside the design, so the Architect decides';
const WHY_ANSWER = 'the answers say what the Engineer changes';

const NO_NOTE: NoteForRound = () => null;
const FIRST_SESSION = { decision: null, reviewed: null, answers: [], isFromSplit: false, cardSplit: null, soFar: null };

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
  return { ...step, model, reason, answers, isFromSplit: isFromSplit(events, step.task), cardSplit, soFar };
}

function expertStep(events: Events, question: Open, expert: Expert): RoleStep {
  return cardStep(events, expert, (round) => questionNote(question, expert, round));
}

function stepWithoutQuestion({ plan, events }: Progress): Step {
  if (!hasDoneCardStep(events, 'architect')) return cardStep(events, 'architect', NO_NOTE);
  if (!hasDoneCardStep(events, 'tech-lead')) return cardStep(events, 'tech-lead', NO_NOTE);
  if (plan === null) throw new Error('the Tech lead has finished, but there is no plan');
  return (
    commentsStep(events) ??
    taskStep(plan, events) ??
    pieceStep({ plan, events }) ??
    changesStep(plan, events) ??
    cardFixStep(plan, events) ??
    docsStep(events) ??
    qaStep(events) ??
    checkStep(events) ??
    landStep(events)
  );
}

// What comes next when the step passes. Null after landing, when the user is asked, and after a Tech lead who has not
// written the plan yet, as the plan names the next step.
export function turnAfter({ plan, events }: Progress, step: Step): Step | null {
  if (step.kind === 'land' || isForUser(step)) return null;
  if (step.kind === 'run' && isPlanUnwritten(plan, step)) return null;
  return nextStep({ plan, events: [...events, passed(step)] });
}

function isPlanUnwritten(plan: Progress['plan'], { role, note }: RoleStep): boolean {
  return role === 'tech-lead' && (plan === null || note?.reason === 'plan-piece');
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

function isForUser(step: Step): step is StepForUser {
  return step.kind === 'ask-user' || step.kind === 'ask-question' || step.kind === 'wait-for-sub-ticket';
}

function passed(step: Exclude<Step, StepForUser | { kind: 'land' }>): CardEvent {
  switch (step.kind) {
    case 'merge-base':
      return { kind: 'base-merged' };
    case 'clear-scratch':
      return { kind: 'scratch-cleared' };
    case 'drop-piece':
      return { kind: 'piece-dropped', ticket: step.piece.ticket ?? '', tasks: step.tasks, undone: null };
    case 'run': {
      const { role, task, round, note } = step;
      const report = { sessionId: '', summary: '', fields: passedFields(step), proof: [], findings: [], previous: [] };
      const handoff = { ...report, kind: 'done', role, task, round } as const;
      const kind = endsAsAnswer(note) ? 'answered' : 'round';
      return { kind, handoff, startCommit: '', endCommit: '' };
    }
  }
}

function passedFields({ role, note }: RoleStep): Fields {
  if (isAnswered(note)) return { answer: '', recommendation: '', research: '' };
  if (role !== 'tech-lead' || note?.reason !== 'changes-requested') return {};
  const answers = note.comments.map(({ n }) => commentAnswerItem({ n, kind: 'change', words: 'it is changed' }));
  return { [COMMENTS.key]: answers };
}

function commentsStep(events: Events): Step | null {
  const comments = commentsToRead(events);
  if (comments === null) return null;
  return { ...cardStep(events, 'tech-lead', (round) => commentsNote(comments, round)), reason: WHY_ANSWER };
}

function taskStep(plan: readonly PlanTask[], events: Events): Step | null {
  const dropped = droppedTasks(events);
  for (const planned of plan.filter(({ n }) => !dropped.has(n))) {
    const step =
      lastRound(events, 'engineer', planned.n) === null
        ? engineerStep(events, planned.n, taskEngineer(planned), NO_NOTE)
        : fixOrReviewStep(events, planned.n, taskEngineer(planned));
    if (step !== null) return step;
  }
  return null;
}

function pieceStep(progress: Progress): Step | null {
  const piece = pieceToPlan(progress);
  return piece === null ? null : cardStep(progress.events, 'tech-lead', (round) => planPieceNote(piece, round));
}

function changesStep(plan: readonly PlanTask[], events: Events): Step | null {
  const asked = changesToMake(events);
  if (asked === null || !isLater(asked, lastRound(events, 'engineer', 'card'))) return null;
  return engineerStep(events, 'card', cardEngineer(plan), (round) => changesNote(asked, round));
}

function cardFixStep(plan: readonly PlanTask[], events: Events): Step | null {
  return fixOrReviewStep(events, 'card', cardEngineer(plan));
}

function fixOrReviewStep(events: Events, task: TaskRef, choose: (round: number) => ModelChoice): Step | null {
  const built = lastRound(events, 'engineer', task);
  const failure = lastFailureForEngineer(events, task);
  if (failure !== null && isFixOwed(failure, built)) {
    const fix = engineerStep(events, task, choose, (round) => engineerNote(failure.event, round));
    return stepAfterFailure(events, judgeOf(failure.event), fix);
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

function stepAfterFailure(events: Events, judge: Judge, fix: RoleStep): Step {
  const streak = streakOf(events, judge, fix.task);
  switch (whatNow(events, judge, fix.task)) {
    case 'fix':
      return { ...fix, decision: decisionFor(streak, fix) };
    case 'decide':
      return decisionStep(events, streak, fix);
    case 'ask-user':
      return { kind: 'ask-user', what: whatFailedAgain(streak), tried: whatWasTriedIn(streak) };
  }
}

function decisionStep(events: Events, streak: Streak, fix: RoleStep): RoleStep {
  const isForArchitect = waitsForArchitect(streak);
  const decider = isForArchitect ? 'architect' : LOOPS[streak.judge].decider(streak.last.event);
  const reason = isForArchitect ? WHY_ARCHITECT : WHY_DECIDE;
  return { ...cardStep(events, decider, () => decisionNeededNote(streak, decider, fix)), reason };
}

function docsStep(events: Events): Step | null {
  const written = lastRound(events, 'tech-writer', 'card');
  if (written === null) return cardStep(events, 'tech-writer', NO_NOTE);
  const tested = lastRound(events, 'qa', 'card');
  const failures = tested !== null && isLater(tested, written) ? qaFailures(tested.round.handoff).docs : [];
  const last = written.round.handoff;
  if (failures.length > 0) {
    const fix = cardStep(events, 'tech-writer', (round) => docsFailedNote(failures, last, round));
    return stepAfterFailure(events, 'qa', fix);
  }
  if (!isFailing(last)) return null;
  const again = cardStep(events, 'tech-writer', (round) => ownFindingsNote(last, round));
  return toldOfMovedWork(events, 'tech-writer', again);
}

function qaStep(events: Events): Step | null {
  const tested = lastRound(events, 'qa', 'card');
  if (tested === null || tested.at <= lastChangeAt(events)) {
    return isBaseMergedAfter(events, lastChangeAt(events))
      ? cardStep(events, 'qa', qaLevelNote)
      : { kind: 'merge-base' };
  }
  if (isFailing(tested.round.handoff)) throw new Error('QA failed, but its report names nothing that failed');
  return null;
}

function checkStep(events: Events): Step | null {
  const doubt = openDoubt(events);
  // What the user put right on main has to reach the branch.
  if (doubt !== null && !isBaseMergedAfter(events, doubt.at)) return { kind: 'merge-base' };
  if (!isScratchClearedForCheck(events)) return { kind: 'clear-scratch' };
  const checked = lastRound(events, 'check', 'card');
  if (doubt === null && hasPassedSinceLastChange(events, checked)) return null;
  const last = (doubt ?? checked)?.round.handoff;
  const step = cardStep(events, 'check', (round) => (last === undefined ? null : ownFindingsNote(last, round)));
  const hasFailed = checked !== null && isFailing(checked.round.handoff);
  return hasFailed ? toldOfMovedWork(events, 'check', step) : step;
}

function hasPassedSinceLastChange(events: Events, checked: PlacedRound | null): boolean {
  return checked !== null && checked.at > lastChangeAt(events) && !isFailing(checked.round.handoff);
}

// What stopped the card after the Check can have been put right on main.
function landStep(events: Events): Step {
  const stop = { at: lastStopAt(events) };
  const hasStopped = isLater(stop, lastRound(events, 'check', 'card'));
  return { kind: hasStopped && !isBaseMergedAfter(events, stop.at) ? 'merge-base' : 'land' };
}

function cardStep(events: Events, role: CardRole, noteFor: NoteForRound): RoleStep {
  const round = nextRoundNumber(events, role, 'card');
  const choice = { model: roleModel(role), reason: MODEL_REASONS[role] };
  return { kind: 'run', role, task: 'card', round, ...choice, note: noteFor(round), ...FIRST_SESSION };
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

function taskEngineer({ model: planned, reason }: PlanTask): (round: number) => ModelChoice {
  return (round) => ({
    model: engineerModel(planned, round),
    reason: round === 1 ? reason : strongerThanLastRound(round, engineerModel(planned, round - 1)),
  });
}

function cardEngineer(plan: readonly PlanTask[]): (round: number) => ModelChoice {
  return (round) => ({
    model: cardFixModel(plan, round),
    reason:
      round === 1
        ? strongerThan('the strongest Engineer in the plan', strongestModel(plan))
        : strongerThanLastRound(round, cardFixModel(plan, round - 1)),
  });
}

function strongerThanLastRound(round: number, model: Model): string {
  return strongerThan(`the Engineer of round ${round - 1}`, model);
}

function strongerThan(who: string, model: Model): string {
  return reviewerModel(model) === model
    ? `${who} was on ${model}, and no model is stronger`
    : `one step stronger than ${who}, who was on ${model}`;
}
