// The Flow lead's git on a card: its worktree, a wip commit, merging the base in, and clearing .scratch before a
// land. Card sessions can write the clone's .git, so its config is checked before each step, as the land does.
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Card } from '../board.ts';
import { userIdentity } from '../land.ts';
import { distrustedConfig, gitHead, isolatedGitEnv, runGit, worktreesDirProblem } from '../safe-git.ts';
import type { Ctx } from '../watch/options.ts';
import { cardBranch, worktreeOf } from './branch.ts';

export type Worktree = { dir: string; branch: string; slug: string };

type Git = (dir: string, args: string[]) => string;

// git with the user's identity and none of their config, after the clone's config is checked.
function trustedGit(ctx: Ctx): Git {
  const risky = distrustedConfig(ctx.clone, ctx.host.remote);
  if (risky) throw new Error(`clone ${risky}; remove it`);
  const identity = userIdentity(ctx.clone);
  return (dir, args) => runGit([...identity, '-C', dir, ...args], { env: isolatedGitEnv() }).trim();
}

// The card's worktree on its branch, made from origin/<base> when the branch is new; one already there is reused.
// No `worktree prune`: it follows a symlink a card planted in .git/worktrees. A stale entry fails the add, said.
export function ensureWorktree(ctx: Ctx, card: Card, base: string): Worktree & { git: Git } {
  const git = trustedGit(ctx);
  const { branch, slug, exists } = cardBranch(ctx.clone, card);
  const dir = worktreeOf(ctx.clone, card.ticket, slug);
  if (existsSync(path.join(dir, '.git'))) return { dir, branch, slug, git };
  const problem = worktreesDirProblem(ctx.clone);
  if (problem) throw new Error(`clone ${problem}`);
  if (exists) git(ctx.clone, ['worktree', 'add', '-q', dir, branch]);
  else git(ctx.clone, ['worktree', 'add', '-q', '-b', branch, dir, `refs/remotes/origin/${base}`]);
  return { dir, branch, slug, git };
}

const isDirty = (dir: string) => {
  const { out, cut } = gitHead(dir, ['status', '--porcelain', '-z', '--untracked-files=all'], isolatedGitEnv());
  return Boolean(out || cut);
};

const STATUS_SHOWN = 20;

// The worktree's `git status --porcelain` as one log line: clean, or its entries, the first 20 of them.
export function statusLine(dir: string): string {
  const { out, cut } = gitHead(dir, ['status', '--porcelain', '--untracked-files=all'], isolatedGitEnv());
  const lines = out.split('\n').filter(Boolean);
  if (!lines.length && !cut) return 'clean';
  const more = lines.length > STATUS_SHOWN || cut ? '; and more' : '';
  return lines.slice(0, STATUS_SHOWN).join('; ') + more;
}

const SHA = /^[0-9a-f]{7,40}$/i;

// The lines the commits changed, summed from their diffstats, as a note line: recorded, never a trigger. Null when
// no sha is named; a sha git can't show makes it unknown.
export function linesChanged(clone: string, shas: string[]): string | null {
  const named = shas.map((s) => s.trim()).filter((s) => SHA.test(s));
  if (!named.length) return null;
  let out: string;
  try {
    out = gitHead(clone, ['show', '--shortstat', '--format=', ...named], isolatedGitEnv()).out;
  } catch {
    return 'Lines changed: unknown';
  }
  const sum = (what: RegExp) => [...out.matchAll(what)].reduce((n, m) => n + Number(m[1]), 0);
  const files = sum(/(\d+) files? changed/g);
  return `Lines changed: +${sum(/(\d+) insertions?/g)} −${sum(/(\d+) deletions?/g)} in ${files} file${files === 1 ? '' : 's'}`;
}

// Whatever a stopped session left uncommitted, kept on the branch so the retry starts from it.
export function wipCommit(wt: Worktree & { git: Git }, ticket: string) {
  if (!isDirty(wt.dir)) return false;
  wt.git(wt.dir, ['add', '-A']);
  wt.git(wt.dir, ['commit', '-q', '--no-verify', '-m', `chore(${ticket}): wip before retry`]);
  return true;
}

// 'conflict' leaves the worktree as it was before the merge; any other failure is thrown.
export function mergeBase(wt: Worktree & { git: Git }, base: string): 'merged' | 'conflict' {
  try {
    wt.git(wt.dir, ['merge', '-q', '--no-edit', '--no-verify', `refs/remotes/origin/${base}`]);
    return 'merged';
  } catch (err) {
    const { out, cut } = gitHead(wt.dir, ['ls-files', '--unmerged', '-z'], isolatedGitEnv());
    if (!out && !cut) throw err;
    wt.git(wt.dir, ['merge', '--abort']);
    return 'conflict';
  }
}

// .scratch/<slug> never lands: it goes in its own commit, if the branch has it.
export function removeScratch(wt: Worktree & { git: Git }, ticket: string) {
  const scratch = path.join('.scratch', wt.slug);
  wt.git(wt.dir, ['rm', '-r', '-q', '--ignore-unmatch', '--', scratch]);
  rmSync(path.join(wt.dir, scratch), { recursive: true, force: true });
  const staged = wt.git(wt.dir, ['diff', '--cached', '--name-only', '--', scratch]);
  if (!staged) return false;
  // Only the scratch path: anything else staged stays staged, out of this commit.
  wt.git(wt.dir, ['commit', '-q', '--no-verify', '-m', `chore(${ticket}): remove scratch`, '--', scratch]);
  return true;
}
