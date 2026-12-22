import type { Role } from './types.ts';

export const EXPERTS = ['architect', 'tech-lead', 'researcher'] as const;
export type Expert = (typeof EXPERTS)[number];

export const MAY_ASK: Record<Role, readonly (Expert | 'user')[]> = {
  researcher: ['user'],
  architect: ['researcher', 'user'],
  'tech-lead': ['architect', 'researcher', 'user'],
  engineer: ['architect', 'tech-lead', 'researcher', 'user'],
  reviewer: ['architect', 'tech-lead', 'researcher'],
  'tech-writer': ['architect', 'researcher', 'user'],
  qa: ['architect', 'researcher', 'user'],
  check: ['architect', 'tech-lead', 'researcher'],
  investigator: ['architect', 'researcher'],
};
