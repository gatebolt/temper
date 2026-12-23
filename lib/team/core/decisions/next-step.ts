import type { PlanTask } from '../plan.ts';
import type { DoneHandoff, Model, Note, Role, TaskRef } from '../types.ts';
import { reviewerModel, roleModel } from './models.ts';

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
export type Step = RoleStep | { kind: 'merge-base' } | { kind: 'clear-scratch' } | { kind: 'land' };

type CardRole = 'architect' | 'tech-lead' | 'tech-writer' | 'qa' | 'check';
type Stage = (progress: Progress) => Step | null;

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

const STAGES: readonly Stage[] = [
  (progress) => cardStep(progress, 'architect'),
  (progress) => cardStep(progress, 'tech-lead'),
  buildTasks,
  (progress) => cardStep(progress, 'tech-writer'),
  ({ baseMerged }) => (baseMerged ? null : { kind: 'merge-base' }),
  (progress) => cardStep(progress, 'qa', QA_NOTE),
  ({ scratchCleared }) => (scratchCleared ? null : { kind: 'clear-scratch' }),
  (progress) => cardStep(progress, 'check'),
];

export function nextStep(progress: Progress): Step {
  for (const stage of STAGES) {
    const step = stage(progress);
    if (step !== null) return step;
  }
  return { kind: 'land' };
}

function cardStep(progress: Progress, role: CardRole, note: Note | null = null): RoleStep | null {
  if (acceptedRound(progress, role, 'card') !== undefined) return null;
  return { kind: 'run', role, task: 'card', model: roleModel(role), reason: MODEL_REASONS[role], note, reviewed: null };
}

function buildTasks(progress: Progress): RoleStep | null {
  if (progress.plan === null) throw new Error('the Tech lead has finished, but there is no plan');
  for (const task of progress.plan) {
    const built = acceptedRound(progress, 'engineer', task.n);
    if (built === undefined) return engineerStep(task);
    if (acceptedRound(progress, 'reviewer', task.n) === undefined) return reviewerStep(task, built);
  }
  return null;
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
