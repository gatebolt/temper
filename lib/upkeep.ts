// The git runs in a private scratch clone, as a land's does.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Board, Card } from './board.ts';
import { compareWithMain, type FailedCheck } from './githost/checks.ts';
import type { GitHost } from './githost/github.ts';
import { deleteBranch, removeWorktree, userIdentity } from './land.ts';
import { statePaths } from './paths.ts';
import type { PrRecord, PrStore } from './prs.ts';
import { distrustedConfig, runGit, safeGit } from './safe-git.ts';
import { scratchGit } from './scratch-gates.ts';
import { firstLine } from './watch/text.ts';
import { pullRequestStopped, pullRequestStoppedUntilMainIsRight, withDetails } from './team/core/decisions/stops.ts';
import { fenceLongerThanAnyIn } from './team/core/markdown.ts';
import { pullRequestEnded, readyToMerge, waitsForChecks, waitsForMain } from './team/core/ticket/story-changes.ts';
import { redact } from './events.ts';
import { withJsonForms } from './transcripts.ts';
import type { NeedsYou } from './team/core/ticket/needs-you.ts';
import type { CardSpeaker } from './watch/card-speaker.ts';
import { COLUMN, LABEL } from './workflow.ts';
import { withTrailers } from './conventional.ts';

// What a comment has room for, with the words around it.
const CI_LOG_KEPT = 9_000;

function fenced(text: string) {
  const fence = fenceLongerThanAnyIn(text);
  return `${fence}\n${text.trimEnd()}\n${fence}`;
}

// `git rev-parse` ends the same for a ref that is absent and for one that git can't read. `git symbolic-ref` ends with
// 1 for the first and 128 for the second.
const ENDED_WITH_NO = 1;
const statusOf = (err: unknown) => (err as { status?: unknown }).status;

function isAbsent(clone: string, ref: string) {
  try {
    safeGit(clone, ['symbolic-ref', '-q', ref]);
    return false;
  } catch (err) { return statusOf(err) === ENDED_WITH_NO; }
}

function hasBranch(clone: string, branch: string) {
  const ref = `refs/heads/${branch}`;
  try {
    safeGit(clone, ['rev-parse', '--verify', '-q', ref]);
    return true;
  } catch (err) {
    if (statusOf(err) === ENDED_WITH_NO && isAbsent(clone, ref)) return false;
    throw err;
  }
}

type CleanUp = { clone: string; host: GitHost; say: (what: string) => void };

// Why the pull request's local worktree and branch must stay, or null. A card can write the clone's refs, so only
// GitHub says what GitHub has.
function whyKept({ clone, host }: CleanUp, { branch, number }: PrRecord): string | null {
  try {
    const risky = distrustedConfig(clone, host.remote);
    if (risky) return `clone ${risky}`;
    if (!hasBranch(clone, branch) || host.hasEveryCommit(clone, branch, number)) return null;
    return 'it has commits that GitHub lacks';
  } catch (err) {
    return `temper could not compare it with GitHub: ${firstLine(err)}`;
  }
}

