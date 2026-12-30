import { refusedFor, type PlanTask } from '../plan.ts';
import { MOST_POINTS, type SplitPiece } from '../split.ts';
import type { DoneHandoff, Note, Refusal } from '../types.ts';
import { droppedTasks, finishedTasks, startedTasks, type Progress } from './history.ts';
import { hasWholeCardWorkStarted, isWithin, piecesIn, plannedPieces, splitIn, type CardSplit } from './pieces.ts';

type Before = { criteria: readonly string[]; progress: Progress };
type PlannedPieces = { split: CardSplit; planned: readonly SplitPiece[]; progress: Progress };

// `criteria` are those on the card, and `progress` is from before the split.
export function splitProblem(pieces: readonly SplitPiece[], before: Before): string | null {
  return sizeProblem(pieces) ?? criteriaProblem(pieces, before) ?? startedTaskProblem(pieces, before);
}

function sizeProblem(pieces: readonly SplitPiece[]): string | null {
  if (pieces.length < 2) return 'split: a card is split into two pieces or more';
  const big = pieces.find(({ points }) => points > MOST_POINTS);
  return big === undefined
    ? null
    : `split: the piece ${big.name} has ${big.points} points, and a piece has ${MOST_POINTS} at most`;
}

function criteriaProblem(pieces: readonly SplitPiece[], { criteria, progress }: Before): string | null {
  const inPieces = pieces.flatMap((piece) => piece.criteria);
  const twice = inPieces.find((id, index) => inPieces.indexOf(id) !== index);
  if (twice !== undefined) return `split: ${twice} is there twice, and each criterion is in one piece`;
  const unknown = inPieces.find((id) => !criteria.includes(id));
  if (unknown !== undefined) return `split: ${unknown} is not a criterion on the card`;
  const finished = finishedCriteria(progress);
  const again = inPieces.find((id) => finished.has(id));
  if (again !== undefined) return `split: ${again} is finished already, so it goes in no piece`;
  const left = criteria.filter((id) => !finished.has(id) && !inPieces.includes(id));
  if (left.length === 0) return null;
  return `split: ${left.join(', ')} ${left.length === 1 ? 'is' : 'are'} not finished and in no piece`;
}

// Finished once every task that covers it is.
function finishedCriteria(progress: Progress): Set<string> {
  const finished = finishedTasks(progress);
  const open = new Set((progress.plan?.tasks ?? []).filter((task) => !finished.includes(task)).flatMap(criteriaOfTask));
  return new Set(finished.flatMap(criteriaOfTask).filter((id) => !open.has(id)));
}

const criteriaOfTask = ({ criteria }: PlanTask): string[] => criteria;

function startedTaskProblem([first]: readonly SplitPiece[], { criteria, progress }: Before): string | null {
  const finished = finishedTasks(progress);
  for (const task of startedTasks(progress).filter((one) => !finished.includes(one))) {
    const outside = task.criteria.filter((id) => criteria.includes(id) && !first.criteria.includes(id));
    if (outside.length > 0) {
      return `split: task ${task.n} has been started, so the first piece must have ${outside.join(', ')} too`;
    }
  }
  return null;
}

// What is wrong with the split is about the report, so beside it each problem of the plan names the plan.
export function refusedPlan(file: string, cannotSplit: string | null, problems: readonly string[]): Refusal {
  if (cannotSplit !== null) return refusedFor([cannotSplit, ...problems.map((problem) => `${file}: ${problem}`)]);
  return { refused: `${file}: ${refusedFor(problems).refused}` };
}

export function pieceTasksProblems(tasks: readonly PlanTask[], pieces: PlannedPieces): string[] {
  const dropped = droppedTasks(pieces.progress.events);
  const after = tasks.filter(({ n }) => !dropped.has(n));
  const mixed = mixedTasks(after, pieces);
  return [...mixed.map(mixedTaskProblem), ...uncoveredPieceProblems(after, mixed, pieces)];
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

// A mixed task is a problem already, so what it names is not called uncovered as well.
function uncoveredPieceProblems(
  after: readonly PlanTask[],
  mixed: readonly PlanTask[],
  { split, planned, progress }: PlannedPieces,
): string[] {
  const { plan, events } = progress;
  const before = numbersOf(finishedTasks({ plan, events: events.slice(0, split.at) }));
  const named = mixed.flatMap(criteriaOfTask);
  return planned.flatMap((piece) => {
    const covered = after
      .filter((task) => !before.has(task.n) && isWithin(task.criteria, piece))
      .flatMap(criteriaOfTask);
    const left = piece.criteria.filter((id) => !covered.includes(id) && !named.includes(id));
    return left.length === 0 ? [] : [`no task of the piece ${piece.name} covers ${left.join(', ')}`];
  });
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
