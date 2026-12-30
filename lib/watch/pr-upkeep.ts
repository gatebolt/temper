import { baseOfPr, isNoLongerTeamsDraft, prStore } from '../prs.ts';
import type { Card } from '../board.ts';
import { cleanUp, leftBranches, type LeftBranch } from '../branch-clean-up.ts';
import type { PrRecord, PrStore } from '../prs.ts';
import type { UpkeepResult } from '../upkeep.ts';
import { keepPlaceOfFinished, markReadyToMerge } from '../team/finished-cards.ts';
import { letGo } from '../team/stopped-cards.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import { redactedCardLink } from './card-link.ts';
import { baseOnGithub, isInPausedProject } from './project-branch.ts';
import { followBase } from './pull-request-base.ts';
import { failedAgain, isLasting, type Failure } from './lasting-failure.ts';
import { firstLine } from './text.ts';
import type { PullRequestOptions } from './options.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';
import { sessionsOf } from './card-state.ts';
import { forbidden, isForbidden } from './forbidden.ts';
import { handBack } from './assignment.ts';
import type { WorkForTeam } from '../team/core/decisions/history.ts';
import { isProjectOver } from '../team/core/project/tree.ts';
import { halfBuiltNotFollowed, pullRequestNotFollowed, withDetails } from '../team/core/decisions/stops.ts';
import { waitsForChecks } from '../team/core/ticket/pull-request-story.ts';
import { cardSpeaker, isFollowed, type CardSpeaker, type Sent } from './card-speaker.ts';
import { makeBugOfRedChecks } from './red-checks-card.ts';
import { postReplies, prComments } from './pr-comments.ts';
import { answerSeenComments } from './seen-comments.ts';
import { refreshTimeAndCost } from './time-entries.ts';

// Each PR and each land is on its own: an error anywhere in one (gh, git, a card gone from Kaneo) is noted, and the
// cycle goes on to the next.
export async function upkeepAll(o: PullRequestOptions, m: Memo, ctxs: Ctx[]) {
  cleanUpLeft(o, m, ctxs);
  const prs = prStore(o.paths.prs);
  for (let rec of prs.all()) {
    const ctx = ctxs.find((c) => c.projectId === rec.projectId);
    if (!ctx || ctx.refused || o.signal?.aborted) continue;
    try {
      if (isToFollowAgain(ctx, rec)) rec = await followAgain(o, m, ctx, prs, rec);
      await upkeepOne(o, m, ctx, prs, rec);
    } catch (err) {
      await upkeepThrew(o, m, ctx, prs, rec, err);
    }
    answerSeenComments(o, m, ctx, rec);
    // After upkeep, which can have made "Ready to merge" untrue.
    postReplies(o, m, ctx, rec);
  }
}

// The branches that stayed when their pull requests ended, as GitHub failed then. Before any claim, as a card that is
// built again gets a branch of the same name.
function cleanUpLeft(o: CycleOptions, m: Memo, ctxs: Ctx[]): void {
  const left = leftBranches(o.paths.toClean);
  const unlessItThrows = (what: string, work: () => void) => {
    try {
      work();
    } catch (err) {
      o.noteOnce(`watch: note — could not clean up ${what}: ${firstLine(err)}`);
    }
  };
  unlessItThrows('after the pull requests that have ended', () => {
    for (const one of left.all()) {
      const ctx = ctxs.find(({ projectId }) => projectId === one.projectId);
      if (ctx === undefined || isWorkedOn(m, ctx, one)) continue;
      unlessItThrows(one.branch, () => {
        const ticket = ctx.cards.find(({ id }) => id === one.cardId)?.ticket ?? one.branch;
        const say = (what: string) => o.noteOnce(`${ticket} upkeep: ${what}`);
        if (cleanUp({ clone: ctx.clone, host: ctx.host, say }, one) === 'over') left.drop(one.cardId);
      });
    }
  });
}

// Then its worktree can have work that is in no commit. After a restart only the column tells.
function isWorkedOn({ build, stoppedCards }: Memo, { cards }: Ctx, { cardId }: LeftBranch): boolean {
  const column = cards.find(({ id }) => id === cardId)?.column;
  const isStarted = column === COLUMN.inProgress || column === COLUMN.blocked;
  return isStarted || build?.card.id === cardId || stoppedCards.has(cardId);
}

