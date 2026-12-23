// The git runs in a private scratch clone, as a land's does.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Board, Card } from './board.ts';
import type { GitHost } from './githost/github.ts';
import { deleteBranch, removeWorktree, scratchGit, userIdentity } from './land.ts';
import { statePaths } from './paths.ts';
import type { PrRecord, PrStore } from './prs.ts';
import { runGit, safeGit } from './safe-git.ts';
import { pullRequestStopped, withDetails } from './team/core/decisions/stops.ts';
import { pullRequestEnded, readyToMerge, waitsForChecks } from './team/core/ticket/story-changes.ts';
import { redact } from './events.ts';
import { withJsonForms } from './transcripts.ts';
import type { CardSpeaker } from './watch/card-speaker.ts';
import { COLUMN, LABEL } from './workflow.ts';
import { withTrailers } from './conventional.ts';

// What a comment has room for, with the words around it.
const CI_LOG_KEPT = 9_000;

// A fence longer than any run of backticks in the log, so the log can't close it.
function fenced(text: string) {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((r) => r.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${text.trimEnd()}\n${fence}`;
}

function hasBranch(clone: string, branch: string) {
  try { safeGit(clone, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]); return true; } catch { return false; }
}

type CleanUp = { clone: string; host: GitHost; say: (what: string) => void; hasUnpushedCommits: boolean };

// The PR's local worktree and branch go once it is merged or closed.
function cleanUp({ clone, host, say, hasUnpushedCommits }: CleanUp, branch: string) {
  const step = (name: string, what: string) => say(`${name} — ${what}`);
  removeWorktree({ clone, host, step }, branch);
  if (hasUnpushedCommits) return step('clone', `${branch} is kept: its newest commits are not on GitHub`);
  if (hasBranch(clone, branch)) deleteBranch({ clone, host, step }, branch);
}

// Whether <main> is in the PR's branch, as the host's mirror last fetched them from GitHub: never the clone's refs,
// which a card can write. A ref missing there counts as moved, for the scratch clone to settle.
function mainIsIn(mirror: string, main: string, branch: string) {
  try {
    runGit(['--git-dir', mirror, 'merge-base', '--is-ancestor', `refs/remotes/origin/${main}`,
      `refs/remotes/origin/${branch}`]);
    return true;
  } catch { return false; }
}

// Merges origin/<main> into the PR's branch, in a scratch clone fetched from the host's mirror, so nothing a card
// wrote in the clone reaches the push. Returns 'current', 'updated', or the files in conflict.
function mergeMain({ rec, ticket, sessions, host, clone, home, main }: {
  rec: PrRecord; ticket: string; sessions: string[]; host: GitHost; clone: string; home: string; main: string;
}): 'current' | 'updated' | string[] {
  const dir = statePaths(home).upkeep;
  mkdirSync(dir, { recursive: true });
  const scratch = mkdtempSync(path.join(dir, `pr-${rec.number}-`));
  try {
    scratchGit(scratch, ['init', '-q']);
    scratchGit(scratch, ['remote', 'add', 'origin', host.remote]);
    host.fetch();
    host.fetchInto(scratch);
    let identity: string[] | undefined;
    const sg = (args: string[]) => scratchGit(scratch, args, (identity ??= userIdentity(clone)));
    try {
      sg(['merge-base', '--is-ancestor', `refs/remotes/origin/${main}`, `refs/remotes/origin/${rec.branch}`]);
      return 'current';
    } catch { /* main has moved on */ }
    sg(['checkout', '-q', '-b', rec.branch, `refs/remotes/origin/${rec.branch}`]);
    try {
      const message = withTrailers(`chore(${ticket}): merge main`, { card: ticket, sessions });
      sg(['merge', '-q', '-m', message, `refs/remotes/origin/${main}`]);
    } catch (err) {
      const files = sg(['diff', '--name-only', '--diff-filter=U', '-z']).split('\0').filter(Boolean);
      try { sg(['merge', '--abort']); } catch { /* nothing to abort */ }
      if (files.length) return files;
      throw err;
    }
    host.pushBranch(scratch, rec.branch);
    return 'updated';
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export type UpkeepResult =
  'done' | 'backlog' | 'review' | 'blocked' | 'waiting' | 'updated' | 'skipped';

// `rec` is the PR's record in `prs`, the PR store. `clone` is the watcher's clone of the repo, whose worktree and
// branch go when the PR does. The caller has fetched the host's mirror this cycle: upkeep asks it whether main has
// moved, and fetches into a scratch clone only when it has.
// `handBack(card)` gives the card back to a person once it waits on one: In Review or Blocked.
// `stopBuild(why)` stops the team that is still building the card, if there is one.
export async function upkeepPr({
  rec, board, host, clone, prs, home = os.homedir(), events = () => {}, sessions = [], secrets, tell, block,
  handBack = async () => {}, stopBuild = async () => {},
}: CardSpeaker & {
  rec: PrRecord; board: Board; host: GitHost; clone: string; prs: PrStore; home?: string;
  events?: (line: string) => void; sessions?: string[]; secrets: () => string[];
  handBack?: (card: Card) => Promise<void>;
  stopBuild?: (why: string) => Promise<void>;
}): Promise<UpkeepResult> {
  const card = await board.getCard(rec.cardId);
  const say = (what: string) => events(`${card.ticket} upkeep: ${what}`);
  const leaveToUser = async (happened: string) => {
    await block(card, pullRequestStopped(happened, rec.branch));
    prs.update(rec.cardId, { phase: 'blocked', noneSeen: 0 });
  };

  // Merged or closed wins over anything else, a build under way included.
  const state = host.prState(rec.number);
  if (state === 'merged' || state === 'closed') {
    const merged = state === 'merged';
    const to = merged ? COLUMN.done : COLUMN.backlog;
    await stopBuild(`its pull request was ${state}`);
    await tell(card, pullRequestEnded(state));
    // Before the move, or landing would give the move as the reason why temper stopped.
    if (card.labels.includes(LABEL.readyToLand)) await board.unlabel(card.id, LABEL.readyToLand);
    if (card.column !== to) {
      await board.moveCard(card.id, to, merged ? `Merged: ${rec.url}` : `PR closed without merging: ${rec.url}`);
    }
    // Asked again, as stopping the build made its last push.
    const { phase, hasUnpushedCommits = phase === 'building' } = prs.get(rec.cardId) ?? rec;
    cleanUp({ clone, host, say, hasUnpushedCommits }, rec.branch);
    prs.drop(rec.cardId);
    say(`${state} — ${rec.url}`);
    return merged ? 'done' : 'backlog';
  }

  // A draft being built, a PR left to the user, or a land waiting: the land puts the PR on CI.
  if (['building', 'blocked'].includes(rec.phase) || card.labels.includes(LABEL.readyToLand)) return 'skipped';

  const main = host.defaultBranch();
  const merge = mainIsIn(host.mirror, main, rec.branch)
    ? 'current'
    : mergeMain({ rec, ticket: card.ticket, sessions, host, clone, home, main });
  if (merge === 'updated') {
    prs.update(rec.cardId, { phase: 'ci', noneSeen: 0 });
    await tell(card, waitsForChecks(rec.url));
    say(`merged ${main} into ${rec.branch}`);
    return 'updated';
  }
  if (Array.isArray(merge)) {
    await leaveToUser(withDetails(`Merging ${main} into ${rec.branch} conflicts in these files`, merge));
    say(`conflict with ${main} — blocked`);
    return 'blocked';
  }

  const checks = host.checks(rec.number);
  // Right after a push the workflows may not have registered yet: no CI counts only when seen twice running.
  const noneSeen = checks === 'none' && rec.phase === 'ci' ? (rec.noneSeen ?? 0) + 1 : 0;
  if (rec.phase === 'ci' && (checks === 'green' || noneSeen >= 2)) {
    if (card.column !== COLUMN.inReview) {
      await board.moveCard(card.id, COLUMN.inReview, `PR: ${rec.url} — ${checks === 'green' ? 'CI green' : 'no CI'}`);
      await handBack(card);
    }
    await tell(card, readyToMerge());
    prs.update(rec.cardId, { phase: 'review', noneSeen: 0 });
    return 'review';
  }
  if (noneSeen !== (rec.noneSeen ?? 0)) prs.update(rec.cardId, { noneSeen });
  if (checks === 'red') {
    // Its end is what says why, so it goes in a comment of its own: NEEDS YOU keeps the start of a long text.
    const log = redact(host.failedLog(rec.branch), withJsonForms(secrets()));
    await board.comment(card.id, `CI failed:\n\n${fenced(log.slice(-CI_LOG_KEPT))}`);
    await leaveToUser(`CI failed on the pull request ${rec.url}. The end of its log is in the comment above.`);
    say('CI red — blocked');
    return 'blocked';
  }
  return 'waiting';
}
