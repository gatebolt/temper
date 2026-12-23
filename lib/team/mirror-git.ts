import { userIdentity } from '../land.ts';
import { runGit } from '../safe-git.ts';
import type { Ctx } from '../watch/types.ts';

export type Merge = { commit: string } | { conflicts: string[] };

const CONFLICTED = 1;

export function branchesOnGithub(ctx: Ctx): string[] {
  return inMirror(ctx, 'for-each-ref', '--format=%(refname:lstrip=3)', 'refs/remotes/origin/').split('\n');
}

export function fetchNewestMain(ctx: Ctx): string {
  ctx.host.fetch();
  return fetchedMain(ctx);
}

export function fetchedMain(ctx: Ctx): string {
  ctx.host.fetchInto(ctx.clone);
  return inMirror(ctx, 'rev-parse', '--verify', `refs/remotes/origin/${ctx.main}^{commit}`).trim();
}

// A merge in the worktree would go by what a role wrote in its config, and run the programs a nested repo's config
// names. The clone gets the commit, and its branch stays as it was.
export function mergeNewestMain(ctx: Ctx, branch: string, message: string): Merge {
  const newest = fetchNewestMain(ctx);
  const mine = ctx.host.take(ctx.clone, branch);
  if (inMirror(ctx, 'merge-base', mine, newest).trim() === newest) return { commit: mine };
  const merged = mergedTree(ctx, mine, newest);
  if ('conflicts' in merged) return merged;
  const commit = ['commit-tree', merged.tree, '-p', mine, '-p', newest, '-m', message];
  const sha = inMirror(ctx, ...userIdentity(ctx.clone), ...commit).trim();
  ctx.host.fetchInto(ctx.clone, [sha]);
  return { commit: sha };
}

function mergedTree(ctx: Ctx, mine: string, newest: string): { tree: string } | { conflicts: string[] } {
  const flags = ['--write-tree', '-z', '--name-only', '--no-messages'];
  try {
    const [tree] = nulSeparated(inMirror(ctx, 'merge-tree', ...flags, mine, newest));
    return { tree };
  } catch (err) {
    const { status, stdout } = err as { status: unknown; stdout: unknown };
    if (status !== CONFLICTED) throw err;
    const [, ...conflicts] = nulSeparated(String(stdout));
    return { conflicts };
  }
}

function inMirror({ host }: Ctx, ...args: string[]): string {
  return runGit(['--git-dir', host.mirror, ...args], { maxBuffer: Infinity });
}

export function nulSeparated(output: string): string[] {
  return output.split('\0').filter(Boolean);
}
