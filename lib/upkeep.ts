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
import { COLUMN, LABEL } from './workflow.ts';
import { withTrailers } from './conventional.ts';

// A fence longer than any run of backticks in the log, so the log can't close it.
function fenced(text: string) {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((r) => r.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${text.trimEnd()}\n${fence}`;
}

function hasBranch(clone: string, branch: string) {
  try { safeGit(clone, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]); return true; } catch { return false; }
}

// The PR's local worktree and branch go once it is merged or closed.
function cleanUp({ clone, host, say }: { clone: string; host: GitHost; say: (what: string) => void }, branch: string) {
  const step = (name: string, what: string) => say(`${name} — ${what}`);
  removeWorktree({ clone, host, step }, branch);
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
  'done' | 'backlog' | 'review' | 'fix' | 'blocked' | 'conflict' | 'waiting' | 'updated' | 'skipped';

// `rec` is the PR's record in `prs`, the PR store. `clone` is the watcher's clone of the repo, whose worktree and
// branch go when the PR does. The caller has fetched the host's mirror this cycle: upkeep asks it whether main has
// moved, and fetches into a scratch clone only when it has.
// `handBack(card)` gives the card back to a person once it waits on one: In Review or Blocked.
// Returns what it did: 'done' | 'backlog' | 'review' | 'fix' | 'blocked' | 'conflict' | 'waiting' | 'updated' |
// 'skipped'.
export async function upkeepPr({
  rec, board, host, clone, prs, home = os.homedir(), events = () => {}, maxCiTries = 2, sessions = [], handBack = async () => {},
}: {
  rec: PrRecord; board: Board; host: GitHost; clone: string; prs: PrStore; home?: string;
  events?: (line: string) => void; maxCiTries?: number; sessions?: string[]; handBack?: (card: Card) => Promise<void>;
}): Promise<UpkeepResult> {
  const card = await board.getCard(rec.cardId);
  const say = (what: string) => events(`${card.ticket} upkeep: ${what}`);
  const fixing = (changes: Partial<PrRecord> = {}) => prs.update(rec.cardId, { ...changes, phase: 'fixing', noneSeen: 0 });

  // Merged or closed wins over anything else, a fix under way included.
  const state = host.prState(rec.number);
  if (state === 'merged' || state === 'closed') {
    const merged = state === 'merged';
    const to = merged ? COLUMN.done : COLUMN.backlog;
    if (card.column !== to) {
      await board.moveCard(card.id, to, merged ? `Merged: ${rec.url}` : `PR closed without merging: ${rec.url}`);
    }
    cleanUp({ clone, host, say }, rec.branch);
    prs.drop(rec.cardId);
    say(`${state} — ${rec.url}`);
    return merged ? 'done' : 'backlog';
  }

  // A fix under way, a PR left to the user, or a land waiting: the re-land puts the PR back on CI.
  if (rec.phase === 'fixing' || rec.phase === 'blocked' || card.labels.includes(LABEL.readyToLand)) return 'skipped';

  const main = host.defaultBranch();
  const merge = mainIsIn(host.mirror, main, rec.branch) ? 'current' : mergeMain({ rec, ticket: card.ticket, sessions, host, clone, home, main });
  if (merge === 'updated') {
    prs.update(rec.cardId, { phase: 'ci', noneSeen: 0 });
    say(`merged ${main} into ${rec.branch}`);
    return 'updated';
  }
  if (Array.isArray(merge)) {
    await board.comment(card.id, `Conflict: merging ${main} into ${rec.branch} conflicts in ${merge.join(', ')}`);
    // The comment above says why. A card already In Progress stays where it is.
    if (card.column !== COLUMN.inProgress) {
      await board.moveCard(card.id, COLUMN.inProgress, `Merging ${main} into ${rec.branch} conflicts`);
    }
    fixing();
    say(`conflict with ${main}`);
    return 'conflict';
  }

  const checks = host.checks(rec.number);
  // Right after a push the workflows may not have registered yet: no CI counts only when seen twice running.
  const noneSeen = checks === 'none' && rec.phase === 'ci' ? (rec.noneSeen ?? 0) + 1 : 0;
  if (rec.phase === 'ci' && (checks === 'green' || noneSeen >= 2)) {
    if (card.column !== COLUMN.inReview) {
      await board.moveCard(card.id, COLUMN.inReview, `PR: ${rec.url} — ${checks === 'green' ? 'CI green' : 'no CI'}`);
      await handBack(card);
    }
    prs.update(rec.cardId, { phase: 'review', noneSeen: 0 });
    return 'review';
  }
  if (noneSeen !== (rec.noneSeen ?? 0)) prs.update(rec.cardId, { noneSeen });
  if (checks === 'red') {
    const tries = rec.ciTries ?? 0;
    if (tries < maxCiTries) {
      await board.comment(card.id, `CI failed:\n\n${fenced(host.failedLog(rec.branch))}`);
      await board.moveCard(card.id, COLUMN.inProgress, `CI red: fix try ${tries + 1} of ${maxCiTries}`);
      fixing({ ciTries: tries + 1 });
      say(`CI red — fix try ${tries + 1} of ${maxCiTries}`);
      return 'fix';
    }
    // Left for the user: it is not checked again until it is landed again, merged or closed.
    await board.moveCard(card.id, COLUMN.blocked, `Needs you: CI still red after ${tries} fix tries: ${rec.url}`);
    await handBack(card);
    prs.update(rec.cardId, { phase: 'blocked', noneSeen: 0 });
    say('CI still red — blocked');
    return 'blocked';
  }
  return 'waiting';
}
