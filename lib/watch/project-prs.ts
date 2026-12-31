import type { Card } from '../board.ts';
import { withTrailers } from '../conventional.ts';
import type { GitHost } from '../githost/github.ts';
import { DraftsUnavailable, HostError, refusedUnlessOutOfReach, stderrOf } from '../githost/host-error.ts';
import type { FoundPr } from '../githost/pull-requests.ts';
import { hasPrLine, numberInPrLine, recordPr } from '../pr-line.ts';
import { isNoLongerTeamsDraft, leaveToUserFromNowOn, prStore, type PrRecord, type PrStore } from '../prs.ts';
import { endedNote } from '../pull-request-end.ts';
import { continueStory } from '../team/card-ticket.ts';
import { projectCannotGoOn, withDetails } from '../team/core/decisions/stops.ts';
import { doneSoFar } from '../team/core/project/tree-questions.ts';
import { isProjectOver } from '../team/core/project/tree.ts';
import { inOneLine, type NeedsYou } from '../team/core/ticket/needs-you.ts';
import { projectNotFinished, waitsForChecks } from '../team/core/ticket/pull-request-story.ts';
import { temperStopped } from '../team/core/ticket/story-changes.ts';
import { addsNothingTo } from '../team/mirror-git.ts';
import { onBase } from '../team/on-base.ts';
import { takeScratchOut } from '../team/project-design.ts';
import { botId } from '../team/restored-card.ts';
import { COLUMN, treeOf } from '../workflow.ts';
import { block } from './block.ts';
import { redactedCardLink } from './card-link.ts';
import type { DealtWith } from './comments-to-tickets.ts';
import { isForbidden, onCard, unlessItFails } from './forbidden.ts';
import { lastPullRequest } from './last-pull-request-facts.ts';
import { failedAgain, isLasting } from './lasting-failure.ts';
import { nameOfProjectBranch, projectBranchOf } from './project-branch.ts';
import { bringMainIn, isProjectToFollow, pushRefused, type CannotGoOn, type KeptApart } from './project-upkeep.ts';
import { finishBugOfRedChecks } from './red-checks-card.ts';
import { refresh } from './sub-tickets.ts';
import { firstLine } from './text.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

type OnProject = { o: CycleOptions; m: Memo; ctx: Ctx; prs: PrStore; dealtWith: DealtWith; initiative: Card };
type Found = Pick<FoundPr, 'number' | 'url' | 'isDraft'> & { branch: string; state: 'open' | 'merged' | 'closed' };

const STATE = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' } as const;
const ALREADY_OPEN = /already exists/;

// The one pull request of each project into main: opened once every card is Done, and a draft while one is not. Upkeep
// follows it, and only the user merges it.
export async function projectPrs(o: CycleOptions, m: Memo, ctx: Ctx, dealtWith: DealtWith): Promise<void> {
  const prs = prStore(o.paths.prs);
  for (const initiative of ctx.cards.filter((card) => isProjectToFollow(card, ctx.cards))) {
    if (o.signal?.aborted) return;
    await onCard(o, initiative.ticket, () =>
      unlessItFails(o, initiative, () => askIfItLasts({ o, m, ctx, prs, dealtWith, initiative }, lookAtProject)),
    );
  }
}

async function askIfItLasts(on: OnProject, look: (on: OnProject) => Promise<void>): Promise<void> {
  const { o, m, initiative } = on;
  try {
    await look(on);
    m.projectFailures.delete(initiative.id);
  } catch (err) {
    if (isForbidden(err) || !needsPullRequest(on)) throw err;
    const failure = failedAgain(m.projectFailures.get(initiative.id), firstLine(err), o.now());
    m.projectFailures.set(initiative.id, failure);
    if (!isLasting(failure, o.now())) throw err;
    const what = `temper could not go on with the pull request of this project: it failed ${failure.count} times in a row`;
    await ask(on, projectCannotGoOn(withDetails(what, [failure.message]), 'Put that right'));
    m.projectFailures.delete(initiative.id);
  }
}

// Before a project needs its pull request, a failure here is no reason to Block it, which would hold all its tickets.
const needsPullRequest = ({ ctx, prs, initiative }: OnProject): boolean =>
  isProjectOver(initiative, ctx.cards) || prs.get(initiative.id) !== null || hasPrLine(initiative);

