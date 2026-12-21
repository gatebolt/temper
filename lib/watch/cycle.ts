import { readPause } from '../vm/pause.ts';
import { COLUMN } from '../workflow.ts';
import { type Options, type CycleOptions, type Ctx, type Memo } from './options.ts';
import { writeStatus } from './status.ts';
import { sessionGone, stopIfUpdated, pausedNow, newVersion } from './refusals.ts';
import { handBackLeftovers, resetAnswered } from './card-state.ts';
import { noteUntyped, onBoard, openBoards, refresh, resumeInitiatives, projectBlocks } from './boards.ts';
import { upkeepAll, landAll, projectPrs } from './landing.ts';
import { followUps, rollUps } from './follow-ups.ts';
import { safetyNetReady } from '../team/role-session.ts';
import { createFlowLead } from '../team/flow-lead.ts';

function sayIdle(o: Options, m: Memo, ctxs: Ctx[]) {
  if (m.idle) return;
  m.idle = true;
  const blocked = ctxs.flatMap((c) => c.cards).filter((c) => c.column === COLUMN.blocked).length;
  o.post(`watch: idle — ${blocked ? `${blocked} Blocked, ` : ''}nothing Ready`);
}

export async function cycle(o: CycleOptions, m: Memo) {
  o.noteOnce = (line: string) => {
    if (!m.noted.has(line)) o.post(line);
    m.noted.add(line);
  };
  const ctxs = await openBoards(o, m);
  m.ctxs = ctxs;
  m.lastPollAt = new Date(o.now()).toISOString();
  const dropRefused = () => { for (const ctx of ctxs.filter((c) => c.refused)) ctxs.splice(ctxs.indexOf(ctx), 1); };
  const eachBoard = async (fn: (ctx: Ctx) => Promise<void>) => {
    for (const ctx of [...ctxs]) await onBoard(o, m, ctx, () => fn(ctx));
    dropRefused();
  };
  await eachBoard(async (ctx) => {
    noteUntyped(o, m, ctx.cards);
    resetAnswered(o, ctx.cards);
    await resumeInitiatives(ctx);
    await projectBlocks(o, ctx);
  });
  writeStatus(o, m);
  await upkeepAll(o, m, ctxs);
  dropRefused();
  await eachBoard(async (ctx) => {
    if (ctx.dirty) { await refresh(ctx); ctx.dirty = false; }
    await landAll(o, m, ctx);
    if (ctx.dirty) { await refresh(ctx); ctx.dirty = false; }
    await followUps(o, ctx);
    await rollUps(ctx);
    if (ctx.dirty) { await refresh(ctx); ctx.dirty = false; }
    await projectPrs(o, m, ctx);
    if (ctx.dirty) { await refresh(ctx); ctx.dirty = false; }
    await handBackLeftovers(o, ctx);
  });
  writeStatus(o, m);
  // A new version is taken up only between sessions; until then no session starts.
  if (sessionGone(m) && !o.signal?.aborted) stopIfUpdated(o, m);
  // A pause is acknowledged only once no session runs; until then it holds every new start.
  const paused = sessionGone(m) ? pausedNow(o, m) : readPause(o.home) !== null;
  const held = paused || !safetyNetReady(o, m) || newVersion(o, m) !== null;
  m.flow ??= createFlowLead(o.team);
  const ran = (await m.flow.tick(o, m, ctxs, { held })) === 'ran';
  dropRefused();
  if (!o.signal?.aborted) await eachBoard(async (ctx) => {
    await refresh(ctx);
    await handBackLeftovers(o, ctx);
  });
  writeStatus(o, m);
  if (ran) return 'ran';
  sayIdle(o, m, ctxs);
  return 'idle';
}
