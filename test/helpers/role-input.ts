import { handoffPath } from '../../lib/team/core/card-files.ts';
import type { Role, RoleInput } from '../../lib/team/core/types.ts';

export const ENGINEER_HANDOFF = handoffPath({
  slug: 'export-csv',
  task: 1,
  role: 'engineer',
  round: 1,
  sessionId: 'built',
});

export function roleInput(role: Role): RoleInput {
  return role === 'reviewer' ? { role, engineerHandoff: ENGINEER_HANDOFF } : { role, engineerHandoff: null };
}
