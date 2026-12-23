import type { HandoffFacts, Role } from '../../lib/team/core/types.ts';

export const ENGINEER_HANDOFF_PATH = '.scratch/export-csv/handoffs/1.engineer.r1.s6.md';

export function reviewInput(role: Role, reviewRange: HandoffFacts['reviewRange'] = null) {
  return role === 'reviewer'
    ? { role, reviewRange: reviewRange ?? '9b2e0d1..4f1c2ab', engineerHandoff: ENGINEER_HANDOFF_PATH }
    : { role, reviewRange: null, engineerHandoff: null };
}
