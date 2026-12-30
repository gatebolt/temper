import os from 'node:os';
import { mergeBase } from './base-merge.ts';
import type { Board, Card } from './board.ts';
import type { LeftBranches } from './branch-clean-up.ts';
import { redact } from './events.ts';
import type { GitHost } from './githost/github.ts';
import { isInBranch } from './githost/mirror.ts';
import { baseOfPr, type PrRecord, type PrStore } from './prs.ts';
import { endPullRequest, forgetPullRequest } from './pull-request-end.ts';
import { prText } from './push-ticket.ts';
import { followRedCi } from './red-checks.ts';
import { notGivenToTeam, pullRequestStopped, withDetails } from './team/core/decisions/stops.ts';
import type { NeedsYou } from './team/core/ticket/needs-you.ts';
import { leftToYou, readyToMerge, runsTheGates, waitsForChecks } from './team/core/ticket/pull-request-story.ts';
import { temperStopped } from './team/core/ticket/story-changes.ts';
import type { CardStory } from './team/core/ticket/story.ts';
import { mergeTicket, type ProjectTicketPr } from './ticket-merge.ts';
import { withJsonForms } from './transcripts.ts';
import type { CardSpeaker } from './watch/card-speaker.ts';
import type { PrComments } from './watch/pr-comments.ts';
import { COLUMN, FOLLOWED_IN, KEPT_BY_USER, LABEL } from './workflow.ts';

// GitHub may take this long to start the checks of a new commit.
const CHECKS_START_WITHIN_MS = 60_000;
const COMMENTS_ARE_NOT_READ =
  'temper does not read comments on this pull request yet: ' +
  `for a change, make a card in ${COLUMN.ready} under this Initiative`;

// 'cardless': the card is not on the board any more, so there is nothing to move or tell.
// 'fixing': its card is on its way back to the team.
export type UpkeepResult =
  'done' | 'backlog' | 'review' | 'blocked' | 'fixing' | 'waiting' | 'updated' | 'skipped' | 'cardless';

// `rec` is the PR's record in `prs`, the PR store. `clone` is the watcher's clone of the repo, whose worktree and
// branch go when the PR does. The caller has fetched the host's mirror this cycle: upkeep asks it whether the base has
// moved, and fetches into a scratch clone only when it has.
// `left` gets the branch when GitHub could not say whether it can go.
// `followBase(card)` gives whether the pull request goes into another branch from now on, as its project is over.
// `isOnHold(card)` gives whether the card's Epic or Initiative is Paused, or the project of a last pull request is not
// over: only the user's merge or close is followed then.
// `main` is the default branch, as the watcher knows it.
// `whoWaits(card)` names the cards that wait for this one, or is empty.
// `handBack(card)` gives the card back to a person once it waits on one: In Review or Blocked.
type Needed = CardSpeaker & PrComments & {
  rec: PrRecord; board: Board; host: GitHost; clone: string; main: string; prs: PrStore;
  left: Pick<LeftBranches, 'add'>; secrets: () => string[];
  followBase: (card: Card) => Promise<boolean>; isOnHold: (card: Card) => Promise<boolean>;
  whoWaits: (card: Card) => string; now: () => number;
};
type WithDefault = {
  home: string; sessions: string[];
  handBack: (card: Card) => Promise<void>; stopBuild: (why: string) => Promise<void>;
};
type Upkeep = Needed & WithDefault & { say: (what: string) => void };

export async function upkeepPr({
  home = os.homedir(), sessions = [], handBack = async () => {}, stopBuild = async () => {}, events = () => {},
  ...needed
}: Needed & Partial<WithDefault> & { events?: (line: string) => void }): Promise<UpkeepResult> {
  const { rec, board, host } = needed;
  const card = await board.findCard(rec.cardId);
  const say = (what: string) => events(`${card?.ticket ?? rec.branch} upkeep: ${what}`);
  const on: Upkeep = { ...needed, home, sessions, handBack, stopBuild, say };

  // Merged or closed wins over anything else, a build under way included.
  const state = host.prState(rec.number);
  if (state === 'merged' || state === 'closed') {
    await stopBuild(`its pull request was ${state}`);
    if (card !== null) return endPullRequest(on, card, state);
    forgetPullRequest(on, state);
  }
  if (card === null) return 'cardless';
  if (await isLeftAlone(on, card)) return 'skipped';
  return (await giveToTeam(on, card)) ?? followOpen(on, card);
}

async function isLeftAlone({ rec, isOnHold, takeMoreComments, tell, prs, say }: Upkeep, card: Card): Promise<boolean> {
  if (card.column === COLUMN.done || await isOnHold(card)) return true;

  if (rec.phase === 'building') await takeMoreComments(card, rec);
  // A draft being built, a PR left to the user, or a land waiting: the land puts the PR on CI.
  if (['building', 'blocked'].includes(rec.phase) || card.labels.includes(LABEL.readyToLand)) return true;

  if (card.column !== COLUMN.backlog) return false;
  await tell(card, temperStopped(`as the card was moved to ${COLUMN.backlog}`));
  // Last, so that a STATUS that Kaneo did not take is written at the next poll.
  prs.update(rec.cardId, { phase: 'blocked', noneSeen: 0 });
  say(`on hold — the card is in ${COLUMN.backlog}`);
  return true;
}

// Null when there is nothing for the team.
async function giveToTeam({ rec, finishSending, takeNewComments }: Upkeep, card: Card): Promise<UpkeepResult | null> {
  if (await finishSending(card)) return 'fixing';
  const comments = await takeNewComments(card, rec);
  if (comments === 'none') return null;
  return comments === 'sent' ? 'fixing' : 'blocked';
}

