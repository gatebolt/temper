import type { KindOfTicketPr } from '../prs.ts';
import type { Ctx } from '../watch/types.ts';

export type ClonedRepo = Pick<Ctx, 'clone' | 'host'>;
// What a card's branch starts from and lands on: main, or the branch of its project.
export type OnBase = ClonedRepo & Pick<Ctx, 'projectId'> & { base: string; isInProject: boolean };

export function onBase({ clone, host, projectId, main }: Ctx, base: string): OnBase {
  return { clone, host, projectId, base, isInProject: base !== main };
}

// Null when the card lands on main.
export function projectBranchIn({ base, isInProject }: Pick<OnBase, 'base' | 'isInProject'>): string | null {
  return isInProject ? base : null;
}

export function kindOfPr({ base, isInProject }: Pick<OnBase, 'base' | 'isInProject'>): KindOfTicketPr {
  return isInProject ? { kind: 'project-ticket', base } : { kind: 'ticket' };
}
