import { existsSync } from 'node:fs';
import path from 'node:path';
import { runGit } from '../safe-git.ts';
import type { Refusal } from './core/types.ts';
import { filesBetween } from './worktree-snapshots.ts';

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

// A file that both another session and this round touched counts, and so does one that no commit explains.
export function changedFilesNotOnlyByOthers(
  worktree: string,
  range: string,
  roundSessionIds: readonly string[],
): string[] {
  const isFromAnotherSession = ({ sessionIds }: SessionCommit) =>
    sessionIds.length > 0 && !sessionIds.some((id) => roundSessionIds.includes(id));
  const commits = commitsIn(worktree, range);
  const touchedByOthers = filesTouchedBy(worktree, commits.filter(isFromAnotherSession));
  const touchedByRound = filesTouchedBy(
    worktree,
    commits.filter((commit) => !isFromAnotherSession(commit)),
  );
  return changedFiles(worktree, range).filter((file) => touchedByRound.has(file) || !touchedByOthers.has(file));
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
