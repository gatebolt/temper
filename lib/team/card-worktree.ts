import { lstatSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Card } from '../board.ts';
import { withTrailers } from '../conventional.ts';
import { userIdentity } from '../land.ts';
import {
  distrustedConfig,
  isTicketBranch,
  realish,
  runGit,
  safeGit,
  ticketBranches,
  worktreesDirProblem,
} from '../safe-git.ts';
import { slugOf } from '../watch/project-branch.ts';
import type { Ctx } from '../watch/types.ts';
import { committedFile } from './card-branch.ts';
import { noteText } from './core/note.ts';
import type { Invocation } from './core/types.ts';

export type CardNames = { ticket: string; slug: string; branch: string };
export type CardWorktree = {
  readonly path: string;
  readonly branch: string;
  head(): string;
  isOnBranch(): boolean;
  changedFiles(): string[];
  commitNote(invocation: Invocation): void;
  mergeBase(): { conflicts: string[] };
  clearScratch(): void;
  read(file: string): string | null;
  files(): Set<string>;
};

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

export function makeWorktree(ctx: Ctx, names: CardNames): CardWorktree {
  refuseUnsafeClone(ctx);
  const folder = path.join(ctx.clone, '.claude', 'worktrees', names.slug);
  if (lstatSync(folder, { throwIfNoEntry: false })) throw new Error(`${folder} is already there; remove it`);
  safeGit(ctx.clone, ['worktree', 'add', '-q', '-b', names.branch, folder, fetchNewestMain(ctx)]);
  return worktreeAt(ctx, names, realpathSync(folder));
}

function worktreeAt(ctx: Ctx, { ticket, branch }: CardNames, worktree: string): CardWorktree {
  const refuseUnsafe = () => refuseUnsafeWorktree(ctx, worktree);
  const git = (...args: string[]) => runGit(['-C', worktree, ...args], { maxBuffer: Infinity });
  const gitAsUser = (...args: string[]) => git(...userIdentity(ctx.clone), ...args);
  const message = (what: string, sessions: string[] = []) =>
    withTrailers(`chore(${ticket}): ${what}`, { card: ticket, sessions });

  return {
    path: worktree,
    branch,
    head() {
      refuseUnsafe();
      return git('rev-parse', 'HEAD').trim();
    },
    isOnBranch() {
      refuseUnsafe();
      return git('branch', '--show-current').trim() === branch;
    },
    changedFiles() {
      refuseUnsafe();
      // Looking for changes inside a nested repo would run the programs that its own config names.
      const flags = ['--porcelain', '-z', '--no-renames', '--untracked-files=all', '--ignore-submodules=dirty'];
      const entries = nulSeparated(git('status', ...flags, '--', '.', `:(exclude)${SCRATCH}`));
      return entries.map((entry) => entry.slice('XY '.length));
    },
    commitNote({ note, notePath, role, sessionId }) {
      if (note === null) return;
      refuseUnsafe();
      writeInside(worktree, notePath, noteText(note));
      git('add', '-f', '--', notePath);
      gitAsUser('commit', '-q', '-m', message(`add the note for the ${role}`, [sessionId]), '--only', '--', notePath);
    },
    mergeBase() {
      refuseUnsafe();
      const newest = fetchNewestMain(ctx);
      try {
        gitAsUser('merge', '-q', '-m', message(`merge ${ctx.main}`), newest);
        return { conflicts: [] };
      } catch (err) {
        const conflicts = new Set(nulSeparated(git('ls-files', '--unmerged', '-z', '--format=%(path)')));
        if (conflicts.size === 0) throw err;
        git('merge', '--abort');
        return { conflicts: [...conflicts] };
      }
    },
    clearScratch() {
      refuseUnsafe();
      if (git('ls-tree', 'HEAD', '--', SCRATCH) === '') return;
      git('reset', '-q');
      git('rm', '-r', '-q', '--cached', '--', SCRATCH);
      gitAsUser('commit', '-q', '-m', message(`remove ${SCRATCH}/ from git`));
    },
    read(file) {
      refuseUnsafe();
      return committedFile(worktree, 'HEAD', file);
    },
    files() {
      refuseUnsafe();
      return new Set(nulSeparated(git('ls-tree', '-r', '-z', '--name-only', 'HEAD')));
    },
  };
}

function refuseUnsafeClone({ clone, host }: Ctx): void {
  const problem = distrustedConfig(clone, host.remote) ?? worktreesDirProblem(clone);
  if (problem) throw new Error(`clone ${problem}; remove it`);
}

// A worktree has config of its own, and git run in one that lost its .git works on the clone around it.
function refuseUnsafeWorktree(ctx: Ctx, worktree: string): void {
  refuseUnsafeClone(ctx);
  const problem = distrustedConfig(worktree, ctx.host.remote);
  if (problem) throw new Error(`worktree ${worktree} ${problem}`);
  if (safeGit(worktree, ['rev-parse', '--show-toplevel']) !== worktree) {
    throw new Error(`${worktree} is no longer a git worktree`);
  }
}

function fetchNewestMain({ host, clone, main }: Ctx): string {
  host.fetch();
  host.fetchInto(clone);
  return runGit(['--git-dir', host.mirror, 'rev-parse', '--verify', `refs/remotes/origin/${main}^{commit}`]).trim();
}

function branchesOnGithub({ host }: Ctx): string[] {
  const list = ['for-each-ref', '--format=%(refname:lstrip=3)', 'refs/remotes/origin/'];
  return runGit(['--git-dir', host.mirror, ...list], { maxBuffer: Infinity }).split('\n');
}

function writeInside(worktree: string, file: string, text: string): void {
  const target = path.join(worktree, file);
  const folder = path.dirname(target);
  if (realish(folder) !== folder) throw new Error(`${path.dirname(file)} leads elsewhere through a symlink`);
  mkdirSync(folder, { recursive: true });
  rmSync(target, { force: true });
  writeFileSync(target, text, { flag: 'wx' });
}

function nulSeparated(output: string): string[] {
  return output.split('\0').filter(Boolean);
}
