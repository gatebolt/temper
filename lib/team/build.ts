import type { Card } from '../board.ts';
import type { KeyRecord } from '../keys.ts';
import type { Answers } from '../watch/answers.ts';
import type { Backup } from './backup.ts';
import type { BranchTip, CardNames, CardOnTeam, CardWorktree } from './card-types.ts';
import type { Progress } from './core/decisions/history.ts';
import type { NewCard } from './core/roles/architect.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import type { Install } from './install.ts';
import type { MainQuestion } from './main-question.ts';
import type { RoleSession } from './role-session.ts';
import type { EndedRole, RoleWork } from './role-steps.ts';
import type { Round } from './round.ts';

export type Ending =
  { kind: 'block'; needs: NeedsYou } | { kind: 'leave'; column: string } | { kind: 'pull-request-ended'; why: string };
export type Phase =
  | { kind: 'claiming' }
  // A finished card that broke, or a stopped card, before anything is done to it.
  | { kind: 'taking-up'; what: 'fix' | 'card' }
  | { kind: 'claimed' }
  // `isMainNewer`: the install failed before, and what the user put right can be on main.
  | { kind: 'checked-out'; isMainNewer: boolean }
  | { kind: 'installing'; install: Install }
  | { kind: 'between'; lastAtWork: string }
  | { kind: 'ordered'; round: Round }
  | { kind: 'announced'; round: Round }
  | { kind: 'not-started'; round: Round; what: string; keys: readonly KeyRecord[]; at: number }
  | { kind: 'running'; round: Round; session: RoleSession }
  | { kind: 'ended'; role: EndedRole }
  | { kind: 'saving'; role: EndedRole }
  // Gates failed in the Check, and temper asks main whether they fail there too.
  | { kind: 'asking-main'; question: MainQuestion; failed: string; lastAtWork: string }
  // The Architect found work that is not part of this card.
  | { kind: 'making-card'; wanted: NewCard; made: Card | null; isLinked: boolean; lastAtWork: string }
  | { kind: 'trying-again'; round: Round; why: string }
  | { kind: 'handing-over' }
  | { kind: 'closing' }
  | { kind: 'finished' };
export type PhaseOf<K extends Phase['kind']> = Extract<Phase, { kind: K }>;

// What the last role left in the worktree, once temper has saved what it could.
export type WorktreeAtStop = {
  tip: BranchTip;
  notCommitted: readonly string[] | { unread: string };
  whyNotSaved: string | null;
};

type Changing = {
  onTeam: CardOnTeam;
  progress: Progress;
  // Started, and without an accepted report so far.
  openRound: Round | null;
  installCommand: string | null;
  isInstalled: boolean;
  // Asked for by the Architect, and not made yet.
  newCard: NewCard | null;
  // What the card is told once, when it goes on.
  checked: readonly string[];
  // Of a stopped card, until `progress` has what others committed since then. However often the card stops before
  // that, their commits still count from here.
  tipAtLastStop: BranchTip | null;
  atStop: WorktreeAtStop | null;
  ending: Ending | null;
  // On the card just before temper first asked the user, so none of these answers it. Null: temper did not ask.
  answersBefore: Answers | null;
  // What the last role's save could not put on the card. The closing tries once more.
  unsaved: string | null;
  // Where temper last put the card: in any other column, the user moved it.
  column: string;
  worktree: CardWorktree | null;
  backup: Backup | null;
  prUrl: string | null;
  // The last role, install or question to main, which may have left something running.
  atWork: { running(): boolean } | null;
};
export type Build = RoleWork & {
  names: CardNames;
  startBackup(worktree: CardWorktree, wasOnGithub: boolean): Backup;
  phase: Phase;
} & Changing;
export type Advance = { phase: Phase; changes?: Partial<Changing> };

export function blocked(needs: NeedsYou): Advance {
  return { phase: { kind: 'closing' }, changes: { ending: { kind: 'block', needs } } };
}

// A new card that the Architect asked for is made before the next step.
export function betweenSteps({ newCard }: Pick<Build, 'newCard'>, lastAtWork: string): Phase {
  if (newCard === null) return { kind: 'between', lastAtWork };
  return { kind: 'making-card', wanted: newCard, made: null, isLinked: false, lastAtWork };
}

export function worktreeOf({ worktree }: Pick<Build, 'worktree'>): CardWorktree {
  if (worktree === null) throw new Error('the card has no worktree yet');
  return worktree;
}
