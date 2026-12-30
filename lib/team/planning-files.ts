import type { CardOnTeam, CardWorktree } from './card-types.ts';
import { designPath, planPath } from './core/card-files.ts';
import { builtAsIn } from './core/decisions/built-as.ts';
import {
  droppedTasks,
  finishedTasks,
  lastExpertChange,
  startedTasks,
  type Progress,
} from './core/decisions/history.ts';
import { criteriaOfPlan, piecesIn } from './core/decisions/pieces.ts';
import type { RoleStep } from './core/decisions/role-step.ts';
import { piecesPlannedBy, pieceTasksProblem, splitProblem } from './core/decisions/split-checks.ts';
import { readDesign, type DesignFile } from './core/design.ts';
import {
  addedTask,
  changedDroppedTask,
  changedFinishedTask,
  droppedStartedTask,
  finishedTaskOutsideDesign,
  readPlan,
  renumberedStartedTask,
  splitTaskProblem,
  type Plan,
  type PlanTask,
} from './core/plan.ts';
import { isAboutPlace, isAnswered, isQuestionAboutCard } from './core/roles/answer.ts';
import { splitOf } from './core/roles/tech-lead.ts';
import { ROLE_NAMES, type DoneHandoff, type Note, type Refusal, type Role } from './core/types.ts';
import type { Round } from './round.ts';

type PlanningFile = { key: 'design' | 'plan'; owner: Role; file: string };
type KnownText = { commit: string; when: string; mayChange: boolean };
export type PlanningRead = { designFiles?: string[]; plan?: Plan };

const COMMIT_IT = 'commit it with git add -f';

// The next role reads the plan and the design on disk, so after a decision, an answer, the plan of a piece or a
// round about comments both must be what temper knows.
export function planningFilesProblem(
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

export function readPlanning(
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
): Plan | Refusal {
  const made = piecesIn(handoff);
  const cannotSplit = made === null ? null : splitProblem(made, { criteria: card.criteria, progress });
  if (cannotSplit !== null) return { refused: cannotSplit };
  const pieces = piecesPlannedBy(handoff, note, progress);
  const criteria = criteriaOfPlan(progress, card.criteria);
  const mustCover = pieces === null ? criteria : [];
  const cardType = builtAsIn(progress.events).type;
  return readCommitted(worktree, planPath(card.slug), (text) => {
    const plan = readPlan(text, { cardType, designFiles: card.designFiles, criteria, mustCover });
    if ('refused' in plan) return plan;
    const { tasks } = plan;
    const problem =
      changedPlanProblem(tasks, note, handoff, progress) ?? (pieces === null ? null : pieceTasksProblem(tasks, pieces));
    return unlessProblem(plan, problem);
  });
}

function changedPlanProblem(
  tasks: readonly PlanTask[],
  note: Note | null,
  { fields }: DoneHandoff,
  progress: Progress,
): string | null {
  const started = startedTasks(progress);
  const before = progress.plan?.tasks ?? [];
  const split = splitOf(note, fields);
  return (
    changedFinishedTask(finishedTasks(progress), tasks) ??
    changedDroppedTask(droppedTasks(progress.events), before, tasks) ??
    droppedStartedTask(started, tasks) ??
    renumberedStartedTask(started, tasks) ??
    (isQuestionAboutCard(note) ? addedTask(before, tasks) : null) ??
    (split === null ? null : splitTaskProblem(before, tasks, split))
  );
}

function unlessProblem<T extends object>(read: T, problem: string | null): T | Refusal {
  return problem === null ? read : { refused: problem };
}

function readCommitted<T extends object>(
  worktree: CardWorktree,
  file: string,
  parse: (text: string) => T | Refusal,
): T | Refusal {
  const text = worktree.read(file);
  const parsed = text === null ? { refused: `it is not committed: ${COMMIT_IT}` } : parse(text);
  return 'refused' in parsed ? { refused: `${file}: ${parsed.refused}` } : parsed;
}
