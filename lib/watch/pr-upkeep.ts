import { prStore } from '../prs.ts';
import type { Card } from '../board.ts';
import type { PrRecord, PrStore } from '../prs.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import { firstLine } from './text.ts';
import type { PullRequestOptions } from './options.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';
import { sessionsOf } from './card-state.ts';
import { forbidden, isForbidden } from './forbidden.ts';
import { handBack } from './assignment.ts';
import { halfBuiltNotFollowed, pullRequestNotFollowed, withDetails } from '../team/core/decisions/stops.ts';
import { waitsForChecks } from '../team/core/ticket/story-changes.ts';
import { cardSpeaker } from './card-speaker.ts';
import { refreshTimeAndCost } from './time-entries.ts';

// The same upkeep failure this many times in a row, over at least this long, Blocks the PR's card: a token that
// can't read what upkeep needs never heals itself, and a GitHub outage this long is worth a look anyway.
const UPKEEP_TRIES = 5;
const UPKEEP_FAILING_MS = 15 * 60_000;
const FOLLOWED_IN: readonly string[] = [COLUMN.inProgress, COLUMN.inReview];

type Failure = NonNullable<PrRecord['failure']>;

// Each PR and each land is on its own: an error anywhere in one (gh, git, a card gone from Kaneo) is noted, and the
// cycle goes on to the next.
export async function upkeepAll(o: PullRequestOptions, m: Memo, ctxs: Ctx[]) {
  const prs = prStore(o.paths.prs);
  for (let rec of prs.all()) {
    const ctx = ctxs.find((c) => c.projectId === rec.projectId);
    if (!ctx || ctx.refused || o.signal?.aborted) continue;
    try {
      if (rec.phase === 'blocked') rec = await followAgain(o, ctx, prs, rec);
      await upkeepOne(o, m, ctx, prs, rec);
    } catch (err) {
      await upkeepThrew(o, m, ctx, prs, rec, err);
    }
  }
}

async function upkeepOne(o: PullRequestOptions, m: Memo, ctx: Ctx, prs: PrStore, rec: PrRecord) {
  const did = await o.upkeep({
    rec,
    sessions: sessionsOf(o, ctx, rec.cardId),
    board: ctx.board,
    host: ctx.host,
    clone: ctx.clone,
    prs,
    home: o.home,
    events: o.post,
    secrets: o.secrets,
    handBack: (card) => handBack(o, ctx, card),
    async stopBuild(why) {
      const { build } = m;
      if (build?.card.id !== rec.cardId) return;
      await build.letGo(ctx, why);
      // Its worktree goes next.
      if (build.isRunning()) throw new Error(`what ${build.card.ticket} started is still running`);
    },
    ...cardSpeaker(o, ctx),
  });
  if (rec.failure && !rec.failure.blocked) prs.update(rec.cardId, { failure: undefined });
  if (['waiting', 'skipped', 'cardless'].includes(did)) return;
  ctx.dirty = true;
  // The PR moved its card, and the section shows each card's status.
  await refreshTimeAndCost(o, m, ctx, { id: rec.cardId });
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

const isLasting = ({ count, since }: Failure, now: number) => count >= UPKEEP_TRIES && now - since >= UPKEEP_FAILING_MS;

// Noted each time until the card is Blocked for it, then quiet: the card's comment says it once. A half-built draft is
// never marked blocked here, so each of its failures is noted.
async function upkeepFailed(o: CycleOptions, m: Memo, ctx: Ctx, prs: PrStore, rec: PrRecord, message: string) {
  const before = rec.failure?.message === message ? rec.failure : { count: 0, since: o.now() };
  const failure = { message, count: before.count + 1, since: before.since, blocked: !!rec.failure?.blocked };
  prs.update(rec.cardId, { failure });
  if (failure.blocked) return;
  o.post(`watch: note — upkeep of ${rec.url} failed: ${message}`);
  // While its card is built, the build goes on, and its next push tries GitHub again.
  if (isBeingBuilt(m, rec) || !isLasting(failure, o.now())) return;
  try {
    const card = await ctx.board.getCard(rec.cardId);
    // Landing says on the card what it waits for, and waits an outage out.
    if (card.labels.includes(LABEL.readyToLand)) return;
    if (rec.phase === 'building') await blockHalfBuilt(o, ctx, card, rec, failure);
    else await blockUnfollowed(o, ctx, card, prs, rec, failure);
  } catch (err) {
    o.post(`watch: note — could not block the card of ${rec.url}: ${firstLine(err)}`);
  }
}

const notFollowed = ({ url }: PrRecord, { count, message }: Failure) =>
  withDetails(`temper could not follow the pull request ${url}: it failed ${count} times in a row`, [message]);

// Its record stays 'building': followed again, the draft would go to In Review as if it were finished.
async function blockHalfBuilt(o: CycleOptions, ctx: Ctx, card: Card, rec: PrRecord, failure: Failure) {
  // In any other column its build has said why it stopped, or the user moved it.
  if (card.column !== COLUMN.inProgress) return;
  await cardSpeaker(o, ctx).block(card, halfBuiltNotFollowed(notFollowed(rec, failure), rec.branch));
}

async function blockUnfollowed(o: CycleOptions, ctx: Ctx, card: Card, prs: PrStore, rec: PrRecord, failure: Failure) {
  await cardSpeaker(o, ctx).block(card, pullRequestNotFollowed(notFollowed(rec, failure)));
  prs.update(rec.cardId, { phase: 'blocked', failure: { ...failure, blocked: true } });
}

// The pull request of a card that the user moved out of Blocked, to go on with it, waits on CI again.
async function followAgain(o: CycleOptions, ctx: Ctx, prs: PrStore, rec: PrRecord): Promise<PrRecord> {
  const card = await ctx.board.findCard(rec.cardId);
  if (card === null || !FOLLOWED_IN.includes(card.column)) return rec;
  await cardSpeaker(o, ctx).tell(card, waitsForChecks(rec.url));
  o.post(`${card.ticket} watch: following ${rec.url} again — moved out of Blocked to ${card.column}`);
  return prs.update(rec.cardId, { phase: 'ci', noneSeen: 0, failure: undefined }) as PrRecord;
}
