// The git runs in a private scratch clone, as a land's does.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Board, Card } from './board.ts';
import { cleanUp, leftBranchOf, type LeftBranches } from './branch-clean-up.ts';
import { compareWithMain, type FailedCheck } from './githost/checks.ts';
import type { GitHost } from './githost/github.ts';
import { commitOf, isInBranch } from './githost/mirror.ts';
import { prText, userIdentity } from './land.ts';
import { statePaths } from './paths.ts';
import { baseOfPr, type PrRecord, type PrStore } from './prs.ts';
import { fillFromGithub, scratchGit } from './scratch-gates.ts';
import {
  notGivenToTeam, pullRequestStopped, pullRequestStoppedUntilMainIsRight, withDetails,
} from './team/core/decisions/stops.ts';
import { fenceLongerThanAnyIn } from './team/core/markdown.ts';
import {
  leftToYou, pullRequestEnded, readyToMerge, runsTheGates, waitsForChecks, waitsForMain,
} from './team/core/ticket/pull-request-story.ts';
import type { CardStory } from './team/core/ticket/story.ts';
import { temperStopped } from './team/core/ticket/story-changes.ts';
import { redact } from './events.ts';
import { withJsonForms } from './transcripts.ts';
import { cutTo, type NeedsYou } from './team/core/ticket/needs-you.ts';
import type { CardSpeaker } from './watch/card-speaker.ts';
import type { PrComments } from './watch/pr-comments.ts';
import { COLUMN, FOLLOWED_IN, KEPT_BY_USER, LABEL } from './workflow.ts';
import { mergeTicket, type ProjectTicketPr } from './ticket-merge.ts';
import { withTrailers } from './conventional.ts';

// What a comment has room for, with the words around it.
const CI_TEXT_KEPT = 9_000;
// GitHub may take this long to start the checks of a new commit.
const CHECKS_START_WITHIN_MS = 60_000;

function fenced(text: string) {
  const fence = fenceLongerThanAnyIn(text);
  return `${fence}\n${text.trimEnd()}\n${fence}`;
}

const logOf = (host: GitHost, { jobId }: FailedCheck) => (jobId === null ? null : host.jobLog(jobId));

function firstLogOf(host: GitHost, failed: FailedCheck[]) {
  for (const check of failed) {
    const log = logOf(host, check);
    if (log !== null) return log;
  }
  return '(GitHub has no log of these checks)';
}

// The names come first, and however many they are, the end of the log has room too.
function namesAndLog(checks: string[], log: string) {
  const names = cutTo(CI_TEXT_KEPT / 2, checks.join('\n'));
  return `${names}\n\n${log.slice(names.length - CI_TEXT_KEPT)}`;
}

