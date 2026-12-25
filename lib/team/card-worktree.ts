import { lstatSync } from 'node:fs';
import path from 'node:path';
import type { Card } from '../board.ts';
import { withTrailers } from '../conventional.ts';
import { isCardWorktree, userIdentity } from '../land.ts';
import { IGNORE_NESTED_CHANGES, isTicketBranch, runGit, safeGit, ticketBranches } from '../safe-git.ts';
import { slugOf } from '../watch/project-branch.ts';
import type { Ctx } from '../watch/types.ts';
import { committedFile } from './card-branch.ts';
import { withDetails } from './core/decisions/stops.ts';
import { noteFileText } from './core/note.ts';
import type { Invocation } from './core/types.ts';
import {
  branchesOnGithub,
  fetchedMain,
  fetchNewestMain,
  mergeNewestMain,
  newestOfBranch,
  nulSeparated,
  type NotTaken,
} from './mirror-git.ts';
import {
  madeWorktreeAt,
  readInside,
  refuseUnsafeClone,
  refuseUnsafeWorktree,
  writeInside,
  type MadeWorktree,
} from './worktree-safety.ts';

export type CardNames = { ticket: string; slug: string; branch: string };
export type CardWorktree = {
  readonly path: string;
  readonly branch: string;
  refuseUnsafe(): void;
  // Its path, unless a role put something else in its place.
  trustedPath(): string | null;
  head(): string;
  isOnBranch(): boolean;
  changedFiles(): string[];
  commitNote(invocation: Invocation): void;
  mergeBase(): { conflicts: string[] };
  // Null when the worktree has all that is on GitHub's branch.
  takeFromGithub(): NotTaken | null;
  clearScratch(): void;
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

type WorktreeGit = (...args: string[]) => string;
type WorktreeChecks = Pick<CardWorktree, 'refuseUnsafe' | 'isOnBranch' | 'mainInBranch'> & { git: WorktreeGit };
type BranchChanges = Pick<CardWorktree, 'commitNote' | 'mergeBase' | 'takeFromGithub' | 'clearScratch'>;

const SCRATCH = '.scratch';

export function cardNames({ ticket, title }: Pick<Card, 'ticket' | 'title'>): CardNames {
  const name = slugOf(title, 'card');
  return { ticket, slug: `${ticket.toLowerCase()}-${name}`, branch: `feat/${ticket}-${name}` };
}

export function existingBranch(ctx: Ctx, ticket: string): string | null {
  refuseUnsafeClone(ctx);
  const [inClone] = ticketBranches(ctx.clone, ticket);
  return inClone ?? branchesOnGithub(ctx).find((branch) => isTicketBranch(branch, ticket)) ?? null;
}

const worktreeFolder = (ctx: Ctx, { slug }: CardNames) => path.join(ctx.clone, '.claude', 'worktrees', slug);

export function folderInTheWay(ctx: Ctx, names: CardNames): string | null {
  refuseUnsafeClone(ctx);
  const folder = worktreeFolder(ctx, names);
  return lstatSync(folder, { throwIfNoEntry: false }) ? folder : null;
}

export function makeWorktree(ctx: Ctx, names: CardNames): CardWorktree {
  const taken = folderInTheWay(ctx, names);
  if (taken !== null) throw new Error(`${taken} is already there`);
  const folder = worktreeFolder(ctx, names);
  safeGit(ctx.clone, ['branch', names.branch, fetchNewestMain(ctx)]);
  try {
    safeGit(ctx.clone, ['worktree', 'add', '-q', folder, names.branch]);
  } catch (err) {
    safeGit(ctx.clone, ['branch', '-q', '-D', names.branch]);
    throw err;
  }
  return cardWorktree(ctx, names, madeWorktreeAt(folder));
}

function cardWorktree(ctx: Ctx, { ticket, branch }: CardNames, worktree: MadeWorktree): CardWorktree {
  const refuseUnsafe = () => refuseUnsafeWorktree(ctx, worktree);
  const git: WorktreeGit = (...args) => runGit(['-C', worktree.path, ...args], { maxBuffer: Infinity });
  const isOnBranch = () => git('branch', '--show-current').trim() === branch;
  const mainInBranch = (at = 'HEAD') => git('merge-base', at, fetchedMain(ctx)).trim();

  return {
    path: worktree.path,
    branch,
    refuseUnsafe,
    trustedPath: () => trustedPathOf(ctx, worktree),
    head() {
      refuseUnsafe();
      return git('rev-parse', 'HEAD').trim();
    },
    isOnBranch() {
      refuseUnsafe();
      return isOnBranch();
    },
    changedFiles() {
      refuseUnsafe();
      return changesOutsideScratch(git);
    },
    ...branchChanges(ctx, { ticket, branch }, worktree.path, { git, refuseUnsafe, isOnBranch, mainInBranch }),
    read(file) {
      refuseUnsafe();
      return committedFile(worktree.path, 'HEAD', file);
    },
    readOnDisk(file) {
      refuseUnsafe();
      try {
        return readInside(worktree.path, file).toString();
      } catch {
        return null;
      }
    },
    lastText(file, upTo) {
      refuseUnsafe();
      const commit = git('log', '-1', '--diff-filter=AM', '--format=%H', upTo, '--', file).trim();
      return commit === '' ? null : committedFile(worktree.path, commit, file);
    },
    filesAt(commit) {
      refuseUnsafe();
      return new Set(nulSeparated(git('ls-tree', '-r', '-z', '--name-only', commit)));
    },
    mainInBranch(at) {
      refuseUnsafe();
      return mainInBranch(at);
    },
  };
}

function branchChanges(
  ctx: Ctx,
  { ticket, branch }: Pick<CardNames, 'ticket' | 'branch'>,
  folder: string,
  { git, refuseUnsafe, isOnBranch, mainInBranch }: WorktreeChecks,
): BranchChanges {
  const gitAsUser: WorktreeGit = (...args) => git(...userIdentity(ctx.clone), ...args);
  const refuseUnsafeCommit = () => {
    refuseUnsafe();
    if (!isOnBranch()) throw new Error(`${folder} is not on ${branch}`);
  };
  const fastForwardTo = (commit: string) => git('merge', '-q', '--ff-only', '--no-autostash', commit);
  const message = commitMessagesFor(ticket);

  return {
    commitNote({ note, retryNotes, notePath, role, sessionId }) {
      const text = noteFileText(note, retryNotes);
      if (text === null || notePath === null) return;
      refuseUnsafeCommit();
      writeInside(folder, notePath, text);
      if (committedFile(folder, 'HEAD', notePath) === text) return;
      git('add', '-f', '--', notePath);
      gitAsUser('commit', '-q', '-m', message(`add the note for the ${role}`, [sessionId]), '--only', '--', notePath);
    },
    mergeBase() {
      refuseUnsafeCommit();
      const merge = mergeNewestMain(ctx, branch, message(`merge ${ctx.main}`));
      if ('conflicts' in merge) return merge;
      fastForwardTo(merge.commit);
      return { conflicts: [] };
    },
    takeFromGithub() {
      refuseUnsafeCommit();
      const changed = changesOutsideScratch(git);
      if (changed.length > 0) {
        const cannot = withDetails("These files in the card's worktree are changed but not committed", changed);
        return { cannot, isBranchGone: false };
      }
      const newest = newestOfBranch(ctx, branch);
      if ('cannot' in newest) return newest;
      fastForwardTo(newest.commit);
      return null;
    },
    clearScratch() {
      refuseUnsafeCommit();
      const base = mainInBranch();
      if (git('diff-tree', '--ignore-submodules=none', base, 'HEAD', '--', SCRATCH) === '') return;
      stageScratchAsAt(git, base);
      gitAsUser('commit', '-q', '-m', message(`put ${SCRATCH}/ back as it is on ${ctx.main}`));
    },
  };
}

function stageScratchAsAt(git: WorktreeGit, base: string): void {
  git('reset', '-q');
  git('restore', `--source=${base}`, '--staged', '--', SCRATCH);
}

function trustedPathOf(ctx: Ctx, worktree: MadeWorktree): string | null {
  try {
    refuseUnsafeWorktree(ctx, worktree);
  } catch {
    return null;
  }
  return isCardWorktree(ctx.clone, worktree.path) ? worktree.path : null;
}

function commitMessagesFor(ticket: string) {
  return (what: string, sessions: string[] = []) =>
    withTrailers(`chore(${ticket}): ${what}`, { card: ticket, sessions });
}

function changesOutsideScratch(git: WorktreeGit): string[] {
  const flags = ['--porcelain', '-z', '--no-renames', '--untracked-files=all', IGNORE_NESTED_CHANGES];
  const entries = nulSeparated(git('status', ...flags, '--', '.', `:(exclude)${SCRATCH}`));
  return entries.map((entry) => entry.slice('XY '.length));
}
