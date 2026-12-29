import type { PlanTask } from '../plan.ts';
import type { Model, Role } from '../types.ts';

export type ModelChoice = { model: Model; reason: string };
export type CardRole = Extract<
  Role,
  'researcher' | 'architect' | 'tech-lead' | 'tech-writer' | 'qa' | 'check' | 'investigator'
>;

const ROLE_MODELS: Record<CardRole, Model> = {
  researcher: 'Sonnet',
  architect: 'Opus',
  'tech-lead': 'Opus',
  'tech-writer': 'Sonnet',
  qa: 'Sonnet',
  check: 'Sonnet',
  investigator: 'Sonnet',
};

const WEAKEST_FIRST: readonly Model[] = ['Haiku', 'Sonnet', 'Opus'];

export function roleModel(role: CardRole): Model {
  return ROLE_MODELS[role];
}

function engineerModel(planned: Model, round: number): Model {
  return stronger(planned, round - 1);
}

function cardFixModel(plan: readonly PlanTask[], round: number): Model {
  return stronger(strongestModel(plan), round);
}

export function reviewerModel(engineer: Model): Model {
  return stronger(engineer, 1);
}

function strongestModel(plan: readonly PlanTask[]): Model {
  const strongest = WEAKEST_FIRST.findLast((model) => plan.some((task) => task.model === model));
  if (strongest === undefined) throw new Error('the plan has no tasks');
  return strongest;
}

export function taskEngineer({ model: planned, reason }: PlanTask): (round: number) => ModelChoice {
  return (round) => ({
    model: engineerModel(planned, round),
    reason: round === 1 ? reason : strongerThanLastRound(round, engineerModel(planned, round - 1)),
  });
}

export function cardEngineer(plan: readonly PlanTask[]): (round: number) => ModelChoice {
  return (round) => ({
    model: cardFixModel(plan, round),
    reason:
      round === 1
        ? strongerThan('the strongest Engineer in the plan', strongestModel(plan))
        : strongerThanLastRound(round, cardFixModel(plan, round - 1)),
  });
}

function strongerThanLastRound(round: number, model: Model): string {
  return strongerThan(`the Engineer of round ${round - 1}`, model);
}

export function strongerThan(who: string, model: Model): string {
  return reviewerModel(model) === model
    ? `${who} was on ${model}, and no model is stronger`
    : `one step stronger than ${who}, who was on ${model}`;
}

function stronger(model: Model, steps: number): Model {
  const strongest = WEAKEST_FIRST.length - 1;
  return WEAKEST_FIRST[Math.min(WEAKEST_FIRST.indexOf(model) + steps, strongest)];
}
