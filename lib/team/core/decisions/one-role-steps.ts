import { hasDoneCardStep, hasStoppedSinceMerge, lastRound, lastStopAt, type CardEvent } from './history.ts';
import { cardStep, designStep, NO_NOTE, type RoleStep } from './role-step.ts';

export type EndRun = { kind: 'end-run' };

const WHY_READ = 'nothing is built until the comment is understood';

export function oneRoleStep(events: readonly CardEvent[]): RoleStep | EndRun {
  return designStep(events) ?? { kind: 'end-run' };
}

export function understandStep(events: readonly CardEvent[]): RoleStep | EndRun {
  if (hasDoneCardStep(events, 'tech-lead')) return { kind: 'end-run' };
  return { ...cardStep(events, 'tech-lead', NO_NOTE), reason: WHY_READ };
}

// The product or the tests may have changed while the card was stopped, so QA tests again after every stop.
export function e2eStep(events: readonly CardEvent[]): RoleStep | EndRun | { kind: 'merge-base' } {
  if (hasStoppedSinceMerge(events)) return { kind: 'merge-base' };
  const tested = lastRound(events, 'qa', 'card');
  return tested !== null && tested.at > lastStopAt(events) ? { kind: 'end-run' } : cardStep(events, 'qa', NO_NOTE);
}
