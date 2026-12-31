import { existsSync, readFileSync } from 'node:fs';
import type { GitHost } from './githost/github.ts';
import { HostError } from './githost/host-error.ts';
import { MirrorRefusal } from './githost/mirror.ts';
import { deleteBranch, removeWorktree } from './clone-worktrees.ts';
import type { PrRecord } from './prs.ts';
import { distrustedConfig, safeGit } from './safe-git.ts';
import { writeJson } from './watch/json-file.ts';
import { firstLine } from './watch/text.ts';

// Of a pull request that has ended, while GitHub could not say whether it has every commit. `tip`: the branch's commit
// then.
export type LeftBranch = {
  cardId: string;
  projectId: string;
  branch: string;
  number: number;
  url: string;
  tip: string;
};
export type LeftBranches = ReturnType<typeof leftBranches>;

type CleanUp = { clone: string; host: GitHost; say: (what: string) => void };
type Ended = Pick<LeftBranch, 'branch' | 'number'> & Partial<Pick<LeftBranch, 'tip'>>;
type Kept = { why: string; isGithubsFailure: boolean };

// One for each card.
export function leftBranches(file: string) {
  const all = (): LeftBranch[] => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []);
  const without = (id: string) => all().filter(({ cardId }) => cardId !== id);
  return {
    all,
    add: (left: LeftBranch) => writeJson(file, [...without(left.cardId), left]),
    drop: (cardId: string) => writeJson(file, without(cardId)),
  };
}

export function leftBranchOf(clone: string, { cardId, projectId, branch, number, url }: PrRecord): LeftBranch {
  return { cardId, projectId, branch, number, url, tip: tipOf(clone, branch) };
}

// The local worktree and branch of a pull request that has ended go, unless that would lose commits. `github-failed`
// is worth another try.
export function cleanUp(from: CleanUp, ended: Ended): 'over' | 'github-failed' {
  const { clone, host, say } = from;
  const { branch } = ended;
  const step = (name: string, what: string) => say(`${name} — ${what}`);
  const kept = whyKept(from, ended);
  if (kept !== null) {
    step('clone', `${branch} and its worktree are kept: ${kept.why}${kept.isGithubsFailure ? ', and tries again' : ''}`);
    return kept.isGithubsFailure ? 'github-failed' : 'over';
  }
  removeWorktree({ clone, host, step }, branch);
  if (hasBranch(clone, branch)) deleteBranch({ clone, host, step }, branch);
  return 'over';
}

// A card can write the clone's refs, so only GitHub says what GitHub has.
function whyKept({ clone, host }: CleanUp, { branch, number, tip }: Ended): Kept | null {
  const forGood = (why: string): Kept => ({ why, isGithubsFailure: false });
  try {
    const risky = distrustedConfig(clone, host.remote);
    if (risky) return forGood(`clone ${risky}`);
    if (!hasBranch(clone, branch)) return null;
    if (tip !== undefined && tipOf(clone, branch) !== tip) {
      return forGood('the branch has moved since its pull request ended');
    }
    return host.hasEveryCommit(clone, branch, number) ? null : forGood('it has commits that GitHub lacks');
  } catch (err) {
    return {
      why: `temper could not compare it with GitHub: ${firstLine(err)}`,
      isGithubsFailure: err instanceof HostError || err instanceof MirrorRefusal,
    };
  }
}

const tipOf = (clone: string, branch: string): string =>
  safeGit(clone, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]).trim();

// `git rev-parse` ends the same for a ref that is absent and for one that git can't read. `git symbolic-ref` ends with
// 1 for the first and 128 for the second.
const ENDED_WITH_NO = 1;
const statusOf = (err: unknown) => (err as { status?: unknown }).status;

function isAbsent(clone: string, ref: string): boolean {
  try {
    safeGit(clone, ['symbolic-ref', '-q', ref]);
    return false;
  } catch (err) {
    return statusOf(err) === ENDED_WITH_NO;
  }
}

function hasBranch(clone: string, branch: string): boolean {
  const ref = `refs/heads/${branch}`;
  try {
    safeGit(clone, ['rev-parse', '--verify', '-q', ref]);
    return true;
  } catch (err) {
    if (statusOf(err) === ENDED_WITH_NO && isAbsent(clone, ref)) return false;
    throw err;
  }
}
