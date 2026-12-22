import { MODELS, type Model, type Role } from '../types.ts';

export const ROLE_MODEL: Record<Exclude<Role, 'engineer' | 'reviewer'>, Model> = {
  researcher: 'Sonnet',
  architect: 'Opus',
  'tech-lead': 'Opus',
  'tech-writer': 'Sonnet',
  qa: 'Sonnet',
  check: 'Sonnet',
  investigator: 'Sonnet',
};

export const CARD_FIX_MODEL: Model = 'Sonnet';

export function engineerModel(planned: Model, round: number): Model {
  return stepUp(planned, round - 1);
}

export function reviewerModel(engineer: Model): Model {
  return stepUp(engineer, 1);
}

function stepUp(from: Model, steps: number): Model {
  const strongest = MODELS.length - 1;
  return MODELS[Math.min(MODELS.indexOf(from) + steps, strongest)];
}
