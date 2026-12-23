import { prStore } from '../prs.ts';
import type { PrRecord, PrStore } from '../prs.ts';
import { COLUMN } from '../workflow.ts';
import { firstLine } from './text.ts';
import type { Ctx, CycleOptions, Memo, Options } from './types.ts';
import { markBlocked, sessionsOf } from './card-state.ts';
import { forbidden, isForbidden } from './forbidden.ts';
import { handBack } from './assignment.ts';
import { watcherFixRound } from './block.ts';
import { refreshTimeAndCost } from './time-entries.ts';
import type { UpkeepResult } from '../upkeep.ts';

// The same upkeep failure this many times in a row, over at least this long, Blocks the PR's card: a token that
// can't read what upkeep needs never heals itself, and a GitHub outage this long is worth a look anyway.
const UPKEEP_TRIES = 5;
const UPKEEP_FAILING_MS = 15 * 60_000;

// A draft's CI is left alone until its card has landed, so nothing before that moves it on.
const unlessBuilding = (rec: PrRecord, phase: PrRecord['phase']) => (rec.phase === 'building' ? rec.phase : phase);

// Each PR and each land is on its own: an error anywhere in one (gh, git, a card gone from Kaneo) is noted, and the
// cycle goes on to the next.
export async function upkeepAll(o: CycleOptions, m: Memo, ctxs: Ctx[]) {
  const prs = prStore(o.paths.prs);
  for (let rec of prs.all()) {
    const ctx = ctxs.find((c) => c.projectId === rec.projectId);
    if (!ctx || ctx.refused || o.signal?.aborted) continue;
    try {
      if (rec.failure?.blocked) rec = await resumeAfterFailures(o, ctx, prs, rec);
      await upkeepOne(o, m, ctx, prs, rec);
    } catch (err) {
      await upkeepThrew(o, m, ctx, prs, rec, err);
    }
  }
}

async function upkeepOne(o: CycleOptions, m: Memo, ctx: Ctx, prs: PrStore, rec: PrRecord) {
  const did = await o.upkeep({
    rec,
    sessions: sessionsOf(o, ctx, rec.cardId),
    board: ctx.board,
    host: ctx.host,
    clone: ctx.clone,
    prs,
    home: o.home,
    events: o.post,
    handBack: (card) => handBack(o, ctx, card),
  });
  if (rec.failure && !rec.failure.blocked) prs.update(rec.cardId, { failure: undefined });
  if (['waiting', 'skipped'].includes(did)) return;
  ctx.dirty = true;
  await actOnUpkeepResult(o, ctx, rec.cardId, did);
  // The PR moved its card, and the section shows each card's status.
  await refreshTimeAndCost(o, m, ctx, { id: rec.cardId });
}

// Left to the user, the card is marked Blocked; red CI or a conflict is a fix round.
async function actOnUpkeepResult(o: CycleOptions, ctx: Ctx, cardId: string, did: UpkeepResult) {
  if (!['blocked', 'fix', 'conflict'].includes(did)) return;
  const card = await ctx.board.getCard(cardId);
  if (did === 'blocked') markBlocked(o, card);
  if (did === 'fix') await watcherFixRound(o, ctx, card, 'CI red');
  if (did === 'conflict') await watcherFixRound(o, ctx, card, `conflict with ${ctx.main}`);
}

async function upkeepThrew(o: CycleOptions, m: Memo, ctx: Ctx, prs: PrStore, rec: PrRecord, err: unknown) {
  if (isForbidden(err)) {
    ctx.refused = true;
    forbidden(o, m, ctx);
    return;
  }
  ctx.dirty = true;
  await upkeepFailed(o, ctx, prs, rec, firstLine(err));
}

// Noted each time until the card is Blocked for it, then quiet: the card's comment says it once.
async function upkeepFailed(o: Options, ctx: Ctx, prs: PrStore, rec: PrRecord, message: string) {
  const prev = rec.failure?.message === message ? rec.failure : null;
  const failure = {
    message,
    count: (prev?.count ?? 0) + 1,
    since: prev?.since ?? o.now(),
    blocked: !!rec.failure?.blocked,
  };
  prs.update(rec.cardId, { failure });
  if (failure.blocked) return;
  o.post(`watch: note — upkeep of ${rec.url} failed: ${message}`);
  if (failure.count < UPKEEP_TRIES || o.now() - failure.since < UPKEEP_FAILING_MS) return;
  try {
    const card = await ctx.board.getCard(rec.cardId);
    await ctx.board.moveCard(
      card.id,
      COLUMN.blocked,
      `Needs you: upkeep of ${rec.url} failed ${failure.count} ` +
        `times in a row: ${message}. Fix the cause, then move this card out of Blocked and the watcher follows the PR ` +
        'again.',
    );
    prs.update(rec.cardId, { phase: unlessBuilding(rec, 'blocked'), failure: { ...failure, blocked: true } });
    markBlocked(o, card);
    await handBack(o, ctx, card);
    o.post(`${card.ticket} watch: blocked — upkeep of ${rec.url} failed ${failure.count} times`);
  } catch (err) {
    o.post(`watch: note — could not block the card of ${rec.url}: ${firstLine(err)}`);
  }
}

// A card Blocked for failing upkeep and moved out of Blocked goes back to waiting on CI.
async function resumeAfterFailures(o: Options, ctx: Ctx, prs: PrStore, rec: PrRecord): Promise<PrRecord> {
  const card = await ctx.board.getCard(rec.cardId);
  if (card.column === COLUMN.blocked) return rec;
  o.post(`${card.ticket} watch: following ${rec.url} again — moved out of Blocked to ${card.column}`);
  return prs.update(rec.cardId, { phase: unlessBuilding(rec, 'ci'), noneSeen: 0, failure: undefined }) as PrRecord;
}
