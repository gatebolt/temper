import type { Model, Role } from '../types.ts';

const ROLE_MODELS: Record<Exclude<Role, 'engineer' | 'reviewer'>, Model> = {
  researcher: 'Sonnet',
  architect: 'Opus',
  'tech-lead': 'Opus',
  'tech-writer': 'Sonnet',
  qa: 'Sonnet',
  check: 'Sonnet',
  investigator: 'Sonnet',
};

const ONE_STEP_STRONGER: Record<Model, Model> = { Haiku: 'Sonnet', Sonnet: 'Opus', Opus: 'Opus' };

export function roleModel(role: Exclude<Role, 'engineer' | 'reviewer'>): Model {
  return ROLE_MODELS[role];
}

export function reviewerModel(engineer: Model): Model {
  return ONE_STEP_STRONGER[engineer];
}
