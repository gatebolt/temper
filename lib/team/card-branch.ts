import { existsSync } from 'node:fs';
import path from 'node:path';
import { SESSIONS_TRAILER } from '../conventional.ts';
import { runGit } from '../safe-git.ts';
import {
  splitBySession,
  withoutFilesFromBase,
  withoutFilesOnlyOthersTouched,
  type SessionCommit,
} from './core/round-files.ts';
import type { Refusal } from './core/types.ts';
import { filesBetween } from './worktree-snapshots.ts';

// `baseCommit`: the newest commit of the base branch that the round's work has.
export type Round = {
  worktree: string;
  startCommit: string;
  baseCommit: string;
  filesMergedFromBase: readonly string[];
  filesChangedBeforeRound: readonly string[];
};

const SESSION_IDS = `%(trailers:key=${SESSIONS_TRAILER},valueonly,separator=%x2C)`;

const git = (worktree: string, args: string[], input?: string) =>
  runGit(['-C', worktree, ...args], { input, maxBuffer: Infinity });

export function committedHandoff(worktree: string, file: string): { text: string } | Refusal | null {
  if (git(worktree, ['ls-tree', '-z', '--name-only', 'HEAD', '--', file]) !== '') {
    return { text: git(worktree, ['cat-file', 'blob', `HEAD:${file}`]) };
  }
  if (!existsSync(path.join(worktree, file))) return null;
  // The session that reads this is the next one, and its handoff has another path.
  return {
    refused: `the handoff at ${file} is not committed. Write yours at the path your rules give, and commit it with git add -f, in a commit of its own`,
  };
}

export function changedFiles(worktree: string, range: string): string[] {
  const [from, to] = range.split('..');
  return filesBetween(worktree, from, to);
}

// The watcher fetches the base to origin/*, where a card's worktree starts and what a conflict is merged from.
export function roundSince(worktree: string, startCommit: string, base: string): Round {
  const mergeBase = (one: string, other: string) => git(worktree, ['merge-base', one, other]).trim();
  const baseCommit = mergeBase('HEAD', `refs/remotes/origin/${base}`);
  const baseCommitAtStart = mergeBase(startCommit, baseCommit);
  return {
    worktree,
    startCommit,
    baseCommit,
    filesMergedFromBase: filesBetween(worktree, baseCommitAtStart, baseCommit),
    filesChangedBeforeRound: filesBetween(worktree, baseCommitAtStart, startCommit),
  };
}

export function changedInRound(round: Round, tree = 'HEAD'): string[] {
  const { worktree, startCommit, baseCommit, filesMergedFromBase } = round;
  const changed = filesBetween(worktree, startCommit, tree);
  if (filesMergedFromBase.length === 0) return changed;
  return withoutFilesFromBase(changed, { ...round, filesUnlikeBase: filesBetween(worktree, baseCommit, tree) });
}

export function changedInRoundNotOnlyByOthers(round: Round, roundSessionIds: readonly string[]): string[] {
  const { worktree, startCommit } = round;
  const { ofRound, ofOthers } = splitBySession(commitsIn(worktree, `${startCommit}..HEAD`), roundSessionIds);
  return withoutFilesOnlyOthersTouched(changedInRound(round), {
    byRound: filesTouchedBy(worktree, ofRound),
    byOthers: filesTouchedBy(worktree, ofOthers),
  });
}

function commitsIn(worktree: string, range: string): SessionCommit[] {
  return git(worktree, ['log', '-z', `--format=%H ${SESSION_IDS}`, range, '--'])
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [id, ...sessionIds] = line.split(/[\s,]+/).filter(Boolean);
      return { id, sessionIds };
    });
}

// A merge is compared with each of its parents: git's default shows no file for it.
function filesTouchedBy(worktree: string, commits: readonly SessionCommit[]): Set<string> {
  const options = ['-r', '-z', '--name-only', '--no-commit-id', '--no-renames', '--ignore-submodules=none'];
  const input = commits.map(({ id }) => `${id}\n`).join('');
  const names = git(worktree, ['diff-tree', '--stdin', '--root', '--diff-merges=separate', ...options], input);
  return new Set(names.split('\0').filter(Boolean));
}
