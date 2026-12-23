import type { Card } from '../board.ts';
import { prStore } from '../prs.ts';
import type { PrStore } from '../prs.ts';
import { landingEntry } from '../time-cost.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import { firstLine } from './text.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';
import { setCurrent } from './status.ts';
import { loadCardState, markBlocked } from './card-state.ts';
import { handBack } from './assignment.ts';
import { watcherFixRound } from './block.ts';
import { logTime, refreshTimeAndCost } from './time-entries.ts';
import { baseOf } from './project-branch.ts';

// What a land's time entry says, or null for one that never really ran (skipped, or waiting on GitHub).
function landingOutcome(result?: { ok: boolean; reason?: string; skip?: boolean; aborted?: boolean } | null) {
  if (!result || result.skip) return null;
  if (result.aborted) return 'stopped with the watcher';
  return result.ok ? 'landed' : `failed: ${result.reason}`;
}

type LandResult = Awaited<ReturnType<CycleOptions['land']>>;

export async function landAll(o: CycleOptions, m: Memo, ctx: Ctx) {
  const prs = prStore(o.paths.prs);
  for (const card of ctx.cards.filter((c) => c.type !== null && c.labels.includes(LABEL.readyToLand))) {
    if (o.signal?.aborted) return;
    const logged = await landOne(o, m, ctx, prs, card);
    if (logged && !o.signal?.aborted) await refreshTimeAndCost(o, m, ctx, card);
  }
}

// Lands one card; returns whether its time entry was logged.
async function landOne(o: CycleOptions, m: Memo, ctx: Ctx, prs: PrStore, card: Card) {
  let logged = false;
  const log = async (start: number, how: string) => {
    logged = true;
    await logTime(o, m, ctx, card, start, o.now(), landingEntry(how));
  };
  try {
    const target = baseOf(o, ctx, card);
    const landStart = o.now();
    setCurrent(o, m, { ticket: card.ticket, phase: 'land', startedAt: new Date(landStart).toISOString() });
    const result = await o
      .land({
        card,
        board: ctx.board,
        clone: ctx.clone,
        host: ctx.host,
        target,
        projectId: ctx.projectId,
        prs,
        sessions: loadCardState(o, card).sessions,
        version: m.version,
        home: o.home,
        events: o.post,
        secrets: o.secrets,
        signal: o.signal,
        env: o.env,
        killGraceMs: o.limits.killGraceMs,
      })
      .catch(async (err) => {
        await log(landStart, `failed: ${firstLine(err)}`);
        throw err;
      });
    ctx.dirty = true;
    const how = landingOutcome(result);
    if (how) await log(landStart, how);
    if (!o.signal?.aborted) await settleLandedCard(o, ctx, card, result);
  } catch (err) {
    ctx.dirty = true;
    o.post(`watch: note — landing ${card.ticket} failed: ${firstLine(err)}`);
  } finally {
    setCurrent(o, m, null);
  }
  return logged;
}

async function settleLandedCard(o: CycleOptions, ctx: Ctx, card: Card, result: LandResult) {
  const after = await ctx.board.getCard(card.id);
  // A land that went to Blocked (a Claude config change, say) spends no fix round; leaving Blocked resets it.
  if (after.column === COLUMN.blocked) {
    markBlocked(o, card);
    await handBack(o, ctx, after);
  }
  const failed = result && !result.ok && !result.aborted && !result.skip;
  if (failed && after.column === COLUMN.inProgress) {
    await watcherFixRound(o, ctx, after, result.reason ? `land failed: ${result.reason}` : 'land failed');
  }
}
