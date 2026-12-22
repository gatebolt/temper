import { architect } from './roles/architect.ts';
import { check } from './roles/check.ts';
import { engineer } from './roles/engineer.ts';
import { investigator } from './roles/investigator.ts';
import { qa } from './roles/qa.ts';
import { researcher } from './roles/researcher.ts';
import { reviewer } from './roles/reviewer.ts';
import { techLead } from './roles/tech-lead.ts';
import { techWriter } from './roles/tech-writer.ts';
import type { Role, RoleSpec } from './types.ts';

export const ROLE_SPECS: Record<Role, RoleSpec> = {
  researcher,
  architect,
  'tech-lead': techLead,
  engineer,
  reviewer,
  'tech-writer': techWriter,
  qa,
  check,
  investigator,
};
