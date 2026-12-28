import { userIdentity } from '../land.ts';
import { runGit } from '../safe-git.ts';
import type { Ctx } from '../watch/types.ts';
import type { NotTaken } from './card-types.ts';

export type Merge = { commit: string } | { conflicts: string[] };
export type NewestBranch = { commit: string } | NotTaken;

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

// With a folder: has commits of its own that changed something in there.
export function isAheadOfMain(ctx: Ctx, commit: string, folder?: string): boolean {
  return hasCommitsBeyond(ctx, commit, `refs/remotes/origin/${ctx.main}`, folder);
}

export function makeBranchFromGithub(ctx: Ctx, branch: string): void {
  ctx.host.fetchInto(ctx.clone, [`refs/remotes/origin/${branch}:refs/heads/${branch}`]);
}

// `commit` may be shortened, and the mirror may not have it at all.
export function hasCommitOnGithub(ctx: Ctx, commit: string, branch: string): boolean {
  if (!branchesOnGithub(ctx).includes(branch)) return false;
  const commits = inMirror(ctx, 'rev-list', `refs/remotes/origin/${branch}`).split('\n');
  return commits.some((one) => one.startsWith(commit));
}

// How a commit of the clone stands to GitHub's branch, as the mirror last fetched it. 'apart' is a branch that has
// commits which this one lacks, and lacks this one.
export function standingOnGithub(ctx: Ctx, commit: string, branch: string): 'there' | 'ahead' | 'apart' | 'no-branch' {
  if (!branchesOnGithub(ctx).includes(branch)) return 'no-branch';
  const onGithub = `refs/remotes/origin/${branch}`;
  if (!hasCommitsBeyond(ctx, commit, onGithub)) return 'there';
  return hasCommitsBeyond(ctx, onGithub, commit) ? 'apart' : 'ahead';
}

export const branchIsGone = (branch: string): string => `The branch ${branch} is no longer on GitHub.`;

export function newestOfBranch(ctx: Ctx, branch: string): NewestBranch {
  ctx.host.fetch();
  if (!branchesOnGithub(ctx).includes(branch)) return { cannot: branchIsGone(branch), isBranchGone: true };
  const onGithub = `refs/remotes/origin/${branch}`;
  const mine = ctx.host.take(ctx.clone, branch);
  if (!hasCommitsBeyond(ctx, onGithub, mine)) return { commit: mine };
  if (hasCommitsBeyond(ctx, mine, onGithub)) {
    return {
      cannot: `The branch ${branch} on GitHub and temper's own copy of it each have commits that the other lacks.`,
      isBranchGone: false,
    };
  }
  const newest = inMirror(ctx, 'rev-parse', '--verify', `${onGithub}^{commit}`).trim();
  ctx.host.fetchInto(ctx.clone, [newest]);
  return { commit: newest };
}

function hasCommitsBeyond(ctx: Ctx, tip: string, other: string, folder?: string): boolean {
  const paths = folder === undefined ? [] : ['--', folder];
  return inMirror(ctx, 'rev-list', '--max-count=1', tip, `^${other}`, ...paths) !== '';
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
  // The .gitattributes on GitHub's main say how a file merges: a role could say its own always merge.
  const mergeTree = [`--attr-source=${newest}`, 'merge-tree', '--write-tree', '-z', '--name-only'];
  try {
    const [tree] = nulSeparated(inMirror(ctx, ...mergeTree, mine, newest));
    return { tree };
  } catch (err) {
    const { status, stdout } = err as { status: unknown; stdout: unknown };
    if (status !== CONFLICTED) throw err;
    return { conflicts: conflictsIn(String(stdout)) };
  }
}

// The tree and the conflicted files, an empty field, then the messages. A folder that was split conflicts in no file.
function conflictsIn(output: string): string[] {
  const filesEnd = output.indexOf('\0\0');
  const [, ...files] = output.slice(0, filesEnd).split('\0');
  return files.length > 0 ? files : [conflictMessages(output.slice(filesEnd)).join('; ')];
}

// Each message follows its type, and ends in a newline.
function conflictMessages(output: string): string[] {
  const fields = output.split('\0');
  const isMessage = (field: string, i: number) => field.endsWith('\n') && fields[i - 1].startsWith('CONFLICT');
  return fields.filter(isMessage).map((message) => message.trim());
}

function inMirror({ host }: Ctx, ...args: string[]): string {
  return runGit(['--git-dir', host.mirror, ...args], { maxBuffer: Infinity });
}

export function nulSeparated(output: string): string[] {
  return output.split('\0').filter(Boolean);
}
