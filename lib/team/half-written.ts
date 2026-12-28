import { readdirSync, readlinkSync } from 'node:fs';
import path from 'node:path';
import { runGit } from '../safe-git.ts';
import { committedFile } from './card-branch.ts';
import { nulSeparated } from './mirror-git.ts';

// As Claude Code 2.1 names the file that it writes before it puts it in place of another: its process, 12 digits.
const HALF_WRITTEN = /\.tmp\.\d+\.[0-9a-f]{12}$/;
// How git grep ends when no file has the text.
const NOT_FOUND = 1;

// Those that nobody can miss: neither in git nor named in the worktree. They are searched for together, so when one may
// be named, none is given. The folder `leftOut` is not looked at.
export function halfWrittenFiles(worktree: string, leftOut: string): string[] {
  const listing = ['ls-files', '--others', '--exclude-standard', '-z', '--', '.', `:(exclude)${leftOut}`];
  const untracked = nulSeparated(runGit(['-C', worktree, ...listing], { maxBuffer: Infinity }));
  const found = untracked.filter((file) => HALF_WRITTEN.test(file) && committedFile(worktree, 'HEAD', file) === null);
  const names = found.map((file) => path.basename(file));
  return found.length === 0 || mayBeNamed(worktree, names) ? [] : found;
}

function mayBeNamed(worktree: string, names: string[]): boolean {
  // Every file on disk, also one that git ignores or that is in a nested repo. Then what is staged.
  const everyFile = ['--no-index', '--no-exclude-standard'];
  return (
    mayFind(worktree, names, everyFile) || mayFind(worktree, names, ['--cached']) || mayBeLinkedTo(worktree, names)
  );
}

// What git grep can't read it only says on stderr, so it may have missed a name there.
function mayFind(worktree: string, names: string[], where: string[]): boolean {
  try {
    runGit(['-C', worktree, 'grep', '-qF', ...where, ...names.flatMap((name) => ['-e', name])]);
    return true;
  } catch (err) {
    const { status, stderr } = err as { status?: unknown; stderr?: unknown };
    return status !== NOT_FOUND || stderr !== '';
  }
}

function mayBeLinkedTo(worktree: string, names: string[]): boolean {
  try {
    return isLinkedTo(worktree, names);
  } catch {
    return true;
  }
}

// Never into a linked folder, as packages can link to each other in a circle. readdirSync with `recursive` goes there.
function isLinkedTo(folder: string, names: string[]): boolean {
  return readdirSync(folder, { withFileTypes: true }).some((entry) => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) return isLinkedTo(file, names);
    return entry.isSymbolicLink() && names.some((name) => readlinkSync(file).includes(name));
  });
}
