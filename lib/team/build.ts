import type { KeyRecord } from '../keys.ts';
import type { Backup } from './backup.ts';
import type { CardNames, CardWorktree } from './card-worktree.ts';
import type { Progress } from './core/decisions/history.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import type { Install } from './install.ts';
import type { RoleSession } from './role-session.ts';
import type { EndedRole, RoleWork } from './role-steps.ts';
import type { CardOnTeam, Round } from './round.ts';

// Why the build ends: it stops and the card waits for the user, or the user moved the card or closed its pull request.
export type Ending = { kind: 'block'; needs: NeedsYou } | { kind: 'leave'; why: string };
export type Phase =
  | { kind: 'claiming' }
  // A finished card that broke, before its fix has touched anything.
  | { kind: 'starting-fix' }
  | { kind: 'claimed' }
  | { kind: 'checked-out' }
  | { kind: 'installing'; install: Install }
  | { kind: 'between'; lastAtWork: string }
  | { kind: 'ordered'; round: Round }
  | { kind: 'announced'; round: Round }
  | { kind: 'not-started'; round: Round; what: string; keys: readonly KeyRecord[]; at: number }
  | { kind: 'running'; round: Round; session: RoleSession }
  | { kind: 'ended'; role: EndedRole }
  | { kind: 'saving'; role: EndedRole }
  | { kind: 'trying-again'; round: Round; why: string }
  | { kind: 'handing-over' }
  | { kind: 'closing' }
  | { kind: 'finished' };
export type PhaseOf<K extends Phase['kind']> = Extract<Phase, { kind: K }>;

type Changing = {
  onTeam: CardOnTeam;
  progress: Progress;
  ending: Ending | null;
  // What the last role's save could not put on the card. The closing tries once more.
  unsaved: string | null;
  // Where temper last put the card: in any other column, the user moved it.
  column: string;
  worktree: CardWorktree | null;
  backup: Backup | null;
  prUrl: string | null;
  // The last role or install, which may have left something running.
  atWork: { running(): boolean } | null;
};
export type Build = RoleWork & {
  names: CardNames;
  installCommand: string | null;
  startBackup(worktree: CardWorktree): Backup;
  phase: Phase;
} & Changing;
export type Advance = { phase: Phase; changes?: Partial<Changing> };

export function blocked(needs: NeedsYou): Advance {
  return { phase: { kind: 'closing' }, changes: { ending: { kind: 'block', needs } } };
}

export function worktreeOf({ worktree }: Pick<Build, 'worktree'>): CardWorktree {
  if (worktree === null) throw new Error('the card has no worktree yet');
  return worktree;
}