async function upkeepOne(o: PullRequestOptions, m: Memo, ctx: Ctx, prs: PrStore, rec: PrRecord) {
  const speaker = cardSpeaker(o, m, ctx);
  const did = await o.upkeep({
    rec,
    sessions: sessionsOf(o, ctx, rec.cardId),
    board: ctx.board,
    host: ctx.host,
    clone: ctx.clone,
    main: ctx.main,
    prs,
    left: leftBranches(o.paths.toClean),
    home: o.home,
    events: o.post,
    secrets: o.secrets,
    handBack: (card) => handBack(o, ctx, card),
    followBase: async (card) => followBase({ m, ctx, prs }, card, await baseStillThere(o, ctx, card, rec)),
    isOnHold: async (card) => isUnfinishedProject(ctx, card, rec) || isInPausedProject(ctx, card),
    whoWaits: (card) => whoWaits(o, ctx, card),
    now: o.now,
    async stopBuild(why) {
      const { build } = m;
      if (build?.card.id !== rec.cardId) return;
      await build.letGo(ctx, why);
      // Its worktree goes next.
      if (build.isRunning()) throw new Error(`what ${build.card.ticket} started is still running`);
    },
    ...speaker,
    ...prComments(o, m, ctx, speaker),
    sendToTeam: (card, work) => sendToTeam({ o, ctx, speaker }, rec, card, work),
  });
  await keepOrLetGo(o, m, ctx, prs, rec, did);
  if (rec.failure && !rec.failure.blocked) prs.update(rec.cardId, { failure: undefined });
  if (did === 'cardless' && prs.get(rec.cardId) !== null) {
    const what = `the card of ${rec.url} is not on the board any more, so temper only follows the pull request`;
    o.noteOnce(`watch: note — ${what}`);
  }
  if (['waiting', 'skipped', 'cardless'].includes(did)) return;
  ctx.dirty = true;
  // The PR moved its card, and the section shows each card's status.
  await refreshTimeAndCost(o, m, ctx, { id: rec.cardId });
}

// `projectPrs` makes its pull request a draft, whose checks say nothing yet. Before a look at them, as red ones would
// Block the Initiative again that the user moved back for a new ticket.
const isUnfinishedProject = ({ cards }: Ctx, card: Card, { kind }: PrRecord): boolean =>
  kind === 'project' && !isProjectOver(card, cards);

// No team holds an Initiative, so a new card of its project does the work.
async function sendToTeam(
  { o, ctx, speaker }: { o: CycleOptions; ctx: Ctx; speaker: CardSpeaker },
  rec: PrRecord,
  card: Card,
  work: WorkForTeam,
): Promise<Sent> {
  if (rec.kind === 'project' && work.kind === 'landing-failed' && work.failure.reason === 'ci-failed') {
    return makeBugOfRedChecks({ o, ctx }, card, rec, work.failure);
  }
  return speaker.sendToTeam(card, work);
}

// Never makes the project branch again, as the user can have deleted it.
async function baseStillThere(o: CycleOptions, ctx: Ctx, card: Card, rec: PrRecord): Promise<string> {
  const base = await baseOnGithub(o, ctx, card);
  if (base === null) throw new Error(`the project branch ${baseOfPr(rec, ctx.main)} is not on GitHub any more`);
  return base;
}

function whoWaits(o: CycleOptions, ctx: Ctx, { id }: Card): string {
  const waiting = ctx.cards.filter(({ blockedBy, column }) => blockedBy.includes(id) && column !== COLUMN.done);
  if (waiting.length === 0) return '';
  return `These cards wait for it: ${waiting.map((card) => redactedCardLink(o, ctx, card)).join(', ')}`;
}

// Upkeep drops the record of a pull request that was merged or closed.
async function keepOrLetGo(
  o: CycleOptions,
  m: Memo,
  ctx: Ctx,
  prs: PrStore,
  { cardId }: PrRecord,
  did: UpkeepResult,
): Promise<void> {
  if (prs.get(cardId) === null) {
    m.conversationsRead.delete(cardId);
    m.finishedCards.delete(cardId);
    m.seenComments.delete(cardId);
    m.lookedForPullRequest.set(cardId, null);
    letGo(m, cardId);
    return;
  }
  if (did !== 'review') return;
  // So that the next poll reads the pull request, and says there that it is ready.
  m.conversationsRead.delete(cardId);
  const finished = m.finishedCards.get(cardId);
  if (finished === undefined) return;
  markReadyToMerge(finished);
  // A card that the listing lacks is skipped: a restart still takes one in In Review for one that was ready.
  const card = ctx.cards.find(({ id }) => id === cardId);
  if (card !== undefined) await keepPlaceOfFinished(o, ctx, card, finished);
}

