import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGit } from '../safe-git.ts';
import type { CommitRange } from './core/decisions/history.ts';
import { mergedTree } from './merged-tree.ts';
import { changesBetween, type FileChange } from './worktree-snapshots.ts';

// The newest main commit in the branch: at the start of the work, and at its end.
export type MainInBranch = { atStart: string; now: string };

// `byOthers` are the commits that others made in between, oldest first. A file that both they and the role changed is the
// role's own.
export function ownChanges(
  worktree: string,
  { from, to }: CommitRange,
  main: MainInBranch,
  byOthers: readonly CommitRange[] = [],
): FileChange[] {
  const changes = changesBetween(worktree, from, to);
  const unlikeMainAtStart = filesChanged(worktree, main.atStart, from);
  const unlikeMainNow = filesChanged(worktree, main.now, to);
  const notFromMain = changes.filter(({ file }) => unlikeMainAtStart.has(file) || unlikeMainNow.has(file));
  if (byOthers.length === 0) return notFromMain;
  const byRole = new Set(
    rangesBetween({ from, to }, byOthers).flatMap((range) => [...filesChanged(worktree, range.from, range.to)]),
  );
  return notFromMain.filter(({ file }) => byRole.has(file));
}

function rangesBetween({ from, to }: CommitRange, byOthers: readonly CommitRange[]): CommitRange[] {
  const ends = [...byOthers.map((range) => range.from), to];
  return [from, ...byOthers.map((range) => range.to)].map((start, i) => ({ from: start, to: ends[i] }));
}

type OwnMerge = CommitRange & { merged: string };

// `ownChanges` without what the role's own merges of main brought. A file that the card had changed before is like
// neither side after such a merge, so `ownChanges` alone takes it for the role's work.
export function changesOfRole(
  worktree: string,
  { from, to }: CommitRange,
  main: MainInBranch,
  byOthers: readonly CommitRange[],
): FileChange[] {
  const ownMerges = rangesBetween({ from, to: 'HEAD' }, byOthers).map((range) =>
    mergesOfMain(worktree, range, main.now),
  );
  const notByRole = ownMerges.flatMap((merges, i) => [...merges, ...byOthers.slice(i, i + 1)]);
  const besideMerges = ownChanges(worktree, { from, to }, main, notByRole).map(({ file }) => file);
  const byRole = new Set([...besideMerges, ...ownMerges.flat().flatMap((merge) => addedToMerge(worktree, merge))]);
  return ownChanges(worktree, { from, to }, main, byOthers).filter(({ file }) => byRole.has(file));
}

function mergesOfMain(worktree: string, { from, to }: CommitRange, main: string): OwnMerge[] {
  const args = ['--first-parent', '--merges', '--parents', '--reverse', to, `^${from}`];
  return runGit(['-C', worktree, 'rev-list', ...args], { maxBuffer: Infinity })
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split(' '))
    .filter(([, , merged]) => isIn(worktree, merged, main))
    .map(([merge, before, merged]) => ({ from: before, to: merge, merged }));
}

// What is not as git itself merges the two sides. A conflict is the role's to solve.
function addedToMerge(worktree: string, { from, to, merged }: OwnMerge): string[] {
  return inEmptyRepo(worktree, (repo) => {
    const git = (...args: string[]) => runGit(['--git-dir', repo, ...args], { maxBuffer: Infinity });
    const { tree, conflicts } = mergedTree(git, { mine: from, newest: merged });
    return [...filesChanged(repo, tree, to)].filter((file) => !conflicts.includes(file));
  });
}

