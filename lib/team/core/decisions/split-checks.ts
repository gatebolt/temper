import { idsOf, isSameAs } from '../docs-criteria.ts';
import { nobodyCovers, refusedFor, type Plan, type PlanTask } from '../plan.ts';
import { MOST_POINTS, type SplitPiece } from '../split.ts';
import type { DocsCriterion, DoneHandoff, Note, Refusal } from '../types.ts';
import { droppedTasks, finishedTasks, startedTasks, type Progress } from './history.ts';
import {
  criteriaOfSplit,
  hasWholeCardWorkStarted,
  isWithin,
  piecesIn,
  plannedPieces,
  splitIn,
  type CardSplit,
} from './pieces.ts';

const TOO_FEW_PIECES = 'split: a card is split into two pieces or more';

type Before = { criteria: readonly string[]; progress: Progress };
export type PlannedPieces = { split: CardSplit; planned: readonly SplitPiece[]; progress: Progress };

// `criteria` are those on the card, and `progress` is from before the split.
export function splitProblems(pieces: readonly SplitPiece[], before: Before): string[] {
  if (pieces.length === 0) return [TOO_FEW_PIECES];
  const hasTooFew = pieces.length === 1;
  return [
    ...(hasTooFew ? [TOO_FEW_PIECES] : []),
    ...sizeProblems(pieces),
    ...criterionProblems(pieces, before),
    ...(hasTooFew ? [] : leftOutProblems(pieces, before)),
    ...startedTaskProblems(pieces, before),
  ];
}

function sizeProblems(pieces: readonly SplitPiece[]): string[] {
  return pieces
    .filter(({ points }) => points > MOST_POINTS)
    .map(({ name, points }) => `split: the piece ${name} has ${points} points, and a piece has ${MOST_POINTS} at most`);
}

// One problem for each criterion: the one that also settles the others once it is put right.
function criterionProblems(pieces: readonly SplitPiece[], { criteria, progress }: Before): string[] {
  const inPieces = pieces.flatMap((piece) => piece.criteria);
  const finished = finishedCriteria(progress);
  return [...new Set(inPieces)].flatMap((id) => {
    if (!criteria.includes(id)) return [`split: ${id} is not a criterion on the card`];
    if (finished.has(id)) return [`split: ${id} is finished already, so it goes in no piece`];
    const isThereTwice = inPieces.indexOf(id) !== inPieces.lastIndexOf(id);
    return isThereTwice ? [`split: ${id} is there twice, and each criterion is in one piece`] : [];
  });
}

// What a started task covers must be in the first piece, and its own problem says so.
function leftOutProblems(pieces: readonly SplitPiece[], before: Before): string[] {
  const finished = finishedCriteria(before.progress);
  const placed = [...pieces, ...tasksBeingBuilt(before.progress)].flatMap(({ criteria }) => criteria);
  const left = before.criteria.filter((id) => !finished.has(id) && !placed.includes(id));
  if (left.length === 0) return [];
  return [`split: ${left.join(', ')} ${left.length === 1 ? 'is' : 'are'} not finished and in no piece`];
}

// Finished once every task that covers it is.
function finishedCriteria(progress: Progress): Set<string> {
  const finished = finishedTasks(progress);
  const open = new Set((progress.plan?.tasks ?? []).filter((task) => !finished.includes(task)).flatMap(criteriaOfTask));
  return new Set(finished.flatMap(criteriaOfTask).filter((id) => !open.has(id)));
}

const criteriaOfTask = ({ criteria }: PlanTask): string[] => criteria;

function startedTaskProblems([first]: readonly SplitPiece[], { criteria, progress }: Before): string[] {
  return tasksBeingBuilt(progress).flatMap((task) => {
    const outside = task.criteria.filter((id) => criteria.includes(id) && !first.criteria.includes(id));
    if (outside.length === 0) return [];
    return [`split: task ${task.n} has been started, so the first piece must have ${outside.join(', ')} too`];
  });
}

function tasksBeingBuilt(progress: Progress): PlanTask[] {
  const finished = finishedTasks(progress);
  return startedTasks(progress).filter((task) => !finished.includes(task));
}

