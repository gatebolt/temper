import { existsSync } from 'node:fs';
import path from 'node:path';
import { runGit } from '../safe-git.ts';
import type { Refusal } from './core/types.ts';
import { filesBetween } from './worktree-snapshots.ts';

// `baseCommit`: the newest commit of the base branch that the round's work has.
// `changedByBase`: the files the base branch had changed in what the round merged of it, if it merged any.
// `changedBefore`: the files the card had changed before the round.
export type Round = {
  worktree: string;
  startCommit: string;
  baseCommit: string;
  changedByBase: readonly string[];
  changedBefore: readonly string[];
};

type SessionCommit = { id: string; sessionIds: string[] };

const SESSION_IDS = '%(trailers:key=Temper-Sessions,valueonly,separator=%x2C)';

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
  const changedByBase = filesBetween(worktree, baseCommitAtStart, baseCommit);
  const changedBefore = filesBetween(worktree, baseCommitAtStart, startCommit);
  return { worktree, startCommit, baseCommit, changedByBase, changedBefore };
}

// A file came from the base when the base changed it, the card had not, and it is still as the base has it. A file that
// is as the base has it for any other reason is one where the round undid the card's own work.
export function changedInRound(round: Round, tree = 'HEAD'): string[] {
  const { worktree, startCommit, baseCommit, changedByBase, changedBefore } = round;
  const changed = filesBetween(worktree, startCommit, tree);
  if (changedByBase.length === 0) return changed;
  const differsFromBase = new Set(filesBetween(worktree, baseCommit, tree));
  const cardFiles = new Set(changedBefore);
  const cameFromBase = new Set(changedByBase.filter((file) => !cardFiles.has(file) && !differsFromBase.has(file)));
  return changed.filter((file) => !cameFromBase.has(file));
}

// A file that both another session and this round touched counts, and so does one that no commit explains.
export function changedInRoundNotOnlyByOthers(round: Round, roundSessionIds: readonly string[]): string[] {
  const { worktree, startCommit } = round;
  const isFromAnotherSession = ({ sessionIds }: SessionCommit) =>
    sessionIds.length > 0 && !sessionIds.some((id) => roundSessionIds.includes(id));
  const commits = commitsIn(worktree, `${startCommit}..HEAD`);
  const touchedByOthers = filesTouchedBy(worktree, commits.filter(isFromAnotherSession));
  const touchedByRound = filesTouchedBy(
    worktree,
    commits.filter((commit) => !isFromAnotherSession(commit)),
  );
  return changedInRound(round).filter((file) => touchedByRound.has(file) || !touchedByOthers.has(file));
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
