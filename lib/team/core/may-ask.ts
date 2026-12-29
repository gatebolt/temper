import type { Note, Party, Role } from './types.ts';

const COLLEAGUES: Record<Role, readonly Party[]> = {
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

export function mayAsk(role: Role, note: Note | null): readonly Party[] {
  return note?.reason === 'root-cause' ? [...COLLEAGUES[role], 'user'] : COLLEAGUES[role];
}
