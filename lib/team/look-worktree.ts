import { rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { reposDir, shareDir } from '../paths.ts';
import { safeGit } from '../safe-git.ts';
import { foldersIn } from '../scratch.ts';
import { pathProblem } from '../vm/files.ts';
import type { Ctx } from '../watch/types.ts';
import { committedFile } from './card-branch.ts';
import { SESSION_ID } from './core/line-format.ts';
import { madeWorktreeAt, refuseUnsafeClone, refuseUnsafeWorktree, writeInside } from './worktree-safety.ts';

export type LookWorktree = {
  path: string;
  refuseUnsafe(): void;
  writeNote(file: string, text: string): void;
  read(file: string): string | null;
  remove(): void;
};

const LOOK_NAME = new RegExp(`^look-${SESSION_ID}$`);

const worktreesOf = (clone: string) => path.join(clone, '.claude', 'worktrees');
// Git names a worktree in its own folder too, after the last part of the path.
const worktreeParentsOf = (clone: string) => [worktreesOf(clone), path.join(clone, '.git', 'worktrees')];

export function makeLookWorktree(ctx: Ctx, sessionId: string, tip: string): LookWorktree {
  refuseUnsafeClone(ctx);
  const name = `look-${sessionId}`;
  const folder = path.join(worktreesOf(ctx.clone), name);
  safeGit(ctx.clone, ['worktree', 'add', '-q', '--detach', folder, tip]);
  const worktree = madeWorktreeAt(folder);
  const refuseUnsafe = () => refuseUnsafeWorktree(ctx, worktree);
  return {
    path: worktree.path,
    refuseUnsafe,
    writeNote(file, text) {
      refuseUnsafe();
      writeInside(worktree.path, file, text);
    },
    read(file) {
      refuseUnsafe();
      return committedFile(worktree.path, 'HEAD', file);
    },
    remove: () => removeLook(ctx.clone, name),
  };
}

// Not with git, which refuses a worktree whose .git a session broke.
function removeLook(clone: string, name: string): void {
  for (const parent of worktreeParentsOf(clone)) {
    const problem = pathProblem(clone, parent);
    if (problem) throw new Error(problem);
    rmSync(path.join(parent, name), { recursive: true, force: true });
  }
}

// Those that a killed watcher left. Only for a watcher that holds the lock and has begun no work.
export async function deleteLookWorktrees(
  home: string,
): Promise<{ deleted: number; problems: { dir: string; err: Error }[] }> {
  const problems: { dir: string; err: Error }[] = [];
  const share = shareDir(home);
  const clones = foldersIn(share, reposDir(home)).flatMap((owner) => foldersIn(share, owner));
  const looks = clones.flatMap((clone) => looksLeftIn(share, clone));
  for (const folders of looks) {
    try {
      for (const folder of folders) await rm(folder, { recursive: true, force: true });
    } catch (err) {
      problems.push({ dir: folders[0], err: err as Error });
    }
  }
  return { deleted: looks.length - problems.length, problems };
}

// The folders of each look: its worktree, git's own, or both.
function looksLeftIn(share: string, clone: string): string[][] {
  const byName = new Map<string, string[]>();
  for (const folder of worktreeParentsOf(clone).flatMap((parent) => foldersIn(share, parent))) {
    const name = path.basename(folder);
    if (LOOK_NAME.test(name)) byName.set(name, [...(byName.get(name) ?? []), folder]);
  }
  return [...byName.values()];
}
