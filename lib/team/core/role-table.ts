import { architect } from './roles/architect.ts';
import { researcher } from './roles/researcher.ts';
import { techLead } from './roles/tech-lead.ts';
import type { Role, RoleSpec } from './types.ts';

export const ROLE_SPECS: Partial<Record<Role, RoleSpec>> = { researcher, architect, 'tech-lead': techLead };