// Merges origin/<base> into the PR's branch, in a scratch clone fetched from the host's mirror, so nothing a card
// wrote in the clone reaches the push. Returns 'current', 'updated', or the files in conflict.
function mergeBase({ rec, ticket, sessions, host, clone, home, base }: {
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

// 'cardless': the card is not on the board any more, so there is nothing to move or tell.
// 'fixing': its card is on its way back to the team.
export type UpkeepResult =
  'done' | 'backlog' | 'review' | 'blocked' | 'fixing' | 'waiting' | 'updated' | 'skipped' | 'cardless';

type RedCi = Pick<CardSpeaker, 'tell' | 'sendToTeam'> & {
  rec: PrRecord; card: Card; base: string; head: string; board: Board; host: GitHost; prs: PrStore;
  secrets: () => string[]; blockFor: (needs: NeedsYou) => Promise<void>; say: (what: string) => void;
};

async function followRedCi({
  rec, card, base, head, board, host, prs, secrets, tell, sendToTeam, blockFor, say,
}: RedCi): Promise<UpkeepResult> {
  const failed = host.failedChecks(head);
  const compared = compareWithMain(failed, host.ciFor(failed, commitOf(host.mirror, base)));
  if (compared.kind === 'none-failed') return 'waiting';
  if (compared.kind === 'main-goes-on') {
    // So that checks that pass by then make it ready to merge again.
    prs.update(rec.cardId, { phase: 'ci', noneSeen: 0 });
    await tell(card, waitsForMain(compared.check.name, base));
    return 'waiting';
  }
  const withoutSecrets = (text: string) => redact(text, withJsonForms(secrets()));
  // The end of a log is what says why.
  const endOf = (log: string) => withoutSecrets(log).slice(-CI_TEXT_KEPT);
  // A comment of its own, as NEEDS YOU keeps the start of a long text.
  const showFailure = (text: string) => board.comment(card.id, `CI failed:\n\n${fenced(text)}`);
  if (compared.kind === 'fails-too') {
    const { check } = compared;
    await showFailure(endOf(logOf(host, check) ?? `(GitHub has no log of ${check.name})`));
    await blockFor(pullRequestStoppedUntilMainIsRight(
      `The check ${check.name} failed on the pull request ${rec.url}, and it fails on ${base} too, so temper starts no `
      + 'fix.\nThe end of its log is in the comment above.', base));
    say(`${check.name} is red on ${base} too — blocked`);
    return 'blocked';
  }
  const [first, ...others] = failed.map(({ name }) => withoutSecrets(name));
  const checks: [string, ...string[]] = [first, ...others];
  const log = endOf(firstLogOf(host, failed));
  const failure = { reason: 'ci-failed', commit: head, checks, log } as const;
  const { isSent, whyNot } = await sendToTeam(card, { kind: 'landing-failed', failure });
  if (isSent) return 'fixing';
  await showFailure(namesAndLog(checks, log));
  const happened = `CI failed on the pull request ${rec.url}.\nThe comment above names the checks that failed, and has the `
    + 'end of a log, if GitHub has one.';
  await blockFor(pullRequestStopped(notGivenToTeam(happened, whyNot), rec.branch));
  say('CI red — blocked');
  return 'blocked';
}

// `rec` is the PR's record in `prs`, the PR store. `clone` is the watcher's clone of the repo, whose worktree and
// branch go when the PR does. The caller has fetched the host's mirror this cycle: upkeep asks it whether the base has
// moved, and fetches into a scratch clone only when it has.
// `left` gets the branch when GitHub could not say whether it can go.
// `followBase(card)` gives whether the pull request goes into another branch from now on, as its project is over.
// `whoWaits(card)` names the cards that wait for this one, or is empty.
// `handBack(card)` gives the card back to a person once it waits on one: In Review or Blocked.
export async function upkeepPr({
  rec, board, host, clone, prs, left, home = os.homedir(), events = () => {}, sessions = [], secrets, tell, block,
  sendToTeam, finishSending, takeNewComments, takeMoreComments, hasOpenComments,
  followBase, whoWaits, now, handBack = async () => {}, stopBuild = async () => {},
}: CardSpeaker & PrComments & {
  rec: PrRecord; board: Board; host: GitHost; clone: string; prs: PrStore;
  left: Pick<LeftBranches, 'add'>; home?: string;
  events?: (line: string) => void; sessions?: string[]; secrets: () => string[];
  followBase: (card: Card) => Promise<boolean>; whoWaits: (card: Card) => string; now: () => number;
  handBack?: (card: Card) => Promise<void>;
  stopBuild?: (why: string) => Promise<void>;
}): Promise<UpkeepResult> {
  const card = await board.findCard(rec.cardId);
  const say = (what: string) => events(`${card?.ticket ?? rec.branch} upkeep: ${what}`);

  // Merged or closed wins over anything else, a build under way included.
  const state = host.prState(rec.number);
  const forget = (how: 'merged' | 'closed') => {
    if (cleanUp({ clone, host, say }, rec) === 'github-failed') left.add(leftBranchOf(clone, rec));
    prs.drop(rec.cardId);
    say(`${how} — ${rec.url}`);
  };
  const end = async (ended: Card, how: 'merged' | 'closed'): Promise<UpkeepResult> => {
    await tell(ended, pullRequestEnded(how));
    // Before the move, or landing would give the move as the reason why temper stopped.
    if (ended.labels.includes(LABEL.readyToLand)) await board.unlabel(ended.id, LABEL.readyToLand);
    // The build can take long to stop, and the user may have moved the card.
    const column = await board.columnOf(ended.id);
    const to = how === 'merged' || column === COLUMN.done ? COLUMN.done : COLUMN.backlog;
    if (column !== null && column !== to) {
      const waiting = rec.kind === 'project-ticket' ? whoWaits(ended) : '';
      const closed = [`PR closed without merging: ${rec.url}`, waiting].filter(Boolean).join('\n\n');
      await board.moveCard(ended.id, to, how === 'merged' ? `Merged: ${rec.url}` : closed);
    }
    forget(how);
    return to === COLUMN.done ? 'done' : 'backlog';
  };
  if (state === 'merged' || state === 'closed') {
    await stopBuild(`its pull request was ${state}`);
    if (card !== null) return end(card, state);
    forget(state);
  }
  if (card === null) return 'cardless';
  if (card.column === COLUMN.done) return 'skipped';

  if (rec.phase === 'building') await takeMoreComments(card, rec);
  // A draft being built, a PR left to the user, or a land waiting: the land puts the PR on CI.
  if (['building', 'blocked'].includes(rec.phase) || card.labels.includes(LABEL.readyToLand)) return 'skipped';

  if (card.column === COLUMN.backlog) {
    await tell(card, temperStopped(`as the card was moved to ${COLUMN.backlog}`));
    // Last, so that a STATUS that Kaneo did not take is written at the next poll.
    prs.update(rec.cardId, { phase: 'blocked', noneSeen: 0 });
    say(`on hold — the card is in ${COLUMN.backlog}`);
    return 'skipped';
  }

  if (await finishSending(card)) return 'fixing';
  const comments = await takeNewComments(card, rec);
  if (comments !== 'none') return comments === 'sent' ? 'fixing' : 'blocked';

  const blockFor = async (needs: NeedsYou) => {
    await block(card, needs);
    prs.update(rec.cardId, { phase: 'blocked', noneSeen: 0 });
  };
  if (rec.kind === 'project-ticket' && await followBase(card)) return 'updated';
  const base = baseOfPr(rec, host.defaultBranch());
  const merge = isInBranch(host.mirror, base, rec.branch)
    ? 'current'
    : mergeBase({ rec, ticket: card.ticket, sessions, host, clone, home, base });
  if (merge === 'updated') {
    prs.update(rec.cardId, { phase: 'ci', noneSeen: 0 });
    await tell(card, waitsForChecks(rec.url, base));
    say(`merged ${base} into ${rec.branch}`);
    return 'updated';
  }
  if (Array.isArray(merge)) {
    const failure = { reason: 'conflict', files: merge } as const;
    const { isSent, whyNot } = await sendToTeam(card, { kind: 'landing-failed', failure });
    if (isSent) return 'fixing';
    const happened = withDetails(`Merging ${base} into ${rec.branch} conflicts in these files`, merge);
    await blockFor(pullRequestStopped(notGivenToTeam(happened, whyNot), rec.branch));
    say(`conflict with ${base} — blocked`);
    return 'blocked';
  }

  const head = host.headSha(rec.number);
  const checks = host.checks(head);
  // Right after a push the workflows may not have registered yet: no CI counts only when seen twice running.
  const noneSeen = checks === 'none' && rec.phase === 'ci' ? (rec.noneSeen ?? 0) + 1 : 0;
  const noneSince = noneSeen === 1 ? now() : rec.noneSince ?? now();
  const giveToUser = async (why: string, story: Partial<CardStory>): Promise<UpkeepResult> => {
    if (card.column !== COLUMN.inReview) {
      const column = await board.columnOf(card.id);
      if (column !== null && KEPT_BY_USER.has(column)) return 'skipped';
      await board.moveCard(card.id, COLUMN.inReview, `PR: ${rec.url} — ${why}`);
      await handBack(card);
    }
    await tell(card, story);
    prs.update(rec.cardId, { phase: 'review', noneSeen: 0 });
    return 'review';
  };
  const mergeIntoProject = async (ticketPr: ProjectTicketPr): Promise<UpkeepResult> => {
    const column = await board.columnOf(card.id);
    if (column === null || !FOLLOWED_IN.has(column)) return 'skipped';
    const text = prText(card, sessions);
    const merged = mergeTicket({ rec: ticketPr, head, text, host, hasOpenComments: () => hasOpenComments(card, rec) });
    switch (merged.kind) {
      case 'merged': return end(card, 'merged');
      case 'not-now': return 'waiting';
      case 'left-to-user': {
        const why = redact(merged.why, withJsonForms(secrets()));
        return giveToUser(why, leftToYou(why));
      }
      case 'gates-first':
        if (column !== COLUMN.inProgress) {
          await board.moveCard(card.id, COLUMN.inProgress, 'The gates run on its newest commit before the merge');
        }
        await tell(card, runsTheGates(base));
        // Last, as the card is landing's from then on.
        await board.label(card.id, LABEL.readyToLand);
        say(`the gates have not passed on ${head.slice(0, 7)} yet — ready to land`);
        return 'updated';
    }
  };
  if (rec.phase === 'ci' && (checks === 'green' || noneSeen >= 2)) {
    if (rec.kind !== 'project-ticket') return giveToUser(checks === 'green' ? 'CI green' : 'no CI', readyToMerge());
    const mayStillStart = checks === 'none' && now() - noneSince < CHECKS_START_WITHIN_MS;
    return mayStillStart ? 'waiting' : mergeIntoProject(rec);
  }
  if (noneSeen !== (rec.noneSeen ?? 0)) prs.update(rec.cardId, { noneSeen, noneSince });
  if (checks === 'red') {
    return await followRedCi({ rec, card, base, head, board, host, prs, secrets, tell, sendToTeam, blockFor, say });
  }
  return 'waiting';
}
