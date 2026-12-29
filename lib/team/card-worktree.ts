import { existsSync, lstatSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Card } from '../board.ts';
import { withTrailers } from '../conventional.ts';
import { isCardWorktree, userIdentity, worktreeEntry } from '../land.ts';
import { IGNORE_NESTED_CHANGES, isTicketBranch, runGit, safeGit, ticketBranches } from '../safe-git.ts';
import { slugOf } from '../watch/project-branch.ts';
import type { Ctx } from '../watch/types.ts';
import { committedFile } from './card-branch.ts';
import type { CardNames, CardWorktree, NotTaken } from './card-types.ts';
import { hasConflictMarkers } from './core/conflict-markers.ts';
import { withDetails } from './core/decisions/stops.ts';
import { noteFileText } from './core/note.ts';
import { halfWrittenFiles } from './half-written.ts';
import {
  branchesOnGithub,
  branchIsGone,
  fetchedMain,
  fetchNewestMain,
  isAheadOfMain,
  makeBranchFromGithub,
  mergeNewestMain,
  newestOfBranch,
  nulSeparated,
} from './mirror-git.ts';
import {
  deleteInside,
  madeWorktreeAt,
  readInside,
  refuseUnsafeClone,
  refuseUnsafeWorktree,
  writeInside,
  type MadeWorktree,
} from './worktree-safety.ts';
import { changesBetween } from './worktree-snapshots.ts';

type WorktreeGit = (...args: string[]) => string;
type WorktreeChecks = Pick<CardWorktree, 'refuseUnsafe' | 'isOnBranch' | 'mainInBranch'> & { git: WorktreeGit };
type UnfinishedWork = Pick<CardWorktree, 'removeIndexLock' | 'deleteHalfWritten' | 'undoConflict' | 'saveUnfinished'>;
type BranchChanges = Pick<
  CardWorktree,
  'commitNote' | 'mergeBase' | 'takeFromGithub' | 'clearScratch' | 'putBack' | 'undoFiles'
> &
  UnfinishedWork;
export type BranchOfCard = {
  names: CardNames;
  isInClone: boolean;
  isOnGithub: boolean;
  // Only in the clone, and without commits of its own.
  isUnused: boolean;
  // Whether its commits changed something in that folder.
  has(folder: string): boolean;
};
type Committing = {
  git: WorktreeGit;
  gitAsUser: WorktreeGit;
  refuseUnsafeCommit: () => void;
  message: ReturnType<typeof commitMessagesFor>;
};

const SCRATCH = '.scratch';
const PLAIN_FILE_WITH_SIZE = /^100\d{3} blob \S+ +(\d+)\t(.+)$/s;
const TOO_LARGE = new Set(['ERR_FS_FILE_TOO_LARGE', 'ERR_STRING_TOO_LONG']);

export function cardNames({ ticket, title }: Pick<Card, 'ticket' | 'title'>): CardNames {
  const name = slugOf(title, 'card');
  return { ticket, slug: `${ticket.toLowerCase()}-${name}`, branch: `feat/${ticket}-${name}` };
}

export function namesOfBranch(ticket: string, branch: string): CardNames {
  return { ticket, slug: branch.slice(branch.indexOf('/') + 1).toLowerCase(), branch };
}