async function lookAtProject(on: OnProject): Promise<void> {
  const { o, ctx, prs, initiative } = on;
  const isOver = isProjectOver(initiative, ctx.cards);
  const rec = prs.get(initiative.id) ?? (await followAgain(on, isOver));
  // An ended one is upkeep's, at the next poll. One that is left to the user waits until they move the card.
  if (rec === 'ended' || rec?.phase === 'blocked') return;
  const branch = projectBranchOf(o, ctx, initiative);
  if (branch === null) {
    if (isOver && rec === null) await askForBranch(on);
    return;
  }
  // First, as main can fail to come in at every poll.
  if (!isOver && rec !== null) {
    await holdBack(on, rec);
    await finishBugOfRedChecks(on, initiative, rec);
  }
  if ((await isMainSettled(on, branch, isOver)) && isOver) await giveToUser(on, branch, rec);
}

// False when an open Chore or the next poll settles it, or the user was asked.
async function isMainSettled(on: OnProject, branch: string, isOver: boolean): Promise<boolean> {
  const { o, ctx, prs, initiative } = on;
  const mainIn = await bringMainIn({ ...on, branch }, isOver);
  const rec = prs.get(initiative.id);
  const isFollowed = rec !== null && isNoLongerTeamsDraft(rec);
  switch (mainIn.kind) {
    case 'in':
      return true;
    case 'brought-in':
      if (!isFollowed) return true;
      prs.update(initiative.id, { phase: 'ci', noneSeen: 0 });
      await continueStory(o, ctx.board, initiative, waitsForChecks(rec.url, ctx.main));
      return true;
    case 'next-poll':
      return false;
    case 'has-ticket':
      if (rec !== null) await holdBack(on, rec);
      return false;
    case 'cannot':
    case 'kept-apart':
      return goesOnWithoutMain(on, mainIn, { isOver, isFollowed });
  }
}

// The user can merge a ready pull request without main's newest commit, unless the two conflict or fail a gate together.
async function goesOnWithoutMain(
  on: OnProject,
  { kind, happened, toPutRight }: CannotGoOn | KeptApart,
  { isOver, isFollowed }: { isOver: boolean; isFollowed: boolean },
): Promise<boolean> {
  const { o, m, initiative } = on;
  if (isOver && (!isFollowed || kind === 'kept-apart')) {
    // So that it is tried again once the user moves the card back.
    m.mainNotIn.delete(initiative.id);
    await ask(on, projectCannotGoOn(happened, toPutRight));
    return false;
  }
  o.noteOnce(`${initiative.ticket} watch: note — ${inOneLine(happened)}`);
  return true;
}

// One list can lack a card that is not Done, or the last QA card. Null when the user has moved the Initiative away.
async function listedAgain(on: OnProject): Promise<{ again: OnProject; isOver: boolean } | null> {
  const { ctx } = on;
  await refresh(ctx);
  const initiative = ctx.cards.find(({ id }) => id === on.initiative.id);
  if (initiative === undefined || !isProjectToFollow(initiative, ctx.cards)) return null;
  return { again: { ...on, initiative }, isOver: isProjectOver(initiative, ctx.cards) };
}

// temper may have opened it and never heard so, or have lost its record of it.
async function followAgain(on: OnProject, isOver: boolean): Promise<PrRecord | 'ended' | null> {
  const { m, initiative } = on;
  if (!isOver && !mayHavePullRequest(on)) return null;
  const found = pullRequestOnGithub(on);
  if (found?.state === 'open') return follow(on, found, phaseOf(found, initiative));
  // Before the project is over, one without temper's link was the user's own, and its end is not the project's.
  const mayEndProject = isOver || hasPrLine(initiative);
  if (found !== null && mayEndProject && !(await isEndDealtWith(on, found))) {
    remember(on, found, 'ci');
    return 'ended';
  }
  if (!isEndKnown(on)) m.lookedForPullRequest.set(initiative.id, initiative.column);
  return null;
}

// Once for each column, as this is asked at every poll.
function mayHavePullRequest(on: OnProject): boolean {
  const { o, m, ctx, initiative } = on;
  if (isEndKnown(on) || m.lookedForPullRequest.get(initiative.id) === initiative.column) return false;
  return hasPrLine(initiative) || projectBranchOf(o, ctx, initiative) !== null;
}

const isEndKnown = ({ m, initiative }: OnProject): boolean => m.lookedForPullRequest.get(initiative.id) === null;

