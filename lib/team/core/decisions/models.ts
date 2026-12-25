import type { PlanTask } from '../plan.ts';
import type { Model, Role } from '../types.ts';

export type CardRole = Extract<Role, 'researcher' | 'architect' | 'tech-lead' | 'tech-writer' | 'qa' | 'check'>;

const ROLE_MODELS: Record<CardRole, Model> = {
  researcher: 'Sonnet',
  architect: 'Opus',
  'tech-lead': 'Opus',
  'tech-writer': 'Sonnet',
  qa: 'Sonnet',
  check: 'Sonnet',
};

const WEAKEST_FIRST: readonly Model[] = ['Haiku', 'Sonnet', 'Opus'];

export function roleModel(role: CardRole): Model {
  return ROLE_MODELS[role];
}

export function engineerModel(planned: Model, round: number): Model {
  return stronger(planned, round - 1);
}

export function cardFixModel(plan: readonly PlanTask[], round: number): Model {
  return stronger(strongestModel(plan), round);
}

export function reviewerModel(engineer: Model): Model {
  return stronger(engineer, 1);
}

export function strongestModel(plan: readonly PlanTask[]): Model {
  const strongest = WEAKEST_FIRST.findLast((model) => plan.some((task) => task.model === model));
  if (strongest === undefined) throw new Error('the plan has no tasks');
  return strongest;
}

function stronger(model: Model, steps: number): Model {
  const strongest = WEAKEST_FIRST.length - 1;
  return WEAKEST_FIRST[Math.min(WEAKEST_FIRST.indexOf(model) + steps, strongest)];
}
