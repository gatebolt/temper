import type { Plan, ReadPlan } from '../../lib/team/core/plan.ts';

export function withNothingRefused(plan: Plan): ReadPlan {
  return { ...plan, section: { problems: [], refusedIds: [] } };
}
