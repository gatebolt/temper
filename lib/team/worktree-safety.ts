import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cloneRefusal, distrustedConfig, realish, safeGit, worktreesDirProblem } from '../safe-git.ts';
import { requireRegular } from '../transcripts.ts';
import type { ClonedRepo } from './on-base.ts';

export type MadeWorktree = { path: string; gitFolder: string };

export function madeWorktreeAt(folder: string): MadeWorktree {
  return { path: realpathSync(folder), gitFolder: gitFoldersOf(folder).own };
}

export function refuseUnsafeClone({ clone, host }: ClonedRepo): void {
  const problem = distrustedConfig(clone, host.remote) ?? worktreesDirProblem(clone);
  if (problem) throw new Error(cloneRefusal(problem));
  if (gitFoldersOf(clone).shared !== gitFolderIn(clone)) {
    throw new Error(`clone ${clone} uses the .git of another repo; move it elsewhere, as its worktrees may hold work`);
  }
}

// A worktree has config of its own, and a role can delete its .git, or point it at the clone or another repo.
export function refuseUnsafeWorktree(repo: ClonedRepo, worktree: MadeWorktree): void {
  refuseUnsafeClone(repo);
  const problem = distrustedConfig(worktree.path, repo.host.remote);
  if (problem) throw new Error(`worktree ${worktree.path} ${problem}`);
  const { own, shared } = gitFoldersOf(worktree.path);
  if (own !== worktree.gitFolder || shared !== gitFolderIn(repo.clone)) {
    throw new Error(`${worktree.path} is no longer the git worktree that temper made`);
  }
}

// Git says of a worktree in the middle of a rebase that it is on no branch.
export function branchInRebase(folder: string): string | null {
  const gitFolder = realpathSync(gitFoldersOf(folder).own);
  for (const file of ['rebase-merge/head-name', 'rebase-apply/head-name']) {
    if (lstatSync(path.join(gitFolder, file), { throwIfNoEntry: false }) === undefined) continue;
    const [, branch] = /^refs\/heads\/(.+)$/m.exec(readInside(gitFolder, file, 4096).toString()) ?? [];
    return branch ?? null;
  }
  return null;
}

export function readInside(worktree: string, file: string, mostBytes = Infinity): Buffer {
  const target = path.join(worktree, file);
  if (realpathSync(target) !== target) throw new Error(`${file} leads elsewhere through a symlink`);
  requireRegular(target);
  const { size } = lstatSync(target);
  if (size > mostBytes) throw new Error(`it is too large to attach: ${size} bytes, and the limit is ${mostBytes}`);
  return readFileSync(target);
}

export function writeInside(worktree: string, file: string, text: string): void {
  const target = path.join(worktree, file);
  refuseSymlinkedFolder(worktree, file);
  mkdirSync(path.dirname(target), { recursive: true });
  rmSync(target, { force: true });
  writeFileSync(target, text, { flag: 'wx' });
}

// Only a plain file: a link or a folder with that name stays.
export function deleteInside(worktree: string, file: string): void {
  const target = path.join(worktree, file);
  refuseSymlinkedFolder(worktree, file);
  if (lstatSync(target, { throwIfNoEntry: false })?.isFile()) rmSync(target);
}

function refuseSymlinkedFolder(worktree: string, file: string): void {
  const folder = path.dirname(path.join(worktree, file));
  if (realish(folder) !== folder) throw new Error(`${path.dirname(file)} leads elsewhere through a symlink`);
}

const gitFolderIn = (clone: string) => path.join(realpathSync(clone), '.git');

function gitFoldersOf(folder: string): { own: string; shared: string } {
  const flags = ['--path-format=absolute', '--git-dir', '--git-common-dir'];
  const [own, shared] = safeGit(folder, ['rev-parse', ...flags]).split('\n');
  return { own, shared };
}
