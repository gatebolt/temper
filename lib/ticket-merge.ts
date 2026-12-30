import { changesClaudeLoads } from './githost/claude-files.ts';
import type { GitHost } from './githost/github.ts';
import { commitOf, isInBranch } from './githost/mirror.ts';
import type { PrRecord } from './prs.ts';

export type ProjectTicketPr = Extract<PrRecord, { kind: 'project-ticket' }>;

// 'gates-first': the gates have not passed on this commit, as somebody pushed it or the base was merged in.
export type TicketMerge =
  | { kind: 'merged' | 'not-now' | 'gates-first' }
  | { kind: 'left-to-user'; why: string };

// Merges a ticket's pull request into its project branch, once its checks let it. `head` is the commit that the checks
// were read of.
export function mergeTicket({ rec, head, text, host, hasOpenComments }: {
  rec: ProjectTicketPr; head: string; text: { title: string; body: string };
  host: GitHost; hasOpenComments: () => boolean;
}): TicketMerge {
  // Another ticket can have been merged since the poll began.
  host.fetch();
  const isAsChecked = commitOf(host.mirror, rec.branch) === head && isInBranch(host.mirror, rec.base, rec.branch);
  if (!isAsChecked) return { kind: 'not-now' };
  const file = changesClaudeLoads(host, rec.base, rec.branch);
  if (file !== null) return { kind: 'left-to-user', why: `it changes ${file}, which Claude Code loads and runs` };
  if (hasOpenComments()) return { kind: 'left-to-user', why: 'a comment on it is still open' };
  if (head !== rec.gatedHead) return { kind: 'gates-first' };
  const answer = host.mergePr(rec.number, { base: rec.base, headSha: head, ...text });
  return typeof answer === 'string' ? { kind: answer } : { kind: 'left-to-user', why: answer.refused };
}