// It has the commits of the worktree, and none of its config or attributes: a role could name a program there that git
// runs to merge.
function inEmptyRepo<T>(worktree: string, look: (repo: string) => T): T {
  const repo = mkdtempSync(join(tmpdir(), 'temper-merge-'));
  try {
    runGit(['init', '-q', '--bare', repo]);
    const inGit = (name: string) =>
      runGit(['-C', worktree, 'rev-parse', '--path-format=absolute', '--git-path', name]).trim();
    writeFileSync(join(repo, 'objects', 'info', 'alternates'), `${inGit('objects')}\n`);
    // Where the history of a shallow clone ends.
    if (existsSync(inGit('shallow'))) copyFileSync(inGit('shallow'), join(repo, 'shallow'));
    return look(repo);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

type ToUndo = { own: string[]; shared: string[] };

// The files that changed in that range outside `toKeep`. `shared` are those that changed in `toKeep` or on main too, so
// that putting them back would lose more than the unfinished work.
export function changesToUndo(
  worktree: string,
  range: CommitRange,
  main: MainInBranch,
  toKeep: readonly CommitRange[],
): ToUndo {
  const files = ownChanges(worktree, range, main, toKeep).map(({ file }) => file);
  const kept = [...toKeep, { from: main.atStart, to: main.now }];
  const inKept = new Set(kept.flatMap(({ from, to }) => [...filesChanged(worktree, from, to)]));
  return { own: files.filter((file) => !inKept.has(file)), shared: files.filter((file) => inKept.has(file)) };
}

// A merge that keeps the card's side of a file whole changes nothing on the card, yet it loses what main changed.
export function mainChangesNotTaken(worktree: string, upTo: string, main: MainInBranch): string[] {
  const unlikeMainNow = filesChanged(worktree, main.now, upTo);
  return [...filesChanged(worktree, main.atStart, main.now)].filter((file) => unlikeMainNow.has(file));
}

export function changedByCardAndMain(worktree: string, beforeRound: string, main: MainInBranch): string[] {
  const leftMainAt = whereCardLeftMain(worktree, beforeRound, main.atStart);
  if (leftMainAt === null) return [];
  const byMain = filesInCommits(worktree, leftMainAt, main.now);
  return [...filesInCommits(worktree, main.atStart, beforeRound)].filter((file) => byMain.has(file));
}

// Each merge of main moves the merge base. The main commits that the card's own commits stand on stay the same, and the
// oldest of them, which the others all hold, is where the card began. Null when the card has no commit yet.
function whereCardLeftMain(worktree: string, card: string, main: string): string | null {
  const commits = runGit(['-C', worktree, 'rev-list', '--boundary', card, `^${main}`], { maxBuffer: Infinity });
  const stoodOn = [...commits.matchAll(/^-(\S+)$/gm)].map(([, commit]) => commit);
  if (stoodOn.length === 0) return null;
  return runGit(['-C', worktree, 'merge-base', '--octopus', ...stoodOn]).trim();
}

// Only merges of main count, back from the newest commit to the first that is none.
export function broughtByMain(worktree: string, since: string, main: string): CommitRange | null {
  const args = ['--first-parent', '--parents', 'HEAD', `^${since}`];
  const commits = runGit(['-C', worktree, 'rev-list', ...args], { maxBuffer: Infinity })
    .trim()
    .split('\n');
  const newest = commits[0].split(' ')[0];
  let from = newest;
  for (const [, before, merged] of commits.map((line) => line.split(' '))) {
    if (merged === undefined || !isIn(worktree, merged, main)) break;
    from = before;
  }
  return from === newest ? null : { from, to: newest };
}

function isIn(worktree: string, commit: string, main: string): boolean {
  return runGit(['-C', worktree, 'rev-list', '--max-count=1', commit, `^${main}`]) === '';
}

// By commit, so a file counts too when a later merge or commit put it back.
function filesInCommits(worktree: string, after: string, upTo: string): Set<string> {
  const args = ['--no-merges', '--no-renames', '--name-only', '--format=', '-z', upTo, `^${after}`];
  const paths = ['--', '.', ':(exclude).scratch/'];
  const files = runGit(['-C', worktree, 'log', ...args, ...paths], { maxBuffer: Infinity });
  return new Set(files.split('\0').filter(Boolean));
}

function filesChanged(worktree: string, from: string, to: string): Set<string> {
  return new Set(changesBetween(worktree, from, to).map(({ file }) => file));
}
