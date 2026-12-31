import type { Plan, PlanTask } from '../plan.ts';
import { NOTHING_TO_FIX, OUTSIDE_DESIGN } from '../roles/engineer.ts';
import { blockingIn } from '../roles/field-checks.ts';
import { qaFailures } from '../roles/qa.ts';
import { DIFFERENTLY } from '../roles/tech-lead.ts';
import type {
  CardType,
  DoneHandoff,
  FailedTry,
  HandoffName,
  Model,
  PrComment,
  QuestionHandoff,
  Role,
  TaskRef,
} from '../types.ts';

export type Worker = Pick<HandoffName, 'role' | 'task' | 'round'>;
export type AcceptedRound = { handoff: DoneHandoff; startCommit: string; endCommit: string };
export type LandingFailure =
  | { reason: 'land-failed'; detail: string }
  | { reason: 'ci-failed'; commit: string; checks: [string, ...string[]]; log: string }
  | { reason: 'conflict'; files: [string, ...string[]] };
export type CommitRange = { from: string; to: string };
type RoundEvent = { kind: 'round' } & AcceptedRound;
// The Check found a gate that fails, and nobody knows that the card broke it.
type GateInDoubt = { kind: 'gate-in-doubt' } & AcceptedRound;
type LandingFailed = { kind: 'landing-failed'; failure: LandingFailure };
// With how many answers the round had before it, which gives its place among them.
export type PlacedTry = FailedTry & { answersBefore: number };
export type RoundSoFar = {
  startCommit: string;
  sessions: readonly string[]; // oldest first; none when temper knows none
  failedTries: readonly PlacedTry[];
  // As at the start of the round: an answer can change the plan, which chooses the model.
  model: Model;
  reason: string;
};
export type MemoryFull = {
  kind: 'memory-full';
  worker: Worker;
  soFar: RoundSoFar;
  tip: string; // once its unfinished files were saved
  tokens: number | null; // null: not known
  next: 'split' | 'fresh'; // the Tech lead splits the task, or a fresh session of the role goes on
};
// The user moved the sub-ticket of a piece. `wasBeingPlanned`: the Tech lead was planning that piece.
export type PieceMoved = {
  kind: 'piece-moved';
  ticket: string;
  to: 'left-out' | 'held' | 'back';
  wasBeingPlanned: boolean;
};
// temper let go of the unfinished tasks of a piece. `undone` goes from the start of that work to the commit that took it
// out, and is null when there was none.
export type PieceDropped = {
  kind: 'piece-dropped';
  ticket: string;
  tasks: readonly number[];
  undone: CommitRange | null;
};
// What temper builds a card as, from its type and its `docs-only` label when the build began.
export type BuiltAs = { type: Exclude<CardType, 'spike'>; docsOnly: boolean };
// A card without this event is a Story.
export type BuiltAsEvent = { kind: 'built-as'; type: Exclude<BuiltAs['type'], 'story'>; docsOnly: boolean };
// What the card itself says, before anybody has worked on it. The second kind: it is the second try at a bug.
export type StartEvent = BuiltAsEvent | { kind: 'fix-did-not-help' };
export type CardEvent =
  | StartEvent
  | RoundEvent
  | GateInDoubt
  | LandingFailed
  // `intoRound` is what the merge brought while a round was open.
  | { kind: 'base-merged'; intoRound?: CommitRange }
  | { kind: 'scratch-cleared' }
  | { kind: 'ready-to-merge' }
  // Only ever on a finished card.
  | { kind: 'commented'; comments: readonly [PrComment, ...PrComment[]] }
  | { kind: 'asked'; handoff: QuestionHandoff; soFar: RoundSoFar; endCommit: string }
  // An expert's answer, never a decision.
  | ({ kind: 'answered' } & AcceptedRound)
  | { kind: 'stopped'; soFar: RoundSoFar | null }
  | MemoryFull
  // The sub-tickets of a split card, in the order of its pieces.
  | { kind: 'split-made'; tickets: readonly string[] }
  | PieceMoved
  | PieceDropped
  | { kind: 'user-answered'; answer: string; comments: readonly string[] } // the ids of the comments
  | { kind: 'retried' }
  | { kind: 'claude-back' } // after a limit or an outage that temper waited out
  | { kind: 'place-unclear'; what: string } // temper asks the Architect to look
  // Code that others committed while the card was stopped.
  | ({ kind: 'others-committed' } & CommitRange);
export type PieceBack = PieceMoved & { to: 'back' };
// What sends a finished card back to the team.
export type WorkForTeam = Extract<CardEvent, { kind: 'landing-failed' | 'commented' }> | PieceBack;
export type Progress = { plan: Plan | null; events: readonly CardEvent[] };

// `at` is the place in the card's events, so that a higher one is later.
export type PlacedRound = { at: number; round: AcceptedRound };
export type FailedWork = RoundEvent | LandingFailed;
export type PlacedFailure = { at: number; event: FailedWork };
// The ids of the criteria that were the Tech writer's in the QA round at that place in the events.
export type OfTechWriter = (testedAt: number) => readonly string[];

