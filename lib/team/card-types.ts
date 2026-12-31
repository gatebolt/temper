import type { Answers } from '../watch/answers.ts';
import type { CommitRange, Progress } from './core/decisions/history.ts';
import type { WayOn } from './core/decisions/ways-on.ts';
import type { NewCard } from './core/roles/architect.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import type { Now } from './core/ticket/progress.ts';
import type { Link } from './core/ticket/story.ts';
import type { Invocation, Model } from './core/types.ts';

export type CardOnTeam = {
  ticket: string;
  slug: string;
  base: string;
  criteria: string[];
  gates: string[];
  designFiles: string[] | null;
  // The path of its project's design, once that is in its branch.
  projectDesign: string | null;
  // What the user wrote on a card made of a comment, redacted. Empty on every other card.
  said: readonly string[];
};
export type CardNames = { ticket: string; slug: string; branch: string };
export type NotTaken = { cannot: string; isBranchGone: boolean };
export type CardWorktree = {
  readonly path: string;
  readonly branch: string;
  refuseUnsafe(): void;
  // Its path, unless a role put something else in its place.
  trustedPath(): string | null;
  head(): string;
  // The newest commit of its branch in the clone, wherever a role has put the worktree.
  tip(): string;
  isCodeChanged(from: string, to: string): boolean;
  isOnBranch(): boolean;
  changedFiles(): string[];
  commitNote(invocation: Invocation): void;
  mergeBase(): { conflicts: string[] };
  // What the merges of the base at its tip brought, as far back as that commit. Null when no such merge is there.
  broughtByBase(since: string): CommitRange | null;
  // Null when the worktree has all that is on GitHub's branch.
  takeFromGithub(): NotTaken | null;
  clearScratch(): void;
  // Makes this its text on disk, and in the branch when that last had another text.
  putBack(file: string, text: string): void;
  // In a commit of its own: each of these files is again as it was at that commit.
  undoFiles(files: readonly string[], commit: string, what: string): void;
  // Left by a git command that was killed. Only once the role has ended.
  removeIndexLock(): void;
  // Left by Claude Code when it ended in the middle of a write. Only files that nobody can miss: neither in git nor
  // named in any other file.
  deleteHalfWritten(): void;
  // Takes back a merge with files still in conflict. Throws when it cannot.
  undoConflict(): void;
  // Gives the commit, or null when there was nothing to save. `draft` is a changed file in .scratch/, which
  // changedFiles leaves out.
  saveUnfinished(worker: string, draft: string | null): string | null;
  read(file: string): string | null;
  // Null when there is no plain file, such as a link.
  readOnDisk(file: string): string | null;
  // Its text when it was last in the branch, up to that commit. Each Check takes .scratch/ out.
  lastText(file: string, upTo: string): string | null;
  filesAt(commit: string): Set<string>;
  // In bytes. Plain files only, so no links, and no nested repos.
  fileSizesAt(commit: string): Map<string, number>;
  // The newest commit of the base in the branch, or in the branch as it was at that commit. The mirror says what the base
  // is, as a role can move the clone's refs.
  baseInBranch(at?: string): string;
};
// The newest commit of the card's branch. Unknown when the clone could not be read.
export type BranchTip = { commit: string | null };
export type RoleOrder = {
  invocation: Invocation;
  model: Model;
  worktree: string;
  looksAt?: string; // the worktree of the role that this session looks at, and only reads
};
export type MissingFile = { name: string; reason: string; keptAt: string | null; refused: boolean };
export type Attached = { links: Link[]; missing: MissingFile[] };
export type SessionFiles = {
  attachStartMessage(session: { sessionId: string; startMessage: string }): Promise<Attached>;
  // `named` are the files that QA's or the Researcher's report names.
  attachHistory(order: RoleOrder, named?: readonly string[]): Promise<Attached>;
  // For a session that ended with temper, of which only the log is attached.
  attachLog(session: { ticket: string; sessionId: string }): Promise<Attached>;
  deleteLocalCopies(sessionId: string): void;
};
// 'user-moved': temper asked nothing, as the user moved the card while it was built.
export type HeldFor = WayOn | 'user-moved';
// A card that waits for the user. The watcher holds it in memory only.
export type StoppedCard = {
  projectId: string;
  onTeam: CardOnTeam;
  names: CardNames;
  worktree: CardWorktree;
  progress: Progress;
  // Tells the commits of others from those of the team.
  tipAtStop: BranchTip;
  isInstalled: boolean;
  installCommand: string | null;
  newCard: NewCard | null;
  wasOnGithub: boolean;
  // Knows which files are only on the VM.
  files: SessionFiles;
  wayOn: HeldFor;
  answersBefore: Answers | null;
  // One line for each step that temper found on the branch again. Empty unless temper ended in between.
  checked: readonly string[];
};
export type Restored =
  // `wasAt`: as it stood on the card.
  | { stopped: StoppedCard; wasAt: Now; whyFilesNotCommitted: string | null; refusedByKaneo: string | null }
  | { cannot: NeedsYou };