async function followOpen(on: Upkeep, card: Card): Promise<UpkeepResult> {
  const { rec, host, main, followBase } = on;
  if (rec.kind === 'project-ticket' && await followBase(card)) return 'updated';
  const base = baseOfPr(rec, main);
  // A project branch gets main from `bringMainIn`, once the gates pass on the two together.
  if (rec.kind !== 'project' && !isInBranch(host.mirror, base, rec.branch)) {
    const updated = await bringBaseIn(on, card, base);
    if (updated !== null) return updated;
  }
  return followChecks(on, card, base);
}

// Null when the branch turns out to have all of the base.
async function bringBaseIn(on: Upkeep, card: Card, base: string): Promise<UpkeepResult | null> {
  const { rec, sessions, host, clone, home, prs, tell, sendToTeam, say } = on;
  const merge = mergeBase({ rec, ticket: card.ticket, sessions, host, clone, home, base });
  if (merge === 'current') return null;
  if (merge === 'updated') {
    prs.update(rec.cardId, { phase: 'ci', noneSeen: 0 });
    await tell(card, waitsForChecks(rec.url, base));
    say(`merged ${base} into ${rec.branch}`);
    return 'updated';
  }
  const failure = { reason: 'conflict', files: merge } as const;
  const { isSent, whyNot } = await sendToTeam(card, { kind: 'landing-failed', failure });
  if (isSent) return 'fixing';
  const happened = withDetails(`Merging ${base} into ${rec.branch} conflicts in these files`, merge);
  await blockCard(on, card, pullRequestStopped(notGivenToTeam(happened, whyNot), rec.branch));
  say(`conflict with ${base} — blocked`);
  return 'blocked';
}

async function blockCard({ rec, block, prs }: Upkeep, card: Card, needs: NeedsYou): Promise<void> {
  await block(card, needs);
  prs.update(rec.cardId, { phase: 'blocked', noneSeen: 0 });
}

async function followChecks(on: Upkeep, card: Card, base: string): Promise<UpkeepResult> {
  const { rec, host, prs, now } = on;
  const head = host.headSha(rec.number);
  const checks = host.checks(head);
  const { noneSeen, noneSince } = looksWithoutChecks(rec, checks, now);
  if (rec.phase === 'ci' && (checks === 'green' || noneSeen >= 2)) {
    const whatCiSaid = checks === 'green' ? 'CI green' : 'no CI';
    if (rec.kind !== 'project-ticket') return giveToUser(on, card, whatCiSaid, readyToMerge());
    const mayStillStart = checks === 'none' && now() - noneSince < CHECKS_START_WITHIN_MS;
    return mayStillStart ? 'waiting' : mergeIntoProject(on, card, rec, head);
  }
  if (noneSeen !== (rec.noneSeen ?? 0)) prs.update(rec.cardId, { noneSeen, noneSince });
  if (checks !== 'red') return 'waiting';
  return followRedCi({ ...on, card, base, head, blockFor: (needs) => blockCard(on, card, needs) });
}

// Right after a push the workflows may not have registered yet: no CI counts only when seen twice running.
function looksWithoutChecks(rec: PrRecord, checks: ReturnType<GitHost['checks']>, now: () => number) {
  const noneSeen = checks === 'none' && rec.phase === 'ci' ? (rec.noneSeen ?? 0) + 1 : 0;
  return { noneSeen, noneSince: noneSeen === 1 ? now() : rec.noneSince ?? now() };
}

async function giveToUser(
  { rec, board, prs, tell, handBack }: Upkeep, card: Card, why: string, story: Partial<CardStory>,
): Promise<UpkeepResult> {
  if (card.column !== COLUMN.inReview) {
    const column = await board.columnOf(card.id);
    if (column !== null && KEPT_BY_USER.has(column)) return 'skipped';
    const note = rec.kind === 'project' ? `${why}. ${COMMENTS_ARE_NOT_READ}` : why;
    await board.moveCard(card.id, COLUMN.inReview, `PR: ${rec.url} — ${note}`);
    await handBack(card);
  }
  await tell(card, story);
  prs.update(rec.cardId, { phase: 'review', noneSeen: 0 });
  return 'review';
}

async function mergeIntoProject(on: Upkeep, card: Card, rec: ProjectTicketPr, head: string): Promise<UpkeepResult> {
  const { board, host, main, sessions, secrets, hasOpenComments } = on;
  const column = await board.columnOf(card.id);
  if (column === null || !FOLLOWED_IN.has(column)) return 'skipped';
  const text = prText(card, sessions);
  const merged = mergeTicket({ rec, head, main, text, host, hasOpenComments: () => hasOpenComments(card, rec) });
  switch (merged.kind) {
    case 'merged': return endPullRequest(on, card, 'merged');
    case 'not-now': return 'waiting';
    case 'gates-first': return handToGates(on, { ...card, column }, rec.base, head);
    case 'left-to-user': {
      const why = redact(merged.why, withJsonForms(secrets()));
      return giveToUser(on, card, why, leftToYou(why));
    }
  }
}

async function handToGates(
  { board, tell, say }: Upkeep, card: Card, base: string, head: string,
): Promise<UpkeepResult> {
  if (card.column !== COLUMN.inProgress) {
    await board.moveCard(card.id, COLUMN.inProgress, 'The gates run on its newest commit before the merge');
  }
  await tell(card, runsTheGates(base));
  // Last, as the card is landing's from then on.
  await board.label(card.id, LABEL.readyToLand);
  say(`the gates have not passed on ${head.slice(0, 7)} yet — ready to land`);
  return 'updated';
}