export function roundsOf(events: readonly CardEvent[], role: Role, task: TaskRef): PlacedRound[] {
  return events.flatMap((event, at) =>
    event.kind === 'round' && event.handoff.role === role && event.handoff.task === task ? [{ at, round: event }] : [],
  );
}

export function nextRoundNumber(events: readonly CardEvent[], role: Role, task: TaskRef): number {
  const others = events.filter(
    (event) =>
      (event.kind === 'answered' || event.kind === 'gate-in-doubt') &&
      event.handoff.role === role &&
      event.handoff.task === task,
  );
  return roundsOf(events, role, task).length + others.length + 1;
}

export function lastRound(events: readonly CardEvent[], role: Role, task: TaskRef): PlacedRound | null {
  return roundsOf(events, role, task).at(-1) ?? null;
}

// Null once the Check has ended a round after it.
export function openDoubt(events: readonly CardEvent[]): PlacedRound | null {
  const doubts = events.flatMap((event, at) => (event.kind === 'gate-in-doubt' ? [{ at, round: event }] : []));
  const newest = doubts.at(-1) ?? null;
  return isLater(newest, lastRound(events, 'check', 'card')) ? newest : null;
}

export function blamedOnCard({ plan, events }: Progress): Progress {
  const last = events.at(-1);
  if (last?.kind !== 'gate-in-doubt') throw new Error('no gate is in doubt, so none can be blamed on the card');
  return { plan, events: [...events.slice(0, -1), { ...last, kind: 'round' }] };
}

export function isLater(one: { at: number } | null, other: { at: number } | null): boolean {
  return one !== null && (other === null || one.at > other.at);
}

export function isFailing({ findings, fields }: DoneHandoff): boolean {
  return blockingIn(findings).length > 0 || fields.result === 'fail';
}

export function isFailure(event: CardEvent): event is FailedWork {
  return event.kind === 'landing-failed' || (event.kind === 'round' && isFailing(event.handoff));
}

// Never the design or the plan of the card, which have no answer.
export function isDecision({ role, fields }: DoneHandoff): boolean {
  return (role === 'architect' || role === 'tech-lead') && fields.answer !== undefined;
}

// At the fix that did not help, before the card has a plan.
export const isLookAtFix = ({ role, fields }: DoneHandoff): boolean =>
  role === 'tech-lead' && fields[DIFFERENTLY.key] !== undefined;

export function hasDoneCardStep(events: readonly CardEvent[], role: 'architect' | 'tech-lead'): boolean {
  return roundsOf(events, role, 'card').some(({ round }) => !isDecision(round.handoff) && !isLookAtFix(round.handoff));
}

// A decision is about the failure right before it, so one that comes after another failure is not about this one.
// A fix that is sent up can bring a second decision on the same failure.
export function newestDecisionAfter(events: readonly CardEvent[], failedAt: number): PlacedRound | null {
  return roundsUntilNextFailure(events, failedAt).findLast(({ round }) => isDecision(round.handoff)) ?? null;
}

export function roundsUntilNextFailure(events: readonly CardEvent[], failedAt: number): PlacedRound[] {
  const next = events.findIndex((event, at) => at > failedAt && isFailure(event));
  return events
    .slice(0, next === -1 ? events.length : next)
    .flatMap((event, at) => (at > failedAt && event.kind === 'round' ? [{ at, round: event }] : []));
}

// The commit of the newest answer that changed the design or the plan since that role asked in that round.
export function lastExpertChange(
  events: readonly CardEvent[],
  { role, task, round }: Worker,
  changed: 'design' | 'plan',
): string | null {
  const askedAt = events.findIndex(
    (event) =>
      event.kind === 'asked' &&
      event.handoff.role === role &&
      event.handoff.task === task &&
      event.handoff.round === round,
  );
  if (askedAt === -1) return null;
  const answers = events.slice(askedAt).flatMap((event) => (event.kind === 'answered' ? [event] : []));
  return answers.findLast(({ handoff }) => handoff.fields[changed] !== undefined)?.endCommit ?? null;
}

// Those made during the round that began at that commit, by people or by a merge of the base. Both happen only while no
// role is at work, so a round that never paused has none.
export function commitsOfOthers(events: readonly CardEvent[], startCommit: string): CommitRange[] {
  const pausedAt = events.findIndex((event) => pausedRound(event)?.startCommit === startCommit);
  if (pausedAt === -1) return [];
  return events.slice(pausedAt).flatMap((event) => {
    if (event.kind === 'base-merged') return event.intoRound ?? [];
    return event.kind === 'others-committed' ? event : [];
  });
}

export function pausedRound(event: CardEvent): RoundSoFar | null {
  switch (event.kind) {
    case 'asked':
    case 'stopped':
    case 'memory-full':
      return event.soFar;
    default:
      return null;
  }
}

// The role that the event names. A stop names none.
export function workerIn(event: CardEvent): Worker | null {
  if ('handoff' in event) return event.handoff;
  return event.kind === 'memory-full' ? event.worker : null;
}

