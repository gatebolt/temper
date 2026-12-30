import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { githubRepoOf } from '../board.ts';

const realOrSelf = (p: string) => { try { return realpathSync(p); } catch { return p; } };

const sameRepo = (a: string, b: string) => {
  if (a === b) return true;
  const x = githubRepoOf(a);
  const y = githubRepoOf(b);
  if (x && y) return x.toLowerCase() === y.toLowerCase();
  return !x && !y && existsSync(a) && existsSync(b) && realOrSelf(a) === realOrSelf(b);
};

// The card sessions' clone, made from the mirror (fetched first) on <main>, its origin GitHub's url so cards
// see origin/<branch>. Made beside `dir` and moved in, so a failure leaves nothing half made.
export function ensureClone(
  { git, fetchInto, remote }: { git(args: string[]): string; fetchInto(dir: string): void; remote: string },
  dir: string,
  main: string,
) {
  if (existsSync(dir)) {
    const have = git(['-C', dir, 'config', '--get', 'remote.origin.url']);
    if (!sameRepo(have, remote)) throw new Error(`${dir} is a clone of ${have}, not ${remote}`);
    return;
  }
  mkdirSync(path.dirname(dir), { recursive: true });
  const made = mkdtempSync(`${dir}.new-`);
  try {
    git(['init', '-q', made]);
    git(['-C', made, 'remote', 'add', 'origin', remote]);
    fetchInto(made);
    git(['-C', made, 'checkout', '-q', '-b', main, '--track', `refs/remotes/origin/${main}`]);
    renameSync(made, dir);
  } finally {
    rmSync(made, { recursive: true, force: true });
  }
}