// The PR's local worktree and branch go once it is merged or closed, unless that would lose commits.
function cleanUp(from: CleanUp, rec: PrRecord) {
  const { clone, host, say } = from;
  const step = (name: string, what: string) => say(`${name} — ${what}`);
  const why = whyKept(from, rec);
  if (why !== null) return step('clone', `${rec.branch} and its worktree are kept: ${why}`);
  removeWorktree({ clone, host, step }, rec.branch);
  if (hasBranch(clone, rec.branch)) deleteBranch({ clone, host, step }, rec.branch);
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

// Main's commit as the mirror last fetched it from GitHub.
const mainCommit = (mirror: string, main: string) =>
  runGit(['--git-dir', mirror, 'rev-parse', '--verify', '-q', `refs/remotes/origin/${main}^{commit}`]).trim();

const logOf = (host: GitHost, { name, jobId }: FailedCheck) =>
  (jobId === null ? null : host.jobLog(jobId)) ?? `(GitHub has no log of ${name})`;

// Merges origin/<main> into the PR's branch, in a scratch clone fetched from the host's mirror, so nothing a card
// wrote in the clone reaches the push. Returns 'current', 'updated', or the files in conflict.
function mergeMain({ rec, ticket, sessions, host, clone, home, main }: {
  rec: PrRecord; ticket: string; sessions: string[]; host: GitHost; clone: string; home: string; main: string;
}): 'current' | 'updated' | [string, ...string[]] {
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

// 'cardless': the card is not on the board any more, so there is nothing to move or tell.
// 'fixing': its card is on its way back to the team.
export type UpkeepResult =
  'done' | 'backlog' | 'review' | 'blocked' | 'fixing' | 'waiting' | 'updated' | 'skipped' | 'cardless';

// `rec` is the PR's record in `prs`, the PR store. `clone` is the watcher's clone of the repo, whose worktree and
// branch go when the PR does. The caller has fetched the host's mirror this cycle: upkeep asks it whether main has
// moved, and fetches into a scratch clone only when it has.
// `handBack(card)` gives the card back to a person once it waits on one: In Review or Blocked.
export async function upkeepPr({
  rec, board, host, clone, prs, home = os.homedir(), events = () => {}, sessions = [], secrets, tell, block,
  sendToFix, finishSending, handBack = async () => {}, stopBuild = async () => {},
}: CardSpeaker & {
  rec: PrRecord; board: Board; host: GitHost; clone: string; prs: PrStore; home?: string;
  events?: (line: string) => void; sessions?: string[]; secrets: () => string[];
  handBack?: (card: Card) => Promise<void>;
  stopBuild?: (why: string) => Promise<void>;
}): Promise<UpkeepResult> {
  const card = await board.findCard(rec.cardId);
  const say = (what: string) => events(`${card?.ticket ?? rec.branch} upkeep: ${what}`);

  // Merged or closed wins over anything else, a build under way included.
  const state = host.prState(rec.number);
  const hasEnded = state === 'merged' || state === 'closed';
  if (hasEnded) await stopBuild(`its pull request was ${state}`);
  const forget = () => {
    cleanUp({ clone, host, say }, rec);
    prs.drop(rec.cardId);
    say(`${state} — ${rec.url}`);
  };
  if (card === null) {
    if (hasEnded) forget();
    return 'cardless';
  }
  if (hasEnded) {
    const merged = state === 'merged';
    const to = merged ? COLUMN.done : COLUMN.backlog;
    await tell(card, pullRequestEnded(state));
    // Before the move, or landing would give the move as the reason why temper stopped.
    if (card.labels.includes(LABEL.readyToLand)) await board.unlabel(card.id, LABEL.readyToLand);
    if (card.column !== to) {
      await board.moveCard(card.id, to, merged ? `Merged: ${rec.url}` : `PR closed without merging: ${rec.url}`);
    }
    forget();
    return merged ? 'done' : 'backlog';
  }

  // A draft being built, a PR left to the user, or a land waiting: the land puts the PR on CI.
  if (['building', 'blocked'].includes(rec.phase) || card.labels.includes(LABEL.readyToLand)) return 'skipped';

  if (await finishSending(card)) return 'fixing';

  const leaveToUser = async (happened: string) => {
    await blockFor(pullRequestStopped(happened, rec.branch));
  };
  const blockFor = async (needs: NeedsYou) => {
    await block(card, needs);
    prs.update(rec.cardId, { phase: 'blocked', noneSeen: 0 });
  };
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
    if (await sendToFix(card, { reason: 'conflict', files: merge })) return 'fixing';
    await leaveToUser(withDetails(`Merging ${main} into ${rec.branch} conflicts in these files`, merge));
    say(`conflict with ${main} — blocked`);
    return 'blocked';
  }

  const head = host.headSha(rec.number);
  const checks = host.checks(head);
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
    // The end of a log is what says why.
    const endOf = (log: string) => redact(log, withJsonForms(secrets())).slice(-CI_LOG_KEPT);
    // A comment of its own, as NEEDS YOU keeps the start of a long text.
    const showLog = (log: string) => board.comment(card.id, `CI failed:\n\n${fenced(log)}`);
    const failed = host.failedChecks(head);
    const compared = compareWithMain(failed, host.ciFor(failed, mainCommit(host.mirror, main)));
    if (compared.kind === 'none-failed') return 'waiting';
    if (compared.kind === 'main-goes-on') {
      // So that checks that pass by then make it ready to merge again.
      prs.update(rec.cardId, { phase: 'ci', noneSeen: 0 });
      await tell(card, waitsForMain(compared.check.name, main));
      return 'waiting';
    }
    if (compared.kind === 'fails-too') {
      const { check } = compared;
      await showLog(endOf(logOf(host, check)));
      await blockFor(pullRequestStoppedUntilMainIsRight(
        `The check ${check.name} failed on the pull request ${rec.url}, and it fails on ${main} too, so temper starts no `
        + 'fix. The end of its log is in the comment above.'));
      say(`${check.name} is red on ${main} too — blocked`);
      return 'blocked';
    }
    const log = endOf(host.failedLog(rec.branch, head));
    if (await sendToFix(card, { reason: 'ci-failed', commit: head, log })) return 'fixing';
    await showLog(log);
    await leaveToUser(`CI failed on the pull request ${rec.url}. The end of its log is in the comment above.`);
    say('CI red — blocked');
    return 'blocked';
  }
  return 'waiting';
}
