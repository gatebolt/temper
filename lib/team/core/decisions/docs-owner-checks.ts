import { DOCS_SECTION, idsOf } from '../docs-criteria.ts';
import type { Plan, PlanTask } from '../plan.ts';
import { isQuestionAboutCard } from '../roles/answer.ts';
import type { DocsCriterion, Note } from '../types.ts';
import { droppedTasks, finishedTasks, type Progress } from './history.ts';
import { isAddedForUnplannedPiece, type PlannedPieces } from './split-checks.ts';

// `known` are the criteria that the plan may name, and `progress` is from before the plan. Without `pieces` the card is
// not split.
type Against = { known: readonly string[]; note: Note | null; pieces: PlannedPieces | null; progress: Progress };

// One problem at most for each criterion: the one that also settles the others once it is put right.
export function docsOwnerProblems(after: Plan, against: Against): string[] {
  return idsOf(after.docsCriteria)
    .filter((id) => against.known.includes(id))
    .flatMap((id) => ownerProblem(id, after, against) ?? []);
}

function ownerProblem(id: string, after: Plan, { note, pieces, progress }: Against): string | null {
  const before = progress.plan?.docsCriteria ?? [];
  // The Tech writer would be next, and the role that asked would never get its answer.
  if (isQuestionAboutCard(note) && !idsOf(before).includes(id)) {
    return `${id} is new for the Tech writer, but the question is about the whole card: leave the plan as it is, and put the work in your answer`;
  }
  if (pieces !== null && isAddedForUnplannedPiece(linesOf(id, after.docsCriteria), before, pieces)) {
    return `for the Tech writer: ${id} is of a piece that is not planned yet`;
  }
  return taskOwnerProblem(id, after.tasks, progress);
}

function linesOf(id: string, docsCriteria: readonly DocsCriterion[]): DocsCriterion[] {
  return docsCriteria.filter((criterion) => criterion.id === id);
}

function taskOwnerProblem(id: string, after: readonly PlanTask[], progress: Progress): string | null {
  const namesIt = ({ criteria }: PlanTask) => criteria.includes(id);
  // As they were before the plan, since it must keep them so.
  const finished = finishedTasks(progress);
  const finishedOwner = finished.find(namesIt);
  if (finishedOwner !== undefined) {
    return `${id} is in task ${finishedOwner.n}, which is finished, so take it out of "${DOCS_SECTION}"`;
  }
  // Nobody builds a dropped task, and the plan must keep it as it is.
  const settled = new Set([...finished.map(({ n }) => n), ...droppedTasks(progress.events)]);
  const owners = after.filter((task) => !settled.has(task.n) && namesIt(task));
  if (owners.length === 0) return null;
  return `${id} is given to ${owners.map(({ n }) => `task ${n}`).join(' and ')} and to the Tech writer: keep one`;
}
