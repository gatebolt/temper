import { existsSync, lstatSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Card } from '../board.ts';
import { isCardWorktree, worktreeEntry } from '../clone-worktrees.ts';
import { withTrailers } from '../conventional.ts';
import { IGNORE_NESTED_CHANGES, runGit, safeGit, ticketBranches, userIdentity } from '../safe-git.ts';
import { slugOf } from '../watch/project-branch.ts';
import { committedFile } from './card-branch.ts';
import type { CardNames, CardWorktree, NotTaken } from './card-types.ts';
import { hasConflictMarkers } from './core/conflict-markers.ts';
import { withDetails } from './core/decisions/stops.ts';
import { noteFileText } from './core/note.ts';
import { halfWrittenFiles } from './half-written.ts';
import {
  branchesOnGithub,
  branchIsGone,
  branchNamesOfCard,
  fetchedBase,
  fetchNewestBase,
  isAheadOfBase,
  makeBranchFromGithub,
  mergeNewestBase,
  newestOfBranch,
  nulSeparated,
} from './mirror-git.ts';
import type { ClonedRepo, OnBase } from './on-base.ts';
import { broughtByBase } from './own-changes.ts';
import { commitOfUndo } from './undo-commit.ts';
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
type WorktreeChecks = Pick<CardWorktree, 'refuseUnsafe' | 'isOnBranch' | 'baseInBranch'> & { git: WorktreeGit };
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

export function branchesOfCard(on: OnBase, card: Pick<Card, 'ticket' | 'type' | 'description'>): BranchOfCard[] {
  const { inClone, onGithub } = branchNamesOfCard(on, card);
  return [...new Set([...inClone, ...onGithub])].map((branch) => {
    const isInClone = inClone.includes(branch);
    const isOnGithub = onGithub.includes(branch);
    const tips = [
      ...(isInClone ? [on.host.take(on.clone, branch)] : []),
      ...(isOnGithub ? [`refs/remotes/origin/${branch}`] : []),
    ];
    return {
      names: namesOfBranch(card.ticket, branch),
      isInClone,
      isOnGithub,
      isUnused: !isOnGithub && !tips.some((tip) => isAheadOfBase(on, tip)),
      has: (folder) => tips.some((tip) => isAheadOfBase(on, tip, folder)),
    };
  });
}

export function existingBranch(repo: ClonedRepo, card: Pick<Card, 'ticket' | 'type' | 'description'>): string | null {
  refuseUnsafeClone(repo);
  const { inClone, onGithub } = branchNamesOfCard(repo, card);
  return inClone[0] ?? onGithub[0] ?? null;
}

const worktreeFolder = (repo: ClonedRepo, { slug }: CardNames) => path.join(repo.clone, '.claude', 'worktrees', slug);

export function folderInTheWay(repo: ClonedRepo, names: CardNames): string | null {
  refuseUnsafeClone(repo);
  const folder = worktreeFolder(repo, names);
  return lstatSync(folder, { throwIfNoEntry: false }) ? folder : null;
}

export function makeWorktree(on: OnBase, names: CardNames, start?: string): CardWorktree {
  const taken = folderInTheWay(on, names);
  if (taken !== null) throw new Error(`${taken} is already there`);
  const folder = worktreeFolder(on, names);
  safeGit(on.clone, ['branch', names.branch, start ?? fetchNewestBase(on)]);
  try {
    safeGit(on.clone, ['worktree', 'add', '-q', folder, names.branch]);
  } catch (err) {
    safeGit(on.clone, ['branch', '-q', '-D', names.branch]);
    throw err;
  }
  return cardWorktree(on, names, madeWorktreeAt(folder));
}

// The worktree of a branch that is there already, as it was left. Made again when its folder is gone or half made.
export function openWorktree(on: OnBase, names: CardNames): CardWorktree | NotTaken {
  refuseUnsafeClone(on);
  const { branch } = names;
  const entry = worktreeEntry(on.clone, branch);
  const { folder, isHalfMade } = entry ?? { folder: worktreeFolder(on, names), isHalfMade: false };
  if (lstatSync(folder, { throwIfNoEntry: false }) !== undefined) {
    if (entry === null || !isCardWorktree(on.clone, folder)) return notItsWorktree(folder, branch);
    if (!isHalfMade) {
      const opened = cardWorktree(on, names, madeWorktreeAt(folder));
      return opened.isOnBranch() ? opened : notItsWorktree(folder, branch);
    }
  }
  // The second one takes away git's own lock on a half-made worktree. One that the user locked stays.
  const force = isHalfMade ? ['--force', '--force'] : ['--force'];
  if (entry !== null) safeGit(on.clone, ['worktree', 'remove', ...force, folder]);
  return worktreeFromBranch(on, names);
}

