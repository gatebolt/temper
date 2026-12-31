import { lstatSync } from 'node:fs';
import path from 'node:path';
import { runGit } from '../safe-git.ts';
import type { Evidence } from './core/check-proof.ts';
import { readInside } from './worktree-safety.ts';

type ScreenshotsThatDoNotCount = Pick<Evidence, 'screenshotsNotThere' | 'screenshotsFromBefore'>;

export function screenshotsThatDoNotCount(
  worktree: string,
  startCommit: string,
  files: readonly string[],
): ScreenshotsThatDoNotCount {
  if (files.length === 0) return { screenshotsNotThere: [], screenshotsFromBefore: [] };
  const roundStart = commitSecond(worktree, startCommit);
  const there = files.filter((file) => hasContent(worktree, file));
  return {
    screenshotsNotThere: files.filter((file) => !there.includes(file)),
    screenshotsFromBefore: there.filter((file) => writtenSecond(worktree, file) < roundStart),
  };
}

function hasContent(worktree: string, file: string): boolean {
  try {
    return readInside(worktree, file).length > 0;
  } catch {
    return false;
  }
}

function writtenSecond(worktree: string, file: string): number {
  return Math.floor(lstatSync(path.join(worktree, file)).mtimeMs / 1000);
}

// git keeps the time of a commit in whole seconds.
function commitSecond(worktree: string, commit: string): number {
  return Number(runGit(['-C', worktree, 'show', '-s', '--format=%ct', commit]));
}
