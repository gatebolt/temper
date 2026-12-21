import type { Card } from '../board.ts';
import { prStore } from '../prs.ts';
import { COLUMN, LABEL, pickAcross, wrapUpDue } from '../workflow.ts';
import { firstLine } from './text.ts';
import { resolveClaude } from './refusals.ts';
import type { Ctx, CycleOptions, Memo, Options, WatchOptions } from './types.ts';
import { asPicked, sessionGone, writeStatus } from './status.ts';
import { startKeys } from './bot-keys.ts';
import { memoOf, resolveOptions } from './options.ts';
import { resetAnswered } from './card-state.ts';
import { onBoard } from './forbidden.ts';
import { handBackLeftovers } from './assignment.ts';
import { refreshTimeAndCost } from './time-entries.ts';
import { noteUntyped, openBoards, refresh } from './boards.ts';
import { baseOf } from './project-branch.ts';
import { upkeepAll } from './pr-upkeep.ts';
import { projectPrs } from './project-prs.ts';
import { landAll } from './landing.ts';
import { followUps } from './follow-ups.ts';
import { rollUpStart, rollUps } from './roll-ups.ts';
import { projectBlocks, resumeInitiatives } from './initiatives.ts';
import { stopIfUpdated } from './version-check.ts';
import { pausedNow } from './pause.ts';
import { safetyNetReady } from './safety-net-ready.ts';
import { runCard, wrapUp } from './card-run.ts';

// An idle watcher signs in this often, to accept the bot's invites; a busy one signs in for each session's key.
const INVITE_CHECK_MS = 5 * 60_000;

// The one session this cycle runs, in order: a due wrap-up, an Initiative fixing its project PR, then the next card
// across the boards. Returns whether anything ran.
async function buildOne(o: CycleOptions, m: Memo, ctxs: Ctx[]) {
  const prs = prStore(o.paths.prs);
  const startable = (c: Card) =>
    c.column === COLUMN.inProgress && !c.labels.includes(LABEL.paused) && !c.labels.includes(LABEL.readyToLand);
  // Before the claim: a project branch that can't be made or pushed leaves the card where it was.
  const baseFor = (ctx: Ctx, card: Card) => {
    try {
      return baseOf(o, ctx, card);
    } catch (err) {
      o.post(`watch: note — ${card.ticket} can't start: its base branch on ${ctx.host.repo}: ${firstLine(err)}`);
      return null;
    }
  };
  // After every session not stopped by a shutdown, the Initiative's time and cost is brought up to date.
  const run = (ctx: Ctx, card: Card, fn: () => Promise<unknown>) =>
    onBoard(o, m, ctx, async () => {
      await fn();
      if (!o.signal?.aborted) await refreshTimeAndCost(o, m, ctx, card);
    });
  for (const ctx of ctxs) {
    const due = ctx.cards.find(
      (c) => c.type === 'initiative' && startable(c) && !c.labels.includes(LABEL.wrapped) && wrapUpDue(ctx.cards, c),
    );
    const base = due && baseFor(ctx, due);
    if (base) return run(ctx, due, () => wrapUp(o, m, ctx, due, base));
  }
  for (const ctx of ctxs) {
    const fixing = ctx.cards.find((c) => c.type === 'initiative' && startable(c) && prs.get(c.id)?.phase === 'fixing');
    const base = fixing && baseFor(ctx, fixing);
    if (base) return run(ctx, fixing, () => runCard(o, m, ctx, fixing, { base, resume: true }));
  }
  const picked = pickAcross(
    ctxs.map((c) => ({ projectId: c.projectId, cards: asPicked(o, c.cards) })),
    m.lastBoard,
  );
  if (!picked) return false;
  m.lastBoard = picked.projectId;
  const ctx = ctxs.find((c) => c.projectId === picked.projectId) as Ctx;
  const base = baseFor(ctx, picked.card);
  if (!base) return false;
  return run(ctx, picked.card, async () => {
    await rollUpStart(ctx, picked.card);
    await runCard(o, m, ctx, picked.card, { base });
  });
}

function sayIdle(o: Options, m: Memo, ctxs: Ctx[]) {
  if (m.idle) return;
  m.idle = true;
  const blocked = ctxs.flatMap((c) => c.cards).filter((c) => c.column === COLUMN.blocked).length;
  o.post(`watch: idle — ${blocked ? `${blocked} Blocked, ` : ''}nothing Ready`);
}

async function refreshIfDirty(ctx: Ctx) {
  if (!ctx.dirty) return;
  await refresh(ctx);
  ctx.dirty = false;
}

// Before any PR is followed: answers to Blocked cards are read, and Initiatives picked up or Blocked.
async function readMoves(o: CycleOptions, m: Memo, ctx: Ctx) {
  noteUntyped(o, m, ctx.cards);
  resetAnswered(o, ctx.cards);
  await resumeInitiatives(ctx);
  await projectBlocks(o, ctx);
}

// Each step sees the board as the one before it left it.
async function settleBoard(o: CycleOptions, m: Memo, ctx: Ctx) {
  await refreshIfDirty(ctx);
  await landAll(o, m, ctx);
  await refreshIfDirty(ctx);
  await followUps(o, ctx);
  await rollUps(ctx);
  await refreshIfDirty(ctx);
  await projectPrs(o, m, ctx);
  await refreshIfDirty(ctx);
  await handBackLeftovers(o, ctx);
}

async function cycle(o: CycleOptions, m: Memo) {
  o.noteOnce = (line: string) => {
    if (!m.noted.has(line)) o.post(line);
    m.noted.add(line);
  };
  if (!sessionGone(m)) throw new Error("the last card session's processes could not be stopped");
  const ctxs = await openBoards(o, m);
  m.ctxs = ctxs;
  const dropRefused = () => {
    for (const ctx of ctxs.filter((c) => c.refused)) ctxs.splice(ctxs.indexOf(ctx), 1);
  };
  const eachBoard = async (fn: (ctx: Ctx) => Promise<void>) => {
    for (const ctx of [...ctxs]) await onBoard(o, m, ctx, () => fn(ctx));
    dropRefused();
  };
  await eachBoard((ctx) => readMoves(o, m, ctx));
  writeStatus(o, m);
  await upkeepAll(o, m, ctxs);
  dropRefused();
  await eachBoard((ctx) => settleBoard(o, m, ctx));
  writeStatus(o, m);
  if (o.signal?.aborted) return 'idle';
  stopIfUpdated(o, m);
  if (pausedNow(o, m) || !safetyNetReady(o, m)) return 'idle';
  const ran = await buildOne(o, m, ctxs);
  dropRefused();
  if (!o.signal?.aborted)
    await eachBoard(async (ctx) => {
      await refresh(ctx);
      await handBackLeftovers(o, ctx);
    });
  writeStatus(o, m);
  if (ran) return 'ran';
  sayIdle(o, m, ctxs);
  return 'idle';
}

export async function runCycle(opts: WatchOptions) {
  const m = memoOf(opts);
  const o = resolveOptions(opts, m) as CycleOptions;
  const claude = resolveClaude(opts.claude, o.env);
  if (claude) o.claude = claude;
  await startKeys(o, m);
  // A role changed since a check passed shows no 403 until the bot tries what it lost or gained: each new key asks
  // again.
  if (await o.keys.maybeSwapWatcherKey()) {
    for (const [workspaceId, known] of m.rights) if (known.result.ok) m.rights.delete(workspaceId);
  }
  await o.keys.maybeAcceptInvites(INVITE_CHECK_MS);
  const status = await cycle(o, m);
  if (status !== 'idle') m.idle = false;
  return status;
}
