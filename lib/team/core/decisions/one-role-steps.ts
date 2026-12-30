import type { CardEvent } from './history.ts';
import { designStep, type RoleStep } from './role-step.ts';

export type EndRun = { kind: 'end-run' };

// The one role of a run without a pull request, then its end.
export function oneRoleStep(events: readonly CardEvent[]): RoleStep | EndRun {
  return designStep(events) ?? { kind: 'end-run' };
}
