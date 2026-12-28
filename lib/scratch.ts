// The scratch clones that landing, upkeep and making a repo's clone delete as they end, unless the watcher is killed.
import { existsSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { mirrorsDir, reposDir, shareDir, statePaths } from './paths.ts';
import { pathProblem } from './vm/files.ts';

// A clone that the watcher is still making, or was killed over, in GitHost's ensureClone: it holds only what GitHub has.
export const HALF_MADE = /\.new-\w{6}$/;

// The real folders in `dir`: none when a link is in its place, or above it as far as `root`.
export function foldersIn(root: string, dir: string): string[] {
  if (!existsSync(dir) || pathProblem(root, dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name));
}

function leftIn(home: string): string[] {
  const { state, land, upkeep } = statePaths(home);
  const share = shareDir(home);
  const halfMade = foldersIn(share, reposDir(home)).flatMap((owner) => foldersIn(share, owner)
    .filter((dir) => HALF_MADE.test(dir))
    // One is only made while the repo has no clone. Beside a clone it is someone's own copy, such as app.new-backup.
    .filter((dir) => !existsSync(dir.replace(HALF_MADE, '')))
    // A repo can have such a name itself. Then it has a mirror, which is made before its clone.
    .filter((dir) => !existsSync(path.join(mirrorsDir(home), path.basename(owner), `${path.basename(dir)}.git`))));
  return [...foldersIn(state, land), ...foldersIn(state, upkeep), ...halfMade];
}

// Deletes those that a killed watcher left. Only for a watcher that holds the lock and has begun no work: one at work is
// using them.
export async function clearScratch(home: string): Promise<{ deleted: number; problems: { dir: string; err: Error }[] }> {
  const problems: { dir: string; err: Error }[] = [];
  const left = leftIn(home);
  for (const dir of left) {
    try {
      await rm(dir, { recursive: true, force: true });
    } catch (err) {
      problems.push({ dir, err: err as Error });
    }
  }
  return { deleted: left.length - problems.length, problems };
}
