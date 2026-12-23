import type { PlanTask } from '../plan.ts';
import type { DoneHandoff, Model, Note, Role, TaskRef } from '../types.ts';
import { reviewerModel, roleModel, type CardRole } from './models.ts';

export type AcceptedRound = { handoff: DoneHandoff; startCommit: string; endCommit: string };
export type Progress = {
  plan: readonly PlanTask[] | null;
  rounds: readonly AcceptedRound[];
  baseMerged: boolean;
  scratchCleared: boolean;
};
export type RoleStep = {
  kind: 'run';
  role: Role;
  task: TaskRef;
  model: Model;
  reason: string;
  note: Note | null;
  reviewed: AcceptedRound | null;
};
// Whose turn it is, without what the step needs from the steps before it.
export type Turn = Pick<RoleStep, 'kind' | 'role' | 'task'> | TempersTurn;
export type Step = RoleStep | TempersTurn;

type TempersTurn = { kind: 'merge-base' } | { kind: 'clear-scratch' } | { kind: 'land' };
type CardTurn = { kind: 'run'; role: CardRole; task: 'card' };
type TaskTurn = { kind: 'run'; role: 'engineer' | 'reviewer'; task: number };
type TurnInOrder = CardTurn | TaskTurn | TempersTurn;

export const ONLY_ROUND = 1;

const MODEL_REASONS: Record<CardRole, string> = {
  architect: 'every later step builds on the design',
  'tech-lead': 'every task is built from the plan',
  'tech-writer': 'the code is finished, and the docs only describe it',
  qa: 'the criteria on the card say what to try',
  check: 'every task has already been reviewed',
};

const QA_NOTE: Note = {
  from: 'watcher',
  to: 'qa',
  about: { role: null, task: 'card', round: ONLY_ROUND },
  reason: 'qa-level',
  level: 1,
};

export function nextStep(progress: Progress): Step {
  const [turn] = turnsLeft(progress);
  if (turn === undefined) throw new Error('the Tech lead has finished, but there is no plan');
  if (turn.kind !== 'run') return turn;
  return turn.task === 'card' ? cardStep(turn) : taskStep(progress, turn);
}

// Null after a Tech lead who has not written the plan yet, as the plan names the next turn.
export function turnAfter(progress: Progress, turn: Turn): Turn | null {
  return turnsLeft(progress).find((left) => !isSameTurn(left, turn)) ?? null;
}

function turnsLeft(progress: Progress): TurnInOrder[] {
  return turnsInOrder(progress.plan).filter((turn) => !isDone(progress, turn));
}

function turnsInOrder(plan: Progress['plan']): TurnInOrder[] {
  const planning = [cardTurn('architect'), cardTurn('tech-lead')];
  if (plan === null) return planning;
  return [
    ...planning,
    ...plan.flatMap(turnsOfTask),
    cardTurn('tech-writer'),
    { kind: 'merge-base' },
    cardTurn('qa'),
    { kind: 'clear-scratch' },
    cardTurn('check'),
    { kind: 'land' },
  ];
}

function cardTurn(role: CardRole): CardTurn {
  return { kind: 'run', role, task: 'card' };
}

function turnsOfTask({ n }: PlanTask): TaskTurn[] {
  return [
    { kind: 'run', role: 'engineer', task: n },
    { kind: 'run', role: 'reviewer', task: n },
  ];
}

function isDone(progress: Progress, turn: TurnInOrder): boolean {
  switch (turn.kind) {
    case 'run':
      return acceptedRound(progress, turn.role, turn.task) !== undefined;
    case 'merge-base':
      return progress.baseMerged;
    case 'clear-scratch':
      return progress.scratchCleared;
    case 'land':
      return false;
  }
}

function isSameTurn(one: Turn, other: Turn): boolean {
  if (one.kind !== 'run' || other.kind !== 'run') return one.kind === other.kind;
  return one.role === other.role && one.task === other.task;
}

function cardStep({ role, task }: CardTurn): RoleStep {
  const note = role === 'qa' ? QA_NOTE : null;
  return { kind: 'run', role, task, model: roleModel(role), reason: MODEL_REASONS[role], note, reviewed: null };
}

function taskStep(progress: Progress, { role, task }: TaskTurn): RoleStep {
  const planned = progress.plan?.find(({ n }) => n === task);
  if (planned === undefined) throw new Error(`the plan has no task ${task}`);
  if (role === 'engineer') return engineerStep(planned);
  const built = acceptedRound(progress, 'engineer', task);
  if (built === undefined) throw new Error(`task ${task} has not been built, so there is nothing to review`);
  return reviewerStep(planned, built);
}

function engineerStep({ n, model, reason }: PlanTask): RoleStep {
  return { kind: 'run', role: 'engineer', task: n, model, reason, note: null, reviewed: null };
}

function reviewerStep({ n, model: engineer }: PlanTask, reviewed: AcceptedRound): RoleStep {
  const model = reviewerModel(engineer);
  const reason =
    model === engineer
      ? `the Engineer was on ${engineer}, and no model is stronger`
      : `one step stronger than the Engineer, who was on ${engineer}`;
  return { kind: 'run', role: 'reviewer', task: n, model, reason, note: null, reviewed };
}

function acceptedRound({ rounds }: Progress, role: Role, task: TaskRef): AcceptedRound | undefined {
  return rounds.find(({ handoff }) => handoff.role === role && handoff.task === task);
}
