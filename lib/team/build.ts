import type { Card } from '../board.ts';
import type { KeyRecord } from '../keys.ts';
import type { Answers } from '../watch/answers.ts';
import type { StopSteps } from '../watch/stop-steps.ts';
import type { Backup } from './backup.ts';
import type { BaseQuestion } from './base-question.ts';
import type { BranchTip, CardNames, CardOnTeam, CardWorktree } from './card-types.ts';
import type { Wait } from './core/decisions/claude-trouble.ts';
import type { Progress } from './core/decisions/history.ts';
import type { NewCard } from './core/roles/architect.ts';
import type { Journey } from './core/project/journeys.ts';
import type { Run } from './core/project/run-table.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import type { PieceOnCard } from './core/ticket/story.ts';
import type { TryAgain } from './core/types.ts';
import type { RunEnd } from './e2e-run.ts';
import type { FullSession, SeenMemory } from './full-memory.ts';
import type { Install } from './install.ts';
import type { Look } from './quiet-look.ts';
import type { RoleSession } from './role-session.ts';
import type { EndedRole, RoleWork } from './role-steps.ts';
import type { Round } from './round.ts';

export type Ending =
  // `pieces`: as the user just moved them, which the card's progress gets only when it goes on.
  | { kind: 'block'; needs: NeedsYou; pieces?: PieceOnCard[] }
  | { kind: 'leave'; column: string }
  // The card stays in In Progress, and goes on at the next poll.
  | { kind: 'go-on-afresh'; why: string }
  | { kind: 'pull-request-ended'; why: string };
export type Phase =
  | { kind: 'claiming' }
  // A finished card that broke, or a stopped card, before anything is done to it.
  | { kind: 'taking-up'; what: 'fix' | 'change' | 'card' }
  | { kind: 'claimed' }
  // `isBaseNewer`: the install failed before, and what the user put right can be on the base.
  | { kind: 'checked-out'; isBaseNewer: boolean }
  | { kind: 'installing'; install: Install }
  // `mayHaveFiles`: a fresh session of the same role goes on with what the last one left uncommitted.
  | { kind: 'between'; lastAtWork: string; mayHaveFiles?: true }
  | { kind: 'ordered'; round: Round }
  | { kind: 'announced'; round: Round }
  // `tryAgain`: the role gets its one more try.
  | {
      kind: 'not-started';
      round: Round;
      what: string;
      keys: readonly KeyRecord[];
      at: number;
      tryAgain?: TryAgain;
    }
  // `full`: temper stops the role, as its memory is full.
  | { kind: 'running'; round: Round; session: RoleSession; full: FullSession | null }
  | { kind: 'ended'; role: EndedRole }
  | { kind: 'saving'; role: EndedRole }
  // Gates failed in the Check, and temper asks the base whether they fail there too.
  | { kind: 'asking-base'; question: BaseQuestion; failed: string; lastAtWork: string }
  // The Architect found work that is not part of this card.
  | { kind: 'making-card'; wanted: NewCard; made: Card | null; isLinked: boolean; lastAtWork: string }
  // `made`: the sub-tickets of the split card so far. `then`: where the card goes on.
  | { kind: 'making-sub-tickets'; made: readonly string[]; then: PhaseOf<'between'> }
  // `isSaved`: the unfinished files of the role are committed.
  | { kind: 'waiting-for-claude'; round: Round; wait: Wait; errorText: string; isSaved: boolean }
  | { kind: 'trying-again'; round: Round; failed: TryAgain }
  | { kind: 'handing-over' }
  // Of a run without a pull request.
  | { kind: 'ending-run' }
  | { kind: 'closing' }
  | { kind: 'finished' };
export type PhaseOf<K extends Phase['kind']> = Extract<Phase, { kind: K }>;

// What the last role left in the worktree, once temper has saved what it could.
export type WorktreeAtStop = {
  tip: BranchTip;
  notCommitted: readonly string[] | { unread: string };
  whyNotSaved: string | null;
  // The save made a commit.
  isTipMoved: boolean;
};

type Changing = {
  onTeam: CardOnTeam;
  progress: Progress;
  // Started, and without an accepted report so far.
  openRound: Round | null;
  // Of the role whose report is still to come: temper has committed unfinished work of it.
  isWorkSaved: boolean;
  // How often Claude could not be used since a session last ended for another reason.
  waitsInARow: number;
  // Of a QA card: what QA tests, and once QA is done the run and where it sends the card.
  tests: readonly Journey[];
  run: Run | null;
  runEnd: RunEnd | null;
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
  // Where it says each step of a stop.
  steps: StopSteps;
  // By the closing: PROGRESS was written, as far as Kaneo took it.
  isProgressTold: boolean;
  // By the closing: Kaneo was asked to move the card to Blocked, and may have done so without an answer.
  isMoveTried: boolean;
  ending: Ending | null;
  // On the card just before temper first asked the user, so none of these answers it. Null: temper did not ask.
  answersBefore: Answers | null;
  // What the last role's save could not put on the card. The closing tries once more.
  unsaved: string | null;
  // Where temper last put the card: in any other column, the user moved it.
  column: string;
  // Where Kaneo last said that the card is, or that temper's move put it.
  lastKnownColumn: string;
  worktree: CardWorktree | null;
  // Null too for a run without a pull request.
  backup: Backup | null;
  prUrl: string | null;
  // The last role, install or question to the base, which may have left something running.
  atWork: { running(): boolean } | null;
  // Of the Investigator, at the role that runs now.
  look: Look;
  seenMemory: SeenMemory;
};
export type Build = RoleWork & {
  names: CardNames;
  startBackup(worktree: CardWorktree, wasOnGithub: boolean): Backup | null;
  phase: Phase;
} & Changing;
export type Advance = { phase: Phase; changes?: Partial<Changing> };

export function blocked(needs: NeedsYou): Advance {
  return { phase: { kind: 'closing' }, changes: { ending: { kind: 'block', needs } } };
}

export function betweenSteps({ newCard }: Pick<Build, 'newCard'>, lastAtWork: string): Phase {
  if (newCard === null) return { kind: 'between', lastAtWork };
  return { kind: 'making-card', wanted: newCard, made: null, isLinked: false, lastAtWork };
}

// Of the role that works, or that goes on once Claude can.
export function roundAtWork(phase: Phase): Round | null {
  const { kind } = phase;
  return kind === 'running' || kind === 'waiting-for-claude' || kind === 'trying-again' ? phase.round : null;
}

export function worktreeOf({ worktree }: Pick<Build, 'worktree'>): CardWorktree {
  if (worktree === null) throw new Error('the card has no worktree yet');
  return worktree;
}
