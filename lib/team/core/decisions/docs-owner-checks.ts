import { DOCS_SECTION, idsOf, isSameAs } from '../docs-criteria.ts';
import type { Plan, PlanTask } from '../plan.ts';
import { isQuestionAboutCard } from '../roles/answer.ts';
import type { DocsCriterion, Note } from '../types.ts';
import { finishedTasks, type Progress } from './history.ts';
import { isInPiece, tasksThatOwn, type PlannedPieces } from './pieces.ts';

type Against = {
  nameable: readonly string[];
  note: Note | null;
  // Null when the card is not split.
  pieces: PlannedPieces | null;
  // A split that is wrong does not show which pieces are planned.
  isSplitWrong: boolean;
  progressBeforePlan: Progress;
};

// One problem for each criterion, the one whose fix settles the rest. Only new files under an answer about the card are
// each named.
export function docsOwnerProblems(after: Plan, against: Against): string[] {
  return idsOf(after.docsCriteria)
    .filter((id) => against.nameable.includes(id))
    .flatMap((id) => ownerProblems(id, after, against));
}

function ownerProblems(id: string, after: Plan, { note, pieces, isSplitWrong, progressBeforePlan }: Against): string[] {
  const before = progressBeforePlan.plan?.docsCriteria ?? [];
  const lines = linesOf(id, after.docsCriteria);
  const added = isQuestionAboutCard(note) ? newForWriter(id, lines, before) : [];
  if (added.length > 0) return added.map(newForWriterProblem);
  if (pieces !== null && !isSplitWrong && isAddedForUnplannedPiece(id, lines, before, pieces)) {
    return [`for the Tech writer: ${id} is of a piece that is not planned yet`];
  }
  // Finished tasks as they were: a plan may not change them.
  const finished = finishedTasks(progressBeforePlan);
  const others = after.tasks.filter(({ n }) => !finished.some((task) => task.n === n));
  const problem = taskOwnerProblem(id, tasksThatOwn(finished, pieces), tasksThatOwn(others, pieces));
  return problem === null ? [] : [problem];
}

// With a new criterion the Tech writer would be next, and the role that asked would never get its answer. Once the Tech
// writer has reported, nobody would tell them of a new file.
function newForWriter(id: string, lines: readonly DocsCriterion[], before: readonly DocsCriterion[]): string[] {
  if (!idsOf(before).includes(id)) return [id];
  return lines.filter((line) => !before.some(isSameAs(line))).map(({ file }) => `${id} — ${file}`);
}

function newForWriterProblem(what: string): string {
  return `${what} is new for the Tech writer, but the question is about the whole card: take it out of "${DOCS_SECTION}". If a task had it, name it there again; if not, put that work in your answer`;
}

// A line that the plan had before may stay, also when its piece was taken out since.
function isAddedForUnplannedPiece(
  id: string,
  lines: readonly DocsCriterion[],
  before: readonly DocsCriterion[],
  { split, planned }: PlannedPieces,
): boolean {
  const isUnplanned = isInPiece(id, split.pieces) && !isInPiece(id, planned);
  return isUnplanned && lines.some((line) => !before.some(isSameAs(line)));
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
