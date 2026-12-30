import {
  readPlan as readPlanAndMore,
  refusedFor,
  type Plan,
  type PlanAgainst,
  type WrittenPlan,
} from '../../lib/team/core/plan.ts';
import type { Refusal } from '../../lib/team/core/types.ts';

// Without the checks that need the card's progress.
export function readPlan(markdown: string, against: PlanAgainst): Plan | Refusal {
  const plan = readPlanAndMore(markdown, against, () => []);
  return 'problems' in plan ? refusedFor(plan.problems) : plan;
}

export function withNothingRefused(plan: Plan): WrittenPlan {
  return { ...plan, section: { problems: [], refusedIds: [] } };
}
