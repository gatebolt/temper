import type { Card } from '../board.ts';
import { HostError } from '../githost/host-error.ts';
import { leaveToUserFromNowOn, prStore, type PrStore } from '../prs.ts';
import { pullRequestNotFollowed, withDetails } from '../team/core/decisions/stops.ts';
import { dropFix } from '../team/finished-cards.ts';
import { landingEntry } from '../time-cost.ts';
import { LABEL, LANDABLE } from '../workflow.ts';
import { besideLanding } from './beside-landing.ts';
import { firstLine } from './text.ts';
import type { PullRequestOptions } from './options.ts';
import type { Ctx, Memo } from './types.ts';
import { setCurrent } from './status.ts';
import { loadCardState } from './card-state.ts';
import { cardSpeaker, type CardSpeaker } from './card-speaker.ts';
import { logTime, refreshTimeAndCost } from './time-entries.ts';
import { baseOf, isInPausedProject } from './project-branch.ts';
import { followBase } from './pull-request-base.ts';

// What a land's time entry says, or null for one that never really ran (skipped, or waiting on GitHub).
function landingOutcome(result?: { ok: boolean; reason?: string; skip?: boolean; aborted?: boolean } | null) {
  if (!result || result.skip) return null;
  if (result.aborted) return 'stopped with the watcher';
  return result.ok ? 'landed' : `failed: ${result.reason}`;
}

export async function landAll(o: PullRequestOptions, m: Memo, ctx: Ctx) {
  const prs = prStore(o.paths.prs);
  const isLeftToLanding = (card: Card) =>
    card.type !== null &&
    card.labels.includes(LABEL.readyToLand) &&
    card.id !== m.build?.card.id &&
    !m.notLookedAt.has(card.id);
  for (const card of ctx.cards.filter(isLeftToLanding)) {
    if (o.signal?.aborted) return;
    const logged = await landOne(o, m, ctx, prs, card);
    if (logged && !o.signal?.aborted) await refreshTimeAndCost(o, m, ctx, card);
  }
}

type Landing = { m: Memo; ctx: Ctx; prs: PrStore; speaker: CardSpeaker; card: Card };

// Whether the card's pull request goes into `target` now. A base that GitHub refuses stays refused until the user has put
// that right. A card that the user has moved away is left to landing, which takes its label off.
async function followsTo(target: string, { m, ctx, prs, speaker, card }: Landing): Promise<boolean> {
  if (!LANDABLE.has(card.column)) return true;
  try {
    await followBase({ m, ctx, prs }, card, target);
    return true;
  } catch (err) {
    if (!(err instanceof HostError) || err.kind !== 'refused') throw err;
    leaveToUserFromNowOn(prs, card.id);
    const pullRequest = prs.get(card.id)?.url;
    const happened = withDetails(`GitHub refused ${target} as the new base of ${pullRequest}`, [err.message]);
    await speaker.block(card, pullRequestNotFollowed(happened));
    await ctx.board.unlabel(card.id, LABEL.readyToLand);
    return false;
  }
}

// Lands one card; returns whether its time entry was logged.
async function landOne(o: PullRequestOptions, m: Memo, ctx: Ctx, prs: PrStore, card: Card) {
  const speaker = cardSpeaker(o, m, ctx);
  let logged = false;
  const log = async (start: number, how: string) => {
    logged = true;
    await logTime(o, m, ctx, card, start, o.now(), landingEntry(how));
  };
  try {
    if (await isInPausedProject(ctx, card)) return logged;
    if (await speaker.finishSending(card)) {
      ctx.dirty = true;
      return logged;
    }
    const target = await baseOf(o, ctx, card);
    if (!(await followsTo(target, { m, ctx, prs, speaker, card }))) {
      ctx.dirty = true;
      return logged;
    }
    const landStart = o.now();
    setCurrent(o, m, { ticket: card.ticket, phase: 'land', startedAt: new Date(landStart).toISOString() });
    const landing = {
      card,
      board: ctx.board,
      clone: ctx.clone,
      host: ctx.host,
      target,
      isInProject: target !== ctx.main,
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
      ...speaker,
    };
    const result = await besideLanding(o, m, () => o.land(landing)).catch(async (err) => {
      await log(landStart, `failed: ${firstLine(err)}`);
      throw err;
    });
    ctx.dirty = true;
    if (result.ok) dropFix(m.finishedCards, card.id);
    const how = landingOutcome(result);
    if (how) await log(landStart, how);
  } catch (err) {
    ctx.dirty = true;
    o.post(`watch: note — landing ${card.ticket} failed: ${firstLine(err)}`);
  } finally {
    setCurrent(o, m, null);
  }
  return logged;
}
