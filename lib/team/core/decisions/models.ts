import type { Model, Role } from '../types.ts';

export type CardRole = Extract<Role, 'architect' | 'tech-lead' | 'tech-writer' | 'qa' | 'check'>;

const ROLE_MODELS: Record<CardRole, Model> = {
  architect: 'Opus',
  'tech-lead': 'Opus',
  'tech-writer': 'Sonnet',
  qa: 'Sonnet',
  check: 'Sonnet',
};

const ONE_STEP_STRONGER: Record<Model, Model> = { Haiku: 'Sonnet', Sonnet: 'Opus', Opus: 'Opus' };

export function roleModel(role: CardRole): Model {
  return ROLE_MODELS[role];
}

export function reviewerModel(engineer: Model): Model {
  return ONE_STEP_STRONGER[engineer];
}
