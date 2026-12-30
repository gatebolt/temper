import { changesClaudeLoads } from './githost/claude-files.ts';
import type { GitHost } from './githost/github.ts';
import { bringsIn, commitOf, isInBranch } from './githost/mirror.ts';
import type { PrRecord } from './prs.ts';

// Squashed, git would forget that main is in, and the same conflict would come back.
const NO_SQUASH = 'Use "Create a merge commit" there, not a squash';

export type ProjectTicketPr = Extract<PrRecord, { kind: 'project-ticket' }>;

// 'gates-first': the gates have not passed on this commit, as somebody pushed it or the base was merged in.
export type TicketMerge =
  | { kind: 'merged' | 'not-now' | 'gates-first' }
  | { kind: 'left-to-user'; why: string };

// Merges a ticket's pull request into its project branch, once its checks let it. `head` is the commit that the checks
// were read of.
export function mergeTicket({ rec, head, main, text, host, hasOpenComments }: {
  rec: ProjectTicketPr; head: string; main: string; text: { title: string; body: string };
  host: GitHost; hasOpenComments: () => boolean;
}): TicketMerge {
  // Another ticket can have been merged since the poll began.
  host.fetch();
  const isAsChecked = commitOf(host.mirror, rec.branch) === head && isInBranch(host.mirror, rec.base, rec.branch);
  if (!isAsChecked) return { kind: 'not-now' };
  // Asked of git at this moment, as a new computer has no record of what the card is for.
  const how = bringsIn(host.mirror, main, rec.branch, rec.base) ? 'merge' : 'squash';
  const leftToUser = (why: string): TicketMerge =>
    ({ kind: 'left-to-user', why: how === 'merge' ? `${why}. ${NO_SQUASH}` : why });
  const file = changesClaudeLoads(host, rec.base, rec.branch, main);
  if (file !== null) return leftToUser(`it changes ${file}, which Claude Code loads and runs`);
  if (hasOpenComments()) return leftToUser('a comment on it is still open');
  if (head !== rec.gatedHead) return { kind: 'gates-first' };
  const answer = host.mergePr(rec.number, { base: rec.base, headSha: head, how, ...text });
  return typeof answer === 'string' ? { kind: answer } : leftToUser(answer.refused);
}
