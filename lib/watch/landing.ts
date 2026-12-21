import type { Card, Comment } from '../board.ts';
import { openProjectPr } from '../land.ts';
import type { LandResult } from '../land.ts';
import { prStore } from '../prs.ts';
import type { PrRecord, PrStore } from '../prs.ts';
import { distrustedConfig, runGit } from '../safe-git.ts';
import { slugOf } from '../conventional.ts';
import { MINUTE_MS, landingEntry } from '../time-cost.ts';
import { COLUMN, LABEL, isTicket, topOf } from '../workflow.ts';
import { type Options, type CycleOptions, type Ctx, type Memo, firstLine } from './options.ts';
import { setCurrent } from './status.ts';
import {
  logTime, refreshTimeAndCost, loadCardState, sessionsOf, handBack, markBlocked, watcherFixRound, isForbidden,
} from './card-state.ts';
import { forbidden } from './boards.ts';
import { afterLand, failedLog, landFailed, projectPrTrouble, queue } from './after-land.ts';

// The project branch on GitHub, as the host's mirror last fetched it, or null: never the clone's refs, which a card
// can write. It is found by its ticket, so renaming the Initiative keeps it.
function projectBranchOf(o: CycleOptions, ctx: Ctx, initiative: Card) {
  const prefix = `project/${initiative.ticket}-`.toLowerCase();
  const found = runGit(['--git-dir', ctx.host.mirror, 'for-each-ref', '--format=%(refname:lstrip=3)',
    'refs/remotes/origin/project/']).trim().split('\n').filter((b) => b.toLowerCase().startsWith(prefix)).sort();
  if (found.length > 1) {
    o.noteOnce(`watch: note — ${initiative.ticket} has several project branches on ${ctx.host.repo}: `
      + `${found.join(', ')}; using ${found[0]}`);
  }
  return found[0] ?? null;
}

// Made from GitHub's <main> and pushed when the project's first card starts.
function ensureProjectBranch(o: CycleOptions, ctx: Ctx, initiative: Card) {
  const have = projectBranchOf(o, ctx, initiative);
  if (have) return have;
  const branch = `project/${initiative.ticket}-${slugOf(initiative.title)}`;
  ctx.host.createBranch(ctx.main, branch);
  ctx.host.fetch();
  // A card session may have put a command in the clone's config since openClone checked it.
  const risky = distrustedConfig(ctx.clone, ctx.host.remote);
  if (risky) throw new Error(`clone ${risky}; remove it`);
  ctx.host.fetchInto(ctx.clone);
  o.post(`${initiative.ticket} watch: project branch — ${branch} from ${ctx.main}`);
  return branch;
}

// Where a card lands and branches from: main for a ticket, or its Initiative's project branch. A card under a Done
// Initiative (a gap found after its project PR merged) is a ticket: its project branch gets no PR again.
export function baseOf(o: CycleOptions, ctx: Ctx, card: Card): string {
  if (card.type === 'initiative') return ensureProjectBranch(o, ctx, card);
  if (isTicket(card)) return ctx.main;
  const top = topOf(card, ctx.cards);
  return top.type === 'initiative' && top.column !== COLUMN.done ? ensureProjectBranch(o, ctx, top) : ctx.main;
}

// The same upkeep failure this many times in a row, over at least this long, Blocks the PR's card: a token that
// can't read what upkeep needs never heals itself, and a GitHub outage this long is worth a look anyway.
const UPKEEP_TRIES = 5;
const UPKEEP_FAILING_MS = 15 * MINUTE_MS;

// What the watcher does with the card of a PR whose upkeep found trouble.
async function actOnUpkeep(o: CycleOptions, m: Memo, ctx: Ctx, rec: PrRecord, did: string) {
  const card = await ctx.board.getCard(rec.cardId);
  if (did === 'blocked') markBlocked(o, card);
  // A red CI on a card's own PR is its fix round's to mend: the Flow lead gets the failed log.
  if (did === 'fix' && !(await watcherFixRound(o, ctx, card, 'CI red')) && rec.kind !== 'project')
    queue(o, ctx, { cardId: card.id, event: { kind: 'ci-red', log: failedLog(o, ctx, rec.branch) } });
  if (did === 'conflict') {
    const over = await watcherFixRound(o, ctx, card, `conflict with ${ctx.main}`);
    // The Flow lead routes it to the Engineer's `Conflict:` round.
    if (!over && rec.kind !== 'project') queue(o, ctx, { cardId: card.id, event: { kind: 'landing-conflict' } });
  }
  if (rec.kind === 'project') projectPrTrouble(o, ctx, card, rec.branch, did);
}

