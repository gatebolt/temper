import { COLUMN } from '../workflow.ts';
import { type Options, type CycleOptions, type Ctx, type Memo } from './options.ts';
import { writeStatus } from './status.ts';
import { sessionGone, stopIfUpdated, pausedNow } from './refusals.ts';
import { handBackLeftovers, resetAnswered } from './card-state.ts';
import { noteUntyped, onBoard, openBoards, refresh, resumeInitiatives, projectBlocks } from './boards.ts';
import { upkeepAll, landAll, projectPrs } from './landing.ts';
import { followUps, rollUps } from './follow-ups.ts';
import { safetyNetReady } from '../team/role-session.ts';
import { buildOne } from './card-run.ts';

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
  if (!sessionGone(m)) throw new Error("the last card session's processes could not be stopped");
  const ctxs = await openBoards(o, m);
  m.ctxs = ctxs;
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
  if (o.signal?.aborted) return 'idle';
  stopIfUpdated(o, m);
  if (pausedNow(o, m) || !safetyNetReady(o, m)) return 'idle';
  const ran = await buildOne(o, m, ctxs);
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
