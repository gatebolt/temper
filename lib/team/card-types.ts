import type { Invocation } from './core/types.ts';

export type CardOnTeam = {
  ticket: string;
  slug: string;
  base: string;
  criteria: string[];
  gates: string[];
  designFiles: string[] | null;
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
  // Null when the worktree has all that is on GitHub's branch.
  takeFromGithub(): NotTaken | null;
  clearScratch(): void;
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
  // The newest main commit in the branch, or in the branch as it was at that commit. The mirror says what main is, as a
  // role can move the clone's refs.
  mainInBranch(at?: string): string;
};
