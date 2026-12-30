import type { Party, Role, RoleContext } from './types.ts';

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

// Nobody designs or plans a docs-only chore.
const NOT_ON_DOCS_ONLY: readonly Party[] = ['architect', 'tech-lead'];

export function mayAsk(role: Role, { note, docsOnly }: Pick<RoleContext, 'note' | 'docsOnly'>): readonly Party[] {
  if (docsOnly) return COLLEAGUES[role].filter((party) => !NOT_ON_DOCS_ONLY.includes(party));
  return note?.reason === 'root-cause' ? [...COLLEAGUES[role], 'user'] : COLLEAGUES[role];
}
