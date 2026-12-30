// The git runs in a private scratch clone, as a land's does.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { withTrailers } from './conventional.ts';
import type { GitHost } from './githost/github.ts';
import { userIdentity } from './safe-git.ts';
import { statePaths } from './paths.ts';
import type { PrRecord } from './prs.ts';
import { fillFromGithub, scratchGit } from './scratch-gates.ts';

// Merges origin/<base> into the PR's branch, in a scratch clone fetched from the host's mirror, so nothing a card
// wrote in the clone reaches the push. Returns 'current', 'updated', or the files in conflict.
export function mergeBase({ rec, ticket, sessions, host, clone, home, base }: {
  rec: PrRecord; ticket: string; sessions: string[]; host: GitHost; clone: string; home: string; base: string;
}): 'current' | 'updated' | [string, ...string[]] {
  const dir = statePaths(home).upkeep;
  mkdirSync(dir, { recursive: true });
  const scratch = mkdtempSync(path.join(dir, `pr-${rec.number}-`));
  try {
    fillFromGithub(scratch, host);
    let identity: string[] | undefined;
    const sg = (args: string[]) => scratchGit(scratch, args, (identity ??= userIdentity(clone)));
    try {
      sg(['merge-base', '--is-ancestor', `refs/remotes/origin/${base}`, `refs/remotes/origin/${rec.branch}`]);
      return 'current';
    } catch { /* the base has moved on */ }
    sg(['checkout', '-q', '-b', rec.branch, `refs/remotes/origin/${rec.branch}`]);
    try {
      const message = withTrailers(`chore(${ticket}): merge ${base}`, { card: ticket, sessions });
      sg(['merge', '-q', '-m', message, `refs/remotes/origin/${base}`]);
    } catch (err) {
      const [conflict, ...others] = sg(['diff', '--name-only', '--diff-filter=U', '-z']).split('\0').filter(Boolean);
      try { sg(['merge', '--abort']); } catch { /* nothing to abort */ }
      if (conflict !== undefined) return [conflict, ...others];
      throw err;
    }
    host.pushBranch(scratch, rec.branch);
    return 'updated';
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