export function branchesOfCard(ctx: Ctx, ticket: string): BranchOfCard[] {
  const inClone = ticketBranches(ctx.clone, ticket);
  const onGithub = branchesOnGithub(ctx).filter((branch) => isTicketBranch(branch, ticket));
  return [...new Set([...inClone, ...onGithub])].map((branch) => {
    const isInClone = inClone.includes(branch);
    const isOnGithub = onGithub.includes(branch);
    const tips = [
      ...(isInClone ? [ctx.host.take(ctx.clone, branch)] : []),
      ...(isOnGithub ? [`refs/remotes/origin/${branch}`] : []),
    ];
    return {
      names: namesOfBranch(ticket, branch),
      isInClone,
      isOnGithub,
      isUnused: !isOnGithub && !tips.some((tip) => isAheadOfMain(ctx, tip)),
      has: (folder) => tips.some((tip) => isAheadOfMain(ctx, tip, folder)),
    };
  });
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

// The worktree of a branch that is there already, as it was left. Made again when its folder is gone or half made.
export function openWorktree(ctx: Ctx, names: CardNames): CardWorktree | NotTaken {
  refuseUnsafeClone(ctx);
  const { branch } = names;
  const entry = worktreeEntry(ctx.clone, branch);
  const { folder, isHalfMade } = entry ?? { folder: worktreeFolder(ctx, names), isHalfMade: false };
  if (lstatSync(folder, { throwIfNoEntry: false }) !== undefined) {
    if (entry === null || !isCardWorktree(ctx.clone, folder)) return notItsWorktree(folder, branch);
    if (!isHalfMade) {
      const opened = cardWorktree(ctx, names, madeWorktreeAt(folder));
      return opened.isOnBranch() ? opened : notItsWorktree(folder, branch);
    }
  }
  // The second one takes away git's own lock on a half-made worktree. One that the user locked stays.
  const force = isHalfMade ? ['--force', '--force'] : ['--force'];
  if (entry !== null) safeGit(ctx.clone, ['worktree', 'remove', ...force, folder]);
  return worktreeFromBranch(ctx, names);
}

function worktreeFromBranch(ctx: Ctx, names: CardNames): CardWorktree | NotTaken {
  const { ticket, branch } = names;
  if (!ticketBranches(ctx.clone, ticket).includes(branch)) {
    if (!branchesOnGithub(ctx).includes(branch)) return { cannot: branchIsGone(branch), isBranchGone: true };
    makeBranchFromGithub(ctx, branch);
  }
  const folder = worktreeFolder(ctx, names);
  safeGit(ctx.clone, ['worktree', 'add', '-q', folder, branch]);
  return cardWorktree(ctx, names, madeWorktreeAt(folder));
}

function notItsWorktree(folder: string, branch: string): NotTaken {
  return { cannot: `${folder} is not a worktree of temper's clone on ${branch}.`, isBranchGone: false };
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
    tip() {
      refuseUnsafeClone(ctx);
      return safeGit(ctx.clone, ['rev-parse', '--verify', `refs/heads/${branch}^{commit}`]);
    },
    isCodeChanged(from, to) {
      refuseUnsafe();
      return changesBetween(worktree.path, from, to).length > 0;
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
      return textInside(worktree.path, file);
    },
    lastText(file, upTo) {
      refuseUnsafe();
      return lastTextOf(worktree.path, git, file, upTo);
    },
    filesAt(commit) {
      refuseUnsafe();
      return new Set(nulSeparated(git('ls-tree', '-r', '-z', '--name-only', commit)));
    },
    fileSizesAt(commit) {
      refuseUnsafe();
      return plainFileSizes(nulSeparated(git('ls-tree', '-r', '-l', '-z', commit)));
    },
    mainInBranch(at) {
      refuseUnsafe();
      return mainInBranch(at);
    },
  };
}

function plainFileSizes(entries: readonly string[]): Map<string, number> {
  return new Map(
    entries.flatMap((entry): [string, number][] => {
      const [, size, file] = PLAIN_FILE_WITH_SIZE.exec(entry) ?? [];
      return file === undefined ? [] : [[file, Number(size)]];
    }),
  );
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
    putBack: (file, text) => putBack(folder, file, text, { git, gitAsUser, refuseUnsafeCommit, message }),
    undoFiles(files, commit, what) {
      refuseUnsafeCommit();
      if (files.length === 0) return;
      putFilesBackTo(folder, commit, files);
      gitAsUser('commit', '-q', '-m', message(what));
    },
    ...unfinishedWork(folder, { git, gitAsUser, refuseUnsafeCommit, message }),
  };
}

// Through stdin, as a card can have more files than one command line holds.
function putFilesBackTo(folder: string, commit: string, files: readonly string[]): void {
  const restore = ['--literal-pathspecs', 'restore', `--source=${commit}`, '--staged', '--worktree'];
  const names = files.map((file) => `${file}\0`).join('');
  runGit(['-C', folder, ...restore, '--pathspec-from-file=-', '--pathspec-file-nul'], { input: names });
}

