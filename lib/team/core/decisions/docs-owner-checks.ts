import { DOCS_SECTION, idsOf } from '../docs-criteria.ts';
import { LEAVE_PLAN, type Plan, type PlanTask } from '../plan.ts';
import { isQuestionAboutCard } from '../roles/answer.ts';
import type { DocsCriterion, Note } from '../types.ts';
import { finishedTasks, type Progress } from './history.ts';
import { tasksThatOwn, type PlannedPieces } from './pieces.ts';
import { isAddedForUnplannedPiece } from './split-checks.ts';

// `known` are the criteria that the plan may name, and `progress` is from before the plan. Without `pieces` the card is
// not split. A split that is wrong does not show which pieces are planned.
type Against = {
  known: readonly string[];
  note: Note | null;
  pieces: PlannedPieces | null;
  isSplitWrong: boolean;
  progress: Progress;
};

// One problem at most for each criterion: the one that also settles the others once it is put right.
export function docsOwnerProblems(after: Plan, against: Against): string[] {
  return idsOf(after.docsCriteria)
    .filter((id) => against.known.includes(id))
    .flatMap((id) => ownerProblem(id, after, against) ?? []);
}

function ownerProblem(id: string, after: Plan, { note, pieces, isSplitWrong, progress }: Against): string | null {
  const before = progress.plan?.docsCriteria ?? [];
  // The Tech writer would be next, and the role that asked would never get its answer.
  if (isQuestionAboutCard(note) && !idsOf(before).includes(id)) {
    return `${id} is new for the Tech writer, but ${LEAVE_PLAN}`;
  }
  if (pieces !== null && !isSplitWrong && isAddedForUnplannedPiece(linesOf(id, after.docsCriteria), before, pieces)) {
    return `for the Tech writer: ${id} is of a piece that is not planned yet`;
  }
  // As they were before the plan, since it must keep them so.
  const finished = finishedTasks(progress);
  const others = after.tasks.filter(({ n }) => !finished.some((task) => task.n === n));
  return taskOwnerProblem(id, tasksThatOwn(finished, pieces), tasksThatOwn(others, pieces));
}

function linesOf(id: string, docsCriteria: readonly DocsCriterion[]): DocsCriterion[] {
  return docsCriteria.filter((criterion) => criterion.id === id);
}

function taskOwnerProblem(id: string, finished: readonly PlanTask[], others: readonly PlanTask[]): string | null {
  const namesIt = ({ criteria }: PlanTask) => criteria.includes(id);
  const finishedOwner = finished.find(namesIt);
  if (finishedOwner !== undefined) {
    return `${id} is in task ${finishedOwner.n}, which is finished, so take it out of "${DOCS_SECTION}"`;
  }
  const owners = others.filter(namesIt).map(({ n }) => `task ${n}`);
  return owners.length === 0 ? null : `${id} is given to ${owners.join(' and ')} and to the Tech writer: keep one`;
}
