// This folder holds the only code that calls gh or pushes to a remote. Its git runs in the watcher's own bare mirror of
// the repo (lib/paths.ts mirrorDir), which card sessions can't write, and names GitHub by its url, never by a remote a
// config names: a card session's clone is only ever fetched from with its config's programs turned off, or
// fetched into from the mirror, never handed the credential. Before each git in the mirror its config is checked
// to hold only what the watcher wrote, so a mirror a card session planted or changed is refused.
import os from 'node:os';
import { mirrorDir } from '../paths.ts';
import { branchesOn } from './branches.ts';
import type { Ci, FailedCheck } from './checks.ts';
import { ciOn } from './ci.ts';
import { ensureClone } from './clone.ts';
import { conversationOn, type Conversation } from './conversation.ts';
import { defaultBranchOf, ghCalls } from './gh.ts';
import { mergePr, type MergeAnswer, type MergeWanted } from './merging.ts';
import { mirrorGit } from './mirror.ts';
import { pullRequestsOn, type FoundPr, type NewPr } from './pull-requests.ts';

export type GitHost = {
  repo: string;
  remote: string;
  mirror: string;
  defaultBranch(): string;
  fetch(): void;
  fetchInto(dir: string, refspecs?: string[]): void;
  take(dir: string, branch: string): string;
  push(sha: string, branch: string): void;
  pushBranch(dir: string, branch: string): void;
  hasEveryCommit(dir: string, branch: string, number: number): boolean;
  ensureClone(dir: string, main: string): void;
  createBranch(from: string, branch: string): void;
  findPr(head: string): FoundPr | null;
  openPr(pr: NewPr): { number: number; url: string };
  describePr(number: number, text: { title: string; body: string }): void;
  markReady(number: number): void;
  markDraft(number: number): void;
  prBase(number: number): string;
  retarget(number: number, base: string): void;
  mergePr(number: number, wanted: MergeWanted): MergeAnswer;
  prState(number: number | string): 'open' | 'merged' | 'closed';
  checks(headSha: string): 'red' | 'pending' | 'green' | 'none';
  failedChecks(sha: string): FailedCheck[];
  ciFor(checks: FailedCheck[], sha: string): Ci;
  headSha(number: number | string): string;
  jobLog(id: number): string | null;
  conversation: Conversation;
};

export function githubHost({
  repo, remote = `https://github.com/${repo}.git`, mirror = mirrorDir(os.homedir(), repo), gh = 'gh', env = process.env,
}: {
  repo: string; remote?: string; mirror?: string; gh?: string; env?: NodeJS.ProcessEnv;
}): GitHost {
  const calls = ghCalls(gh, env);
  const gitOfMirror = mirrorGit({ mirror, env });
  const branches = branchesOn(gitOfMirror, { remote, mirror });
  return {
    repo,
    remote,
    mirror,
    defaultBranch: () => defaultBranchOf(calls, repo),
    ...branches,
    ensureClone: (dir, main) => ensureClone({ git: gitOfMirror.git, fetchInto: branches.fetchInto, remote }, dir, main),
    ...pullRequestsOn(repo, calls),
    mergePr: (number, wanted) => mergePr(calls, repo, number, wanted),
    ...ciOn(repo, calls),
    conversation: conversationOn(repo, calls),
  };
}
