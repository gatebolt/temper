// Which model tier each role session runs at. Pure: tiers only, never a real model name.
import type { PlanTask, Tier } from './types.ts';

const LADDER: Tier[] = ['basic', 'standard', 'strong'];

export const ROLE_TIER: Record<'tech-lead' | 'qa' | 'investigator' | 'check', Tier> = {
  'tech-lead': 'strong',
  qa: 'standard',
  investigator: 'standard',
  check: 'standard',
};

export function stepUp(t: Tier): Tier {
  return LADDER[Math.min(LADDER.indexOf(t) + 1, LADDER.length - 1)];
}

export function engineerTier(task: PlanTask, round: number): Tier {
  let tier = task.tier;
  for (let i = 1; i < round; i++) tier = stepUp(tier);
  return tier;
}

export function reviewerTier(task: PlanTask, round: number): Tier {
  if (round <= 1) return stepUp(task.tier);
  return stepUp(engineerTier(task, round));
}