function pullRequestOnGithub({ o, ctx, initiative }: OnProject): Found | null {
  const { host } = ctx;
  const branch = projectBranchOf(o, ctx, initiative);
  if (branch !== null) {
    const found = host.findPr(branch);
    return found && { ...found, branch, state: STATE[found.state as keyof typeof STATE] };
  }
  // GitHub can delete the branch at the merge.
  const number = numberInPrLine(initiative, host.repo);
  if (number === null) return null;
  const url = `https://github.com/${host.repo}/pull/${number}`;
  return { number, url, isDraft: false, branch: nameOfProjectBranch(initiative), state: host.prState(number) };
}

// The Initiative has moved for it already: what the user then does with the card is a new start.
async function isEndDealtWith(on: OnProject, { state, url }: Found): Promise<boolean> {
  if (isEndKnown(on)) return true;
  const { o, ctx, initiative } = on;
  const note = endedNote(state === 'merged' ? 'merged' : 'closed', url);
  const comments = await ctx.board.comments(initiative);
  return comments.some(({ userId, content }) => userId === botId(o) && content.split('\n').includes(note));
}

function phaseOf({ isDraft }: Found, { column }: Card): PrRecord['phase'] {
  if (isDraft) return 'building';
  return column === COLUMN.inReview ? 'review' : 'ci';
}

type Opened = Pick<Found, 'number' | 'url' | 'branch'>;

// Each part can be done again. The record comes after the link, as nobody looks for the pull request once it is there.
async function follow(on: OnProject, opened: Opened, phase: PrRecord['phase']): Promise<PrRecord> {
  const { o, m, ctx, initiative } = on;
  ctx.dirty = true;
  await recordPr(ctx.board, initiative, opened.url, m.version);
  const rec = remember(on, opened, phase);
  if (phase === 'ci') await continueStory(o, ctx.board, initiative, waitsForChecks(opened.url, ctx.main));
  return rec;
}

function remember({ ctx, prs, initiative }: OnProject, opened: Opened, phase: PrRecord['phase']): PrRecord {
  const { number, url, branch } = opened;
  const { projectId, host } = ctx;
  const cardId = initiative.id;
  return prs.track({ cardId, projectId, repo: host.repo, number, url, branch, kind: 'project', phase });
}

async function giveToUser(on: OnProject, branch: string, rec: PrRecord | null): Promise<void> {
  if (rec !== null && isNoLongerTeamsDraft(rec)) return;
  if (!isEachCommentDealtWith(on, rec)) return;
  const listed = await listedAgain(on);
  if (listed === null || !listed.isOver) return;
  const { again } = listed;
  if (!(await isScratchOut(again, branch))) return;
  if (rec === null && addsNothingTo(on.ctx, on.ctx.main, branch)) return endWithoutPullRequest(again);
  const opened = await openOrMarkReady(again, branch, rec);
  if (opened !== null) await follow(again, { ...opened, branch }, 'ci');
}

// The user can merge a ready pull request at once, and nobody reads a comment after that. False when the next poll is to
// read them, as with a pull request that was only just found. Throws what kept temper from them.
function isEachCommentDealtWith({ dealtWith, initiative }: OnProject, rec: PrRecord | null): boolean {
  const dealing = dealtWith.get(initiative.id);
  if (dealing === undefined || dealing.lastPullRequest !== (rec?.number ?? null)) return false;
  const [failure] = dealing.failures;
  if (failure !== undefined) throw new Error(failure);
  return true;
}

// False when the next poll is to try again, or the user was asked.
async function isScratchOut(on: OnProject, branch: string): Promise<boolean> {
  const { ctx, initiative } = on;
  const { ticket } = initiative;
  const message = withTrailers(`chore(${ticket}): take temper's notes out`, { card: ticket, sessions: [] });
  try {
    return takeScratchOut(onBase(ctx, branch), ctx.main, message) === 'out';
  } catch (err) {
    if (!(err instanceof HostError) || err.kind !== 'declined') throw err;
    const { happened, toPutRight } = pushRefused(branch, err);
    await ask(on, projectCannotGoOn(happened, toPutRight));
    return false;
  }
}

async function endWithoutPullRequest({ ctx, initiative }: OnProject): Promise<void> {
  ctx.dirty = true;
  const why = 'Everything in this project is in main already, so there is no pull request';
  await ctx.board.moveCard(initiative.id, COLUMN.done, why);
}

