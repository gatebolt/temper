import { isUtf8 } from 'node:buffer';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import type { Card } from '../board.ts';
import { trustedWorktreeOf } from '../clone-worktrees.ts';
import { ticketBranches } from '../safe-git.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { isRunBranch } from '../workflow.ts';
import { namesOfBranch } from './card-worktree.ts';
import { screenshotsDir } from './core/card-files.ts';
import type { PrintedFile } from './core/project/bug-card.ts';
import { redacted } from './session-result.ts';
import { readInside } from './worktree-safety.ts';

// Of the screenshots of a run that is not cleared yet, those that hold text. One that can't be read is left out, as its
// name is on the card all the same.
export function printedFiles(o: CycleOptions, ctx: Ctx, qaCard: Card, names: readonly string[]): PrintedFile[] {
  return names.flatMap((name) => {
    try {
      const text = textIn(o, ctx, qaCard, name);
      return text === null ? [] : [{ name, text }];
    } catch {
      return [];
    }
  });
}

function textIn(o: CycleOptions, { clone }: Ctx, { ticket }: Card, name: string): string | null {
  const branch = ticketBranches(clone, ticket).find(isRunBranch);
  const worktree = branch === undefined ? null : trustedWorktreeOf(clone, branch);
  if (branch === undefined || worktree === null) return null;
  const file = path.join(screenshotsDir(namesOfBranch(ticket, branch).slug), name);
  const bytes = readInside(realpathSync(worktree), file, o.limits.uploadLimitBytes);
  if (!isUtf8(bytes) || bytes.includes(0)) return null;
  const text = redacted(bytes.toString(), o).replace(/\r\n?/g, '\n').trimEnd();
  return text === '' ? null : text;
}