// One PR's upkeep. An error anywhere in it is noted, or the board is marked refused; either way the cycle goes on.
async function upkeepOne(o: CycleOptions, m: Memo, ctx: Ctx, prs: PrStore, found: PrRecord) {
  let rec = found;
  try {
    if (rec.failure?.blocked) rec = await resumeAfterFailures(o, ctx, prs, rec);
    const did = await o.upkeep({ rec, sessions: sessionsOf(o, ctx, rec.cardId), board: ctx.board, host: ctx.host, clone: ctx.clone, prs, home: o.home,
      events: o.post, handBack: (card) => handBack(o, ctx, card) });
    if (rec.failure && !rec.failure.blocked) prs.update(rec.cardId, { failure: undefined });
    if (['waiting', 'skipped'].includes(did)) return;
    ctx.dirty = true;
    if (['blocked', 'fix', 'conflict'].includes(did)) await actOnUpkeep(o, m, ctx, rec, did);
    // The PR moved its card, and the section shows each card's status.
    await refreshTimeAndCost(o, m, ctx, { id: rec.cardId });
  } catch (err) {
    if (isForbidden(err)) {
      ctx.refused = true;
      forbidden(o, m, ctx);
      return;
    }
    ctx.dirty = true;
    await upkeepFailed(o, ctx, prs, rec, firstLine(err));
  }
}

// Each PR and each land is on its own: an error anywhere in one (gh, git, a card gone from Kaneo) is noted, and the
// cycle goes on to the next.
export async function upkeepAll(o: CycleOptions, m: Memo, ctxs: Ctx[]) {
  const prs = prStore(o.paths.prs);
  for (const rec of prs.all()) {
    const ctx = ctxs.find((c) => c.projectId === rec.projectId);
    if (!ctx || ctx.refused || o.signal?.aborted) continue;
    await upkeepOne(o, m, ctx, prs, rec);
  }
}