async function upkeepThrew(o: CycleOptions, m: Memo, ctx: Ctx, prs: PrStore, rec: PrRecord, err: unknown) {
  if (isForbidden(err)) {
    ctx.refused = true;
    forbidden(o, m, ctx);
    return;
  }
  ctx.dirty = true;
  await upkeepFailed(o, m, ctx, prs, rec, firstLine(err));
}

const isBeingBuilt = ({ build }: Memo, rec: PrRecord) => build?.card.id === rec.cardId && !build.isFinished();

const waitsForTeam = ({ finishedCards, stoppedCards }: Memo, { cardId, phase }: PrRecord) =>
  phase === 'building' && (finishedCards.has(cardId) || stoppedCards.has(cardId));

// Noted once for each streak: the record has the count.
async function upkeepFailed(o: CycleOptions, m: Memo, ctx: Ctx, prs: PrStore, rec: PrRecord, message: string) {
  const failure = { ...failedAgain(rec.failure, message, o.now()), blocked: !!rec.failure?.blocked };
  prs.update(rec.cardId, { failure });
  if (failure.blocked) return;
  if (failure.count === 1) o.post(`watch: note — upkeep of ${rec.url} failed: ${message}`);
  // While its card is built or is still to go on, the team is not done, and its next push tries GitHub again.
  if (isBeingBuilt(m, rec) || waitsForTeam(m, rec) || !isLasting(failure, o.now())) return;
  try {
    const card = await ctx.board.getCard(rec.cardId);
    // Landing says on the card what it waits for, and waits an outage out.
    if (card.labels.includes(LABEL.readyToLand)) return;
    const speaker = cardSpeaker(o, m, ctx);
    if (rec.phase === 'building') await blockHalfBuilt(speaker, card, rec, failure);
    else await blockUnfollowed(speaker, card, prs, rec, failure);
  } catch (err) {
    o.noteOnce(`watch: note — could not block the card of ${rec.url}: ${firstLine(err)}`);
  }
}

const notFollowed = ({ url }: PrRecord, { count, message }: Failure) =>
  withDetails(`temper could not follow the pull request ${url}: it failed ${count} times in a row`, [message]);

// Its record stays 'building': followed again, the draft would go to In Review as if it were finished.
async function blockHalfBuilt(speaker: CardSpeaker, card: Card, rec: PrRecord, failure: Failure) {
  // In any other column its build has said why it stopped, or the user moved it.
  if (card.column !== COLUMN.inProgress) return;
  await speaker.block(card, halfBuiltNotFollowed(notFollowed(rec, failure), rec.branch));
}

async function blockUnfollowed(speaker: CardSpeaker, card: Card, prs: PrStore, rec: PrRecord, failure: Failure) {
  await speaker.block(card, pullRequestNotFollowed(notFollowed(rec, failure)));
  prs.update(rec.cardId, { phase: 'blocked', failure: { ...failure, blocked: true } });
}

// Landing takes its label off first.
const isBackInReady = ({ column, labels }: Card) => column === COLUMN.ready && !labels.includes(LABEL.readyToLand);

function isToFollowAgain({ cards }: Ctx, rec: PrRecord): boolean {
  const card = cards.find(({ id }) => id === rec.cardId);
  return rec.phase === 'blocked' || (isNoLongerTeamsDraft(rec) && card !== undefined && isBackInReady(card));
}

// The pull request of a card that the user moved out of Blocked or to Ready, to go on with it, waits on CI again.
async function followAgain(o: CycleOptions, m: Memo, ctx: Ctx, prs: PrStore, rec: PrRecord): Promise<PrRecord> {
  const card = await ctx.board.findCard(rec.cardId);
  if (card === null || !(isFollowed(card) || isBackInReady(card))) return rec;
  await cardSpeaker(o, m, ctx).tell(card, waitsForChecks(rec.url, baseOfPr(rec, ctx.main)));
  o.post(`${card.ticket} watch: following ${rec.url} again — the card was moved to ${card.column}`);
  const followed = prs.update(rec.cardId, { phase: 'ci', noneSeen: 0, failure: undefined }) as PrRecord;
  // Last: a card that is still in Ready brings upkeep back here when Kaneo fails.
  if (card.column === COLUMN.ready) await moveOutOfReady(ctx, card);
  return followed;
}

// The user may have moved it since it was read, and then it stays where they put it.
async function moveOutOfReady(ctx: Ctx, { id }: Card): Promise<void> {
  let column = await ctx.board.columnOf(id);
  if (column === COLUMN.ready) {
    await ctx.board.moveCard(id, COLUMN.inProgress, 'Following the pull request again');
    column = COLUMN.inProgress;
  }
  const listed = ctx.cards.find((card) => card.id === id);
  if (listed !== undefined && column !== null) listed.column = column;
}