// What is wrong with the split is about the report, so beside it each problem of the plan names the plan.
export function refusedPlan(file: string, ofSplit: readonly string[], problems: readonly string[]): Refusal {
  if (ofSplit.length > 0) return refusedFor([...ofSplit, ...problems.map((problem) => `${file}: ${problem}`)]);
  return { refused: `${file}: ${refusedFor(problems).refused}` };
}

// A criterion that nobody knows is a problem of the plan already, so a task is judged by its other ones.
export function pieceTasksProblems({ tasks, docsCriteria }: Plan, pieces: PlannedPieces): string[] {
  const dropped = droppedTasks(pieces.progress.events);
  const known = criteriaOfSplit(pieces.progress, pieces.split);
  const after = tasks
    .filter(({ n }) => !dropped.has(n))
    .map((task) => ({ ...task, criteria: task.criteria.filter((id) => known.includes(id)) }));
  const mixed = mixedTasks(after, pieces);
  return [
    ...mixed.map(mixedTaskProblem),
    ...uncoveredPieceProblems(after, [...mixed.flatMap(criteriaOfTask), ...idsOf(docsCriteria)], pieces),
  ];
}

function mixedTasks(after: readonly PlanTask[], { split, planned, progress }: PlannedPieces): PlanTask[] {
  if (hasWholeCardWorkStarted(progress.events, split)) return [];
  const finished = numbersOf(finishedTasks(progress));
  const isInOnePiece = ({ criteria }: PlanTask) =>
    planned.some((piece) => isWithin(criteria, piece)) || !criteria.some((id) => isInPiece(id, split));
  return after.filter((task) => !finished.has(task.n) && !isInOnePiece(task));
}

function mixedTaskProblem({ n, criteria }: PlanTask): string {
  return `task ${n}: its criteria ${criteria.join(', ')} must all be of one piece that is planned by now`;
}

// `elsewhere` are those of the Tech writer and those of a mixed task, which is a problem already.
function uncoveredPieceProblems(
  after: readonly PlanTask[],
  elsewhere: readonly string[],
  { split, planned, progress }: PlannedPieces,
): string[] {
  const { plan, events } = progress;
  const before = numbersOf(finishedTasks({ plan, events: events.slice(0, split.at) }));
  return planned.flatMap((piece) => {
    const covered = after
      .filter((task) => !before.has(task.n) && isWithin(task.criteria, piece))
      .flatMap(criteriaOfTask);
    const left = piece.criteria.filter((id) => !covered.includes(id) && !elsewhere.includes(id));
    return left.length === 0 ? [] : [nobodyCovers(`${left.join(', ')} of the piece ${piece.name}`)];
  });
}

// The lines are of one criterion. One that the plan had before may stay, also when its piece was taken out since.
export function isAddedForUnplannedPiece(
  lines: readonly DocsCriterion[],
  before: readonly DocsCriterion[],
  { split, planned }: PlannedPieces,
): boolean {
  return lines.some(
    (line) =>
      !before.some(isSameAs(line)) &&
      isInPiece(line.id, split) &&
      !planned.some(({ criteria }) => criteria.includes(line.id)),
  );
}

const numbersOf = (tasks: readonly PlanTask[]): ReadonlySet<number> => new Set(tasks.map(({ n }) => n));

// Null when the card is not split. A report with a split plans the first piece.
export function piecesPlannedBy(handoff: DoneHandoff, note: Note | null, progress: Progress): PlannedPieces | null {
  const made = piecesIn(handoff);
  if (made !== null)
    return { split: { at: progress.events.length, pieces: made }, planned: made.slice(0, 1), progress };
  const split = splitIn(progress.events);
  if (split === null) return null;
  const planned = plannedPieces(progress.events, split, { withNext: note?.reason === 'plan-piece' });
  return { split, planned, progress };
}

function isInPiece(id: string, { pieces }: CardSplit): boolean {
  return pieces.some(({ criteria }) => criteria.includes(id));
}
