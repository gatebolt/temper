import { readdirSync, readlinkSync } from 'node:fs';
import path from 'node:path';
import { runGit } from '../safe-git.ts';
import { committedFile } from './card-branch.ts';
import { nulSeparated } from './mirror-git.ts';

// As Claude Code 2.1 names the file that it writes before it puts it in place of another: its process, 12 digits.
const HALF_WRITTEN = /\.tmp\.\d+\.[0-9a-f]{12}$/;
// How git grep ends when no file has the text.
const NOT_FOUND = 1;

// Those that nobody can miss: neither in git nor named in the worktree. The folder `leftOut` is not looked at.
export function halfWrittenFiles(worktree: string, leftOut: string): string[] {
  const listing = ['ls-files', '--others', '--exclude-standard', '-z', '--', '.', `:(exclude)${leftOut}`];
  const untracked = nulSeparated(runGit(['-C', worktree, ...listing], { maxBuffer: Infinity }));
  return untracked.filter(
    (file) =>
      HALF_WRITTEN.test(file) &&
      committedFile(worktree, 'HEAD', file) === null &&
      !mayBeNamed(worktree, path.basename(file)),
  );
}

function mayBeNamed(worktree: string, name: string): boolean {
  // Every file on disk, also one that git ignores or that is in a nested repo. Then what is staged.
  const everyFile = ['--no-index', '--no-exclude-standard'];
  return mayFind(worktree, name, everyFile) || mayFind(worktree, name, ['--cached']) || mayBeLinkedTo(worktree, name);
}

// What git grep can't read it only says on stderr, so it may have missed the name there.
function mayFind(worktree: string, name: string, where: string[]): boolean {
  try {
    runGit(['-C', worktree, 'grep', '-qF', ...where, '-e', name]);
    return true;
  } catch (err) {
    const { status, stderr } = err as { status?: unknown; stderr?: unknown };
    return status !== NOT_FOUND || stderr !== '';
  }
}

function mayBeLinkedTo(worktree: string, name: string): boolean {
  try {
    return readdirSync(worktree, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isSymbolicLink())
      .some((link) => readlinkSync(path.join(link.parentPath, link.name)).includes(name));
  } catch {
    return true;
  }
}