// Noted each time until the card is Blocked for it, then quiet: the card's comment says it once.
async function upkeepFailed(o: Options, ctx: Ctx, prs: PrStore, rec: PrRecord, message: string) {
  const prev = rec.failure?.message === message ? rec.failure : null;
  const failure = { message, count: (prev?.count ?? 0) + 1, since: prev?.since ?? o.now(),
    blocked: !!rec.failure?.blocked };
  prs.update(rec.cardId, { failure });
  if (failure.blocked) return;
  o.post(`watch: note — upkeep of ${rec.url} failed: ${message}`);
  if (failure.count < UPKEEP_TRIES || o.now() - failure.since < UPKEEP_FAILING_MS) return;
  try {
    const card = await ctx.board.getCard(rec.cardId);
    await ctx.board.moveCard(card.id, COLUMN.blocked, `Needs you: upkeep of ${rec.url} failed ${failure.count} `
      + `times in a row: ${message}. Fix the cause, then move this card out of Blocked and the watcher follows the PR `
      + 'again.');
    prs.update(rec.cardId, { phase: 'blocked', failure: { ...failure, blocked: true } });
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
  return prs.update(rec.cardId, { phase: 'ci', noneSeen: 0, failure: undefined }) as PrRecord;
}

// What a land's time entry says, or null for one that never really ran (skipped, or waiting on GitHub).
function landingOutcome(result?: { ok: boolean; reason?: string; skip?: boolean; aborted?: boolean } | null) {
  if (!result || result.skip) return null;
  if (result.aborted) return 'stopped with the watcher';
  return result.ok ? 'landed' : `failed: ${result.reason}`;
}

// A land that went to Blocked (a Claude config change, say) spends no fix round; leaving Blocked resets it. One that
// failed and is still in progress is handed to the watcher's fix round, then to the team within its budget.
async function settleAfterLand(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, result: LandResult | null | undefined) {
  const after = await ctx.board.getCard(card.id);
  if (after.column === COLUMN.blocked) {
    markBlocked(o, card);
    await handBack(o, ctx, after);
  }
  const failed = result && !result.ok && !result.aborted && !result.skip;
  if (failed && after.column === COLUMN.inProgress) {
    await watcherFixRound(o, ctx, after, result.reason ? `land failed: ${result.reason}` : 'land failed');
    // Within the fix-round budget, the team fixes what the land refused.
    const now = await ctx.board.getCard(card.id);
    if (now.column === COLUMN.inProgress) landFailed(o, ctx, now, result.reason ?? 'land failed');
  }
}

type Timer = { logged: boolean };

async function landSteps(o: CycleOptions, m: Memo, ctx: Ctx, prs: PrStore, card: Card, timer: Timer) {
  const log = async (start: number, how: string) => {
    timer.logged = true;
    await logTime(o, m, ctx, card, start, o.now(), landingEntry(how));
  };
  const target = baseOf(o, ctx, card);
  const landStart = o.now();
  setCurrent(o, m, { ticket: card.ticket, phase: 'land', startedAt: new Date(landStart).toISOString() });
  const result = await o.land({
    card, board: ctx.board, clone: ctx.clone, host: ctx.host, target, projectId: ctx.projectId, prs,
    sessions: loadCardState(o, card).sessions, version: m.version,
    home: o.home, events: o.post, signal: o.signal, env: o.env, killGraceMs: o.limits.killGraceMs,
  }).catch(async (err) => {
    await log(landStart, `failed: ${firstLine(err)}`);
    throw err;
  });
  ctx.dirty = true;
  const how = landingOutcome(result);
  if (how) await log(landStart, how);
  if (o.signal?.aborted) return;
  if (result) await afterLand(o, m, ctx, card, target, result);
  await settleAfterLand(o, m, ctx, card, result);
}

// One card's land; an error is noted and the next card goes on.
async function landOne(o: CycleOptions, m: Memo, ctx: Ctx, prs: PrStore, card: Card) {
  const timer: Timer = { logged: false };
  try {
    await landSteps(o, m, ctx, prs, card, timer);
  } catch (err) {
    ctx.dirty = true;
    o.post(`watch: note — landing ${card.ticket} failed: ${firstLine(err)}`);
  } finally {
    setCurrent(o, m, null);
  }
  if (timer.logged && !o.signal?.aborted) await refreshTimeAndCost(o, m, ctx, card);
}

export async function landAll(o: CycleOptions, m: Memo, ctx: Ctx) {
  const prs = prStore(o.paths.prs);
  for (const card of ctx.cards.filter((c) => c.type !== null && c.labels.includes(LABEL.readyToLand))) {
    if (o.signal?.aborted) return;
    await landOne(o, m, ctx, prs, card);
  }
}

const hasPrLine = (card: Card) => /^PR: /m.test(card.description);

export async function openProjectPrFor(o: CycleOptions, m: Memo, ctx: Ctx, initiative: Card) {
  try {
    const branch = projectBranchOf(o, ctx, initiative);
    if (!branch) {
      o.noteOnce(`watch: note — ${initiative.ticket} is wrapped, but ${ctx.host.repo} has no project branch for it`);
      return;
    }
    const pr = await openProjectPr({ initiative, board: ctx.board, host: ctx.host, branch, prs: prStore(o.paths.prs),
      projectId: ctx.projectId, sessions: loadCardState(o, initiative).sessions, version: m.version });
    o.post(`${initiative.ticket} watch: project PR — ${pr.url}`);
    ctx.dirty = true;
  } catch (err) {
    o.post(`watch: note — opening the project PR for ${initiative.ticket} failed: ${firstLine(err)}`);
  }
}

export async function projectPrs(o: CycleOptions, m: Memo, ctx: Ctx) {
  const wrapped = ctx.cards.filter((c) => c.type === 'initiative' && c.column !== COLUMN.done
    && c.labels.includes(LABEL.wrapped) && !hasPrLine(c));
  for (const initiative of wrapped) await openProjectPrFor(o, m, ctx, initiative);
}

export const sortByCreated = (comments: Comment[]) =>
  [...comments].sort((a, b) => (Date.parse(a.createdAt as string) || 0) - (Date.parse(b.createdAt as string) || 0));
export const quoted = (text: string) => text.split('\n').map((l) => `> ${l}`).join('\n');
