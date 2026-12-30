import type { Card } from '../board.ts';
import { userIdentity } from '../land.ts';
import { isTicketBranch, runGit, ticketBranches } from '../safe-git.ts';
import { isRunBranch } from '../workflow.ts';
import type { NotTaken } from './card-types.ts';
import { isOneRoleCard } from './core/decisions/built-as.ts';
import type { ClonedRepo, OnBase } from './on-base.ts';

export type Merge = { commit: string } | { conflicts: string[] };
export type NewestBranch = { commit: string } | NotTaken;

const CONFLICTED = 1;

export function branchesOnGithub(repo: ClonedRepo): string[] {
  return inMirror(repo, 'for-each-ref', '--format=%(refname:lstrip=3)', 'refs/remotes/origin/').split('\n');
}

// A run without a pull request has a branch only in the clone, and the project branch has the Initiative's number too.
export function branchNamesOfCard(
  repo: ClonedRepo,
  { ticket, type }: Pick<Card, 'ticket' | 'type'>,
): { inClone: string[]; onGithub: string[] } {
  if (isOneRoleCard({ type })) return { inClone: ticketBranches(repo.clone, ticket).filter(isRunBranch), onGithub: [] };
  const onGithub = branchesOnGithub(repo).filter((branch) => isTicketBranch(branch, ticket));
  return { inClone: ticketBranches(repo.clone, ticket), onGithub };
}

export function fetchNewestBase(on: OnBase): string {
  on.host.fetch();
  return fetchedBase(on);
}

export function fetchedBase(on: OnBase): string {
  on.host.fetchInto(on.clone);
  return inMirror(on, 'rev-parse', '--verify', `refs/remotes/origin/${on.base}^{commit}`).trim();
}

// With a folder: has commits of its own that changed something in there.
export function isAheadOfBase(on: OnBase, commit: string, folder?: string): boolean {
  return hasCommitsBeyond(on, commit, `refs/remotes/origin/${on.base}`, folder);
}

// Whether a merge of the branch would change no file of `into`, as both are on GitHub now.
export function addsNothingTo(repo: ClonedRepo, into: string, branch: string): boolean {
  repo.host.fetch();
  const [target, tip] = [into, branch].map((name) => `refs/remotes/origin/${name}`);
  const filesAt = (commit: string) => inMirror(repo, 'rev-parse', '--verify', `${commit}^{tree}`).trim();
  const leftAt = inMirror(repo, 'merge-base', target, tip).trim();
  return [target, leftAt].map(filesAt).includes(filesAt(tip));
}

export function makeBranchFromGithub(repo: ClonedRepo, branch: string): void {
  repo.host.fetchInto(repo.clone, [`refs/remotes/origin/${branch}:refs/heads/${branch}`]);
}

// `commit` may be shortened, and the mirror may not have it at all.
export function hasCommitOnGithub(repo: ClonedRepo, commit: string, branch: string): boolean {
  if (!branchesOnGithub(repo).includes(branch)) return false;
  const commits = inMirror(repo, 'rev-list', `refs/remotes/origin/${branch}`).split('\n');
  return commits.some((one) => one.startsWith(commit));
}

// How a commit of the clone stands to GitHub's branch, as the mirror last fetched it. 'apart' is a branch that has
// commits which this one lacks, and lacks this one.
export function standingOnGithub(
  repo: ClonedRepo,
  commit: string,
  branch: string,
): 'there' | 'ahead' | 'apart' | 'no-branch' {
  if (!branchesOnGithub(repo).includes(branch)) return 'no-branch';
  const onGithub = `refs/remotes/origin/${branch}`;
  if (!hasCommitsBeyond(repo, commit, onGithub)) return 'there';
  return hasCommitsBeyond(repo, onGithub, commit) ? 'apart' : 'ahead';
}

export const branchIsGone = (branch: string): string => `The branch ${branch} is no longer on GitHub.`;

export function newestOfBranch(repo: ClonedRepo, branch: string): NewestBranch {
  repo.host.fetch();
  if (!branchesOnGithub(repo).includes(branch)) return { cannot: branchIsGone(branch), isBranchGone: true };
  const onGithub = `refs/remotes/origin/${branch}`;
  const mine = repo.host.take(repo.clone, branch);
  if (!hasCommitsBeyond(repo, onGithub, mine)) return { commit: mine };
  if (hasCommitsBeyond(repo, mine, onGithub)) {
    return {
      cannot: `The branch ${branch} on GitHub and temper's own copy of it each have commits that the other lacks.`,
      isBranchGone: false,
    };
  }
  const newest = inMirror(repo, 'rev-parse', '--verify', `${onGithub}^{commit}`).trim();
  repo.host.fetchInto(repo.clone, [newest]);
  return { commit: newest };
}

function hasCommitsBeyond(repo: ClonedRepo, tip: string, other: string, folder?: string): boolean {
  const paths = folder === undefined ? [] : ['--', folder];
  return inMirror(repo, 'rev-list', '--max-count=1', tip, `^${other}`, ...paths) !== '';
}

// A merge in the worktree would go by what a role wrote in its config, and run the programs a nested repo's config
// names. The clone gets the commit, and its branch stays as it was.
export function mergeNewestBase(on: OnBase, branch: string, message: string): Merge {
  const newest = fetchNewestBase(on);
  const mine = on.host.take(on.clone, branch);
  if (inMirror(on, 'merge-base', mine, newest).trim() === newest) return { commit: mine };
  const merged = mergedTree(on, mine, newest);
  if ('conflicts' in merged) return merged;
  const commit = ['commit-tree', merged.tree, '-p', mine, '-p', newest, '-m', message];
  const sha = inMirror(on, ...userIdentity(on.clone), ...commit).trim();
  on.host.fetchInto(on.clone, [sha]);
  return { commit: sha };
}

function mergedTree(repo: ClonedRepo, mine: string, newest: string): { tree: string } | { conflicts: string[] } {
  // The .gitattributes of the base on GitHub say how a file merges: a role could say its own always merge.
  const mergeTree = [`--attr-source=${newest}`, 'merge-tree', '--write-tree', '-z', '--name-only'];
  try {
    const [tree] = nulSeparated(inMirror(repo, ...mergeTree, mine, newest));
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

function inMirror({ host }: ClonedRepo, ...args: string[]): string {
  return runGit(['--git-dir', host.mirror, ...args], { maxBuffer: Infinity });
}

export function nulSeparated(output: string): string[] {
  return output.split('\0').filter(Boolean);
}
