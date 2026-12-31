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

type Asking = Pick<RoleContext, 'note' | 'docsOnly' | 'cardType'>;

export function mayAsk(role: Role, { note, docsOnly, cardType }: Asking): readonly Party[] {
  // What a comment asks for is the user's alone to say.
  if (cardType === 'comment' && role === 'tech-lead') return ['user'];
  if (docsOnly) return COLLEAGUES[role].filter((party) => !NOT_ON_DOCS_ONLY.includes(party));
  return note?.reason === 'root-cause' ? [...COLLEAGUES[role], 'user'] : COLLEAGUES[role];
}