function worktreeFromBranch(on: OnBase, names: CardNames): CardWorktree | NotTaken {
  const { ticket, branch } = names;
  if (!ticketBranches(on.clone, ticket).includes(branch)) {
    if (!branchesOnGithub(on).includes(branch)) return { cannot: branchIsGone(branch), isBranchGone: true };
    makeBranchFromGithub(on, branch);
  }
  const folder = worktreeFolder(on, names);
  safeGit(on.clone, ['worktree', 'add', '-q', folder, branch]);
  return cardWorktree(on, names, madeWorktreeAt(folder));
}

function notItsWorktree(folder: string, branch: string): NotTaken {
  return { cannot: `${folder} is not a worktree of temper's clone on ${branch}.`, isBranchGone: false };
}

function cardWorktree(on: OnBase, { ticket, branch }: CardNames, worktree: MadeWorktree): CardWorktree {
  const refuseUnsafe = () => refuseUnsafeWorktree(on, worktree);
  const git: WorktreeGit = (...args) => runGit(['-C', worktree.path, ...args], { maxBuffer: Infinity });
  const isOnBranch = () => git('branch', '--show-current').trim() === branch;
  const baseInBranch = (at = 'HEAD') => git('merge-base', at, fetchedBase(on)).trim();

  return {
    path: worktree.path,
    branch,
    refuseUnsafe,
    trustedPath: () => trustedPathOf(on, worktree),
    head() {
      refuseUnsafe();
      return git('rev-parse', 'HEAD').trim();
    },
    tip() {
      refuseUnsafeClone(on);
      return safeGit(on.clone, ['rev-parse', '--verify', `refs/heads/${branch}^{commit}`]);
    },
    broughtByBase: (since) => broughtByBase(worktree.path, since, fetchedBase(on)),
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
    ...branchChanges(on, { ticket, branch }, worktree.path, { git, refuseUnsafe, isOnBranch, baseInBranch }),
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
    baseInBranch(at) {
      refuseUnsafe();
      return baseInBranch(at);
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
  on: OnBase,
  { ticket, branch }: Pick<CardNames, 'ticket' | 'branch'>,
  folder: string,
  { git, refuseUnsafe, isOnBranch, baseInBranch }: WorktreeChecks,
): BranchChanges {
  const gitAsUser: WorktreeGit = (...args) => git(...userIdentity(on.clone), ...args);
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
      const merge = mergeNewestBase(on, branch, message(`merge ${on.base}`));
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
      const newest = newestOfBranch(on, branch);
      if ('cannot' in newest) return newest;
      fastForwardTo(newest.commit);
      return null;
    },
    clearScratch() {
      refuseUnsafeCommit();
      const base = baseInBranch();
      if (git('diff-tree', '--ignore-submodules=none', base, 'HEAD', '--', SCRATCH) === '') return;
      stageScratchAsAt(git, base);
      gitAsUser('commit', '-q', '-m', message(`put ${SCRATCH}/ back as it is on ${on.base}`));
    },
    putBack: (file, text) => putBack(folder, file, text, { git, gitAsUser, refuseUnsafeCommit, message }),
    undoFiles(files, commit, what) {
      refuseUnsafeCommit();
      if (files.length === 0) return;
      const identity = userIdentity(on.clone);
      fastForwardTo(commitOfUndo(folder, { files, asAt: commit, message: message(what), identity }));
    },
    ...unfinishedWork(folder, { git, gitAsUser, refuseUnsafeCommit, message }),
  };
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

function trustedPathOf(repo: ClonedRepo, worktree: MadeWorktree): string | null {
  try {
    refuseUnsafeWorktree(repo, worktree);
  } catch {
    return null;
  }
  return isCardWorktree(repo.clone, worktree.path) ? worktree.path : null;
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