// Null when GitHub refused it, and the user was asked.
async function openOrMarkReady(
  on: OnProject,
  branch: string,
  rec: PrRecord | null,
): Promise<Pick<PrRecord, 'number' | 'url'> | null> {
  const { m, ctx, initiative } = on;
  const { host, main } = ctx;
  // So that it is looked for again when its reply is lost, also when a card is added before the next poll.
  if (rec === null && !isEndKnown(on)) m.lookedForPullRequest.delete(initiative.id);
  const text = await lastPullRequest(on.o, ctx, initiative);
  try {
    if (rec === null) return host.openPr({ head: branch, base: main, ...text });
    host.describePr(rec.number, text);
    host.markReady(rec.number);
    return rec;
  } catch (err) {
    if (!isRefusal(err) || !isStillOpen(host, rec)) throw err;
    const happened = withDetails('GitHub refused the pull request of this project', [(err as HostError).message]);
    await ask(on, projectCannotGoOn(happened, 'Put that right on GitHub'));
    return null;
  }
}

// Only what gh says that GitHub said. The next poll finds one that is open already.
const isRefusal = (err: unknown): boolean =>
  stderrOf(err) !== '' && !ALREADY_OPEN.test(stderrOf(err)) && refusedUnlessOutOfReach(err) === 'refused';

// The user can merge or close it at any moment, and then GitHub refuses each change of it.
const isStillOpen = (host: GitHost, rec: PrRecord | null): boolean =>
  rec === null || host.prState(rec.number) === 'open';

// The record comes before the move: from then on upkeep does not bring the Initiative back to In Review.
async function holdBack(on: OnProject, rec: PrRecord): Promise<void> {
  if (!isNoLongerTeamsDraft(rec) && on.initiative.column !== COLUMN.inReview) return;
  const { url } = rec;
  const listed = await listedAgain(on);
  if (listed === null || listed.isOver) return;
  const { o, ctx, prs } = on;
  const { initiative } = listed.again;
  makeDraft(listed.again, rec);
  prs.update(initiative.id, { phase: 'building', noneSeen: 0 });
  ctx.dirty = true;
  if (initiative.column === COLUMN.inReview) {
    const why = `The pull request ${url} is not finished: ${whatIsNotDone(listed.again)}`;
    await ctx.board.moveCard(initiative.id, COLUMN.inProgress, why);
  }
  await continueStory(o, ctx.board, initiative, projectNotFinished(url));
}

// One that GitHub leaves ready is held back too: then only the card says that it is not finished.
function makeDraft({ o, ctx, initiative }: OnProject, rec: PrRecord): void {
  try {
    ctx.host.markDraft(rec.number);
  } catch (err) {
    if (err instanceof DraftsUnavailable) return;
    if (!(err instanceof HostError) || err.kind !== 'refused' || !isStillOpen(ctx.host, rec)) throw err;
    o.noteOnce(`${initiative.ticket} watch: note — GitHub did not make ${rec.url} a draft: ${err.message}`);
  }
}

function whatIsNotDone({ o, ctx, initiative }: OnProject): string {
  const [, ...below] = treeOf(initiative, ctx.cards);
  const notDone = below.filter(({ column }) => column !== COLUMN.done);
  if (notDone.length === 0) return 'the project does not have one last QA card';
  return notDone.map((card) => redactedCardLink(o, ctx, card)).join(', ');
}

async function askForBranch(on: OnProject): Promise<void> {
  const listed = await listedAgain(on);
  if (listed === null || !listed.isOver) return;
  const happened =
    'Every card of this project is Done, but its branch is not on GitHub, and temper finds no pull request for it.';
  const toPutRight = 'Restore the branch on GitHub. If its work is in main already, move this card to Done instead';
  await ask(listed.again, projectCannotGoOn(happened, toPutRight));
}

// The user may have moved the Initiative since the board was read.
async function ask({ o, ctx, prs, initiative }: OnProject, needs: NeedsYou): Promise<void> {
  if ((await ctx.board.columnOf(initiative.id)) !== initiative.column) return;
  ctx.dirty = true;
  leaveToUserFromNowOn(prs, initiative.id);
  await continueStory(o, ctx.board, initiative, temperStopped('and the card waits for you'));
  await block(o, ctx, initiative, { ...needs, built: doneSoFar(initiative, ctx.cards) });
}
