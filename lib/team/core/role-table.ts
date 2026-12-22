import { architect } from './roles/architect.ts';
import { engineer } from './roles/engineer.ts';
import { researcher } from './roles/researcher.ts';
import { reviewer } from './roles/reviewer.ts';
import { techLead } from './roles/tech-lead.ts';
import { techWriter } from './roles/tech-writer.ts';
import type { Role, RoleSpec } from './types.ts';

export const ROLE_SPECS: Partial<Record<Role, RoleSpec>> = {
  researcher,
  architect,
  'tech-lead': techLead,
  engineer,
  reviewer,
  'tech-writer': techWriter,
};