export function startedTasks({ plan, events }: Progress): PlanTask[] {
  return (plan?.tasks ?? []).filter(({ n }) => isStarted(events, n));
}

export function isStarted(events: readonly CardEvent[], task: number): boolean {
  return lastRound(events, 'engineer', task) !== null || hasEngineerPaused(events, task);
}

function hasEngineerPaused(events: readonly CardEvent[], task: TaskRef): boolean {
  return events.map(workerThatPaused).some((worker) => worker?.role === 'engineer' && worker.task === task);
}

function workerThatPaused(event: CardEvent): Worker | null {
  if (event.kind === 'memory-full') return event.worker;
  return event.kind === 'asked' ? event.handoff : null;
}

export function finishedTasks({ plan, events }: Progress): PlanTask[] {
  return (plan?.tasks ?? []).filter(({ n }) => {
    const reviewed = lastRound(events, 'reviewer', n);
    return reviewed !== null && !isFailing(reviewed.round.handoff);
  });
}

// Nobody builds these any more, and the plan keeps them, so that no number is used twice.
export function droppedTasks(events: readonly CardEvent[]): ReadonlySet<number> {
  return new Set(events.flatMap((event) => (event.kind === 'piece-dropped' ? event.tasks : [])));
}

export function changedNothing({ handoff }: AcceptedRound): boolean {
  return handoff.fields[NOTHING_TO_FIX.key] !== undefined || isSentUp({ handoff });
}

export function isSentUp({ handoff }: Pick<AcceptedRound, 'handoff'>): boolean {
  return handoff.fields[OUTSIDE_DESIGN.key] !== undefined;
}

export function lastFailureToFix(
  events: readonly CardEvent[],
  task: TaskRef,
  ofTechWriter: OfTechWriter,
): PlacedFailure | null {
  const failures = events.flatMap((event, at) =>
    isFailureToFix(event, task, () => ofTechWriter(at)) ? [{ at, event }] : [],
  );
  return failures.at(-1) ?? null;
}

function isFailureToFix(event: CardEvent, task: TaskRef, ofTechWriter: () => readonly string[]): event is FailedWork {
  if (event.kind === 'landing-failed') return task === 'card';
  if (event.kind !== 'round' || event.handoff.task !== task) return false;
  const { handoff } = event;
  return handoff.role === 'qa' ? qaFailures(handoff, ofTechWriter()).product.length > 0 : isFailing(handoff);
}

// The Engineer's rounds since the last clean review: an older fix is reviewed already.
export function roundsToReview(events: readonly CardEvent[], task: TaskRef): AcceptedRound[] {
  const lastClean = roundsOf(events, 'reviewer', task).findLast(({ round }) => !isFailing(round.handoff)) ?? null;
  return roundsOf(events, 'engineer', task)
    .filter((built) => isLater(built, lastClean) && !changedNothing(built.round))
    .map(({ round }) => round);
}

export function lastChangeAt(events: readonly CardEvent[]): number {
  return Math.max(events.findLastIndex(isChangeByRole), ...changesByOthers(events));
}

function isChangeByRole(event: CardEvent): boolean {
  if (event.kind !== 'round') return false;
  const { role } = event.handoff;
  return role === 'tech-writer' || (role === 'engineer' && !changedNothing(event));
}

// The role whose round was paused goes on with its own work and its answers first. So what others committed during that
// round counts from its end, and not before.
function changesByOthers(events: readonly CardEvent[]): number[] {
  return events.flatMap(({ kind }, at) => {
    if (kind !== 'others-committed') return [];
    return isRoundPausedAt(events, at) ? events.findIndex((event, later) => later > at && endsRound(event)) : at;
  });
}

function isRoundPausedAt(events: readonly CardEvent[], at: number): boolean {
  const before = events.slice(0, at);
  return before.slice(before.findLastIndex(endsRound) + 1).some((event) => pausedRound(event) !== null);
}

function endsRound({ kind }: CardEvent): boolean {
  return kind === 'round' || kind === 'gate-in-doubt' || kind === 'landing-failed';
}

export function isBaseMergedAfter(events: readonly CardEvent[], at: number): boolean {
  return events.findLastIndex(({ kind }) => kind === 'base-merged') > at;
}

// A wait for Claude, which temper ends by itself, is no stop of the card.
export function lastStopAt(events: readonly CardEvent[]): number {
  return events.findLastIndex(({ kind }, at) => kind === 'stopped' && events[at + 1]?.kind !== 'claude-back');
}

export function hasStoppedSinceMerge(events: readonly CardEvent[]): boolean {
  const stoppedAt = lastStopAt(events);
  return stoppedAt !== -1 && !isBaseMergedAfter(events, stoppedAt);
}

// The Check itself runs after the clear-out, and landing takes its report out.
export function isScratchClearedForCheck(events: readonly CardEvent[]): boolean {
  return events.findLastIndex(({ kind }) => kind === 'scratch-cleared') > events.findLastIndex(leavesNotes);
}

function leavesNotes(event: CardEvent): boolean {
  if (event.kind === 'round') return event.handoff.role !== 'check';
  return event.kind === 'asked' || event.kind === 'answered';
}
