import { handoffPath } from '../../lib/team/core/card-files.ts';
import type { Role, RoleInput } from '../../lib/team/core/types.ts';

export const ENGINEER_HANDOFF = handoffPath({
  slug: 'export-csv',
  task: 1,
  role: 'engineer',
  round: 1,
  sessionId: 'built',
});

export const REVIEW_RANGE = '9b2e0d1..4f1c2ab';

export function roleInput(role: Role): RoleInput {
  return role === 'reviewer'
    ? { role, engineerHandoff: ENGINEER_HANDOFF, reviewRange: REVIEW_RANGE }
    : { role, engineerHandoff: null, reviewRange: null };
}