function putBack(
  folder: string,
  file: string,
  text: string,
  { git, gitAsUser, refuseUnsafeCommit, message }: Committing,
): void {
  refuseUnsafeCommit();
  if (textInside(folder, file) !== text) writeInside(folder, file, text);
  if (lastTextOf(folder, git, file, 'HEAD') === text) return;
  git('add', '-f', '--', file);
  gitAsUser('commit', '-q', '-m', message(`put ${file} back`), '--only', '--', file);
}

// As it was when it was last in the branch, up to that commit.
function lastTextOf(folder: string, git: WorktreeGit, file: string, upTo: string): string | null {
  const commit = git('log', '-1', '--diff-filter=AM', '--format=%H', upTo, '--', file).trim();
  return commit === '' ? null : committedFile(folder, commit, file);
}

function unfinishedWork(folder: string, { git, gitAsUser, refuseUnsafeCommit, message }: Committing): UnfinishedWork {
  return {
    removeIndexLock() {
      refuseUnsafeCommit();
      rmSync(pathInGitFolder(git, 'index.lock'), { force: true });
    },
    deleteHalfWritten() {
      refuseUnsafeCommit();
      for (const file of halfWrittenFiles(folder, SCRATCH)) deleteInside(folder, file);
    },
    undoConflict() {
      refuseUnsafeCommit();
      if (filesInConflict(folder, git).length === 0) return;
      git('merge', '--abort');
      const left = filesInConflict(folder, git);
      if (left.length > 0) throw new Error(`these files still have conflict markers: ${left.join(', ')}`);
    },
    saveUnfinished(worker, draft) {
      refuseUnsafeCommit();
      const files = draft === null ? changesOutsideScratch(git) : [...changesOutsideScratch(git), draft];
      stage(folder, files);
      if (git('diff-index', '--cached', '--ignore-submodules=none', '--name-only', 'HEAD') === '') return null;
      gitAsUser('commit', '-q', '-m', message(`save the unfinished work of ${worker}`));
      return git('rev-parse', 'HEAD').trim();
    },
  };
}

// A role can stage a file with its conflict markers still in it, and then git takes the conflict for solved.
function filesInConflict(folder: string, git: WorktreeGit): string[] {
  const unmerged = nulSeparated(git('diff', '--name-only', '--diff-filter=U', '-z', IGNORE_NESTED_CHANGES));
  const marked = changesOutsideScratch(git).filter((file) => hasConflictMarkers(textInside(folder, file) ?? ''));
  return [...new Set([...unmerged, ...marked, ...markedInStagedScratch(git)])];
}

// A commit takes what is staged in .scratch/ too. With no merge under way, markers there are a role's own quote.
function markedInStagedScratch(git: WorktreeGit): string[] {
  if (!existsSync(pathInGitFolder(git, 'MERGE_HEAD'))) return [];
  const flags = ['--cached', '--name-only', '--diff-filter=AMT', '--ignore-submodules=all', '-z'];
  const staged = nulSeparated(git('diff-index', ...flags, 'HEAD', '--', SCRATCH));
  return staged.filter((file) => hasConflictMarkers(git('cat-file', 'blob', `:${file}`)));
}

function pathInGitFolder(git: WorktreeGit, name: string): string {
  return git('rev-parse', '--path-format=absolute', '--git-path', name).trim();
}

function textInside(folder: string, file: string): string | null {
  try {
    return readInside(folder, file).toString();
  } catch (err) {
    const { code = '' } = err as NodeJS.ErrnoException;
    if (TOO_LARGE.has(code)) throw new Error(`${file} is too large to read`, { cause: err });
    return null;
  }
}

function stageScratchAsAt(git: WorktreeGit, base: string): void {
  git('reset', '-q');
  git('restore', `--source=${base}`, '--staged', '--', SCRATCH);
}

// git add looks into a nested repo for changes, which runs the programs that repo's config names.
function stage(folder: string, files: readonly string[]): void {
  const names = files.map((file) => `${file}\0`).join('');
  runGit(['-C', folder, 'update-index', '--add', '--remove', '-z', '--stdin'], { input: names });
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
