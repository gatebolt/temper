// Where the Flow lead's events come from (the watchdog's flag, the user's answers on Blocked cards) and what is done
// with each: the card's facts and counters, decide, then act. Starts go through `start`, which the Flow lead gives:
// it alone knows whether a session may start now.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Card } from '../board.ts';
import { MOVE_MARKER } from '../board.ts';
import type { CycleOptions, Ctx, Memo } from '../watch/options.ts';
import { firstLine } from '../watch/options.ts';
import { prStore } from '../prs.ts';
import { COLUMN } from '../workflow.ts';
import { act } from './act.ts';
import { loadCounters, saveCounters } from './counters-store.ts';
import { decide } from './decide.ts';
import { reviewRecord } from './display.ts';
import { gatherFacts } from './facts.ts';
import { pauseEnd } from './pause-time.ts';
import { fillSummary, type Running } from './flow-lead-session.ts';
import { withShots } from './qa-shots.ts';
import type { AgentRunner } from './runner.ts';
import type { Action, CardFacts, Decision, Event, TeamSettings } from './types.ts';
import { userEvents } from './user-moves.ts';
import type { WriteQueue } from './write-queue.ts';

// Act's events go back through decide at most this many times in one tick.
const MAX_ROUNDS = 5;

export type StartAction = Extract<Action, { kind: 'start' | 'investigate' }>;
export type CardEvent = { ctx: Ctx; card: Card; event: Event };

export type Flow = {
  o: CycleOptions;
  m: Memo;
  q: WriteQueue;
  runner: AgentRunner;
  settings: TeamSettings;
  running: Running[];
  // Cards whose session ended in a pause, told `resumed` once it is over.
  paused: CardEvent[];
  pauseUntil: number | null;
  start(ctx: Ctx, card: Card, action: StartAction): Promise<void>;
};

const isStart = (a: Action): a is StartAction => a.kind === 'start' || a.kind === 'investigate';

// A card the user moved to Backlog (parked) or Done (closed) gets nothing more built: of what decide says, only the
// ended session's comment, its wip commit and a usage-limit pause stand, and its counters stay as they were. An Epic's
// or Initiative's QA on landed work runs whatever its column.
const PARKED = new Set<string>([COLUMN.backlog, COLUMN.done]);
export const isParked = (card: Card) => PARKED.has(card.column) && card.type !== 'epic' && card.type !== 'initiative';
const KEPT_WHEN_PARKED = new Set<Action['kind']>(['comment', 'wip-commit', 'pause']);
const parkedOr = (card: Card, d: Decision): Decision =>
  isParked(card) ? { ...d, actions: d.actions.filter((a) => KEPT_WHEN_PARKED.has(a.kind)) } : d;

export const flagFile = (o: CycleOptions) => path.join(o.paths.state, 'watchdog-flag.json');

type Flag = { ticket?: unknown; session?: unknown; kind?: unknown; raisedAt?: unknown };

// The card the watchdog's flag names, by its ticket or its session; with neither, the card being built.
function flaggedCard(f: Flow, ctxs: Ctx[], flag: Flag): CardEvent | null {
  const event: Event = flag.kind === 'quiet-session' ? { kind: 'flag', quiet: true } : { kind: 'flag' };
  for (const ctx of ctxs) {
    const card = ctx.cards.find((c) => c.ticket === flag.ticket);
    if (card) return { ctx, card, event };
  }
  const r =
    f.running.find((x) => x.session.sessionId === flag.session) ??
    (flag.ticket === undefined && flag.session === undefined ? f.running[0] : undefined);
  return r ? { ctx: r.ctx, card: r.card, event } : null;
}

// A quiet-session flag raised before an Investigator last finished looking at that card's session: the look answered it.
function lookedSince(f: Flow, flag: Flag): boolean {
  if (flag.kind !== 'quiet-session' || typeof flag.raisedAt !== 'string') return false;
  const raised = Date.parse(flag.raisedAt);
  const r = f.running.find((x) => x.card.ticket === flag.ticket && x.started.role !== 'investigator');
  return r?.lookedAt != null && r.lookedAt >= raised;
}

// The flag as an event, and the file's removal once it has been acted on. A flag that names nothing is said and
// removed.
export function readFlag(f: Flow, ctxs: Ctx[]): { found: CardEvent | null; done: () => void } {
  const file = flagFile(f.o);
  const done = () => rmSync(file, { force: true });
  if (!existsSync(file)) return { found: null, done: () => {} };
  let flag: Flag;
  try {
    flag = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    f.o.post(`watch: note — the watchdog's flag was unreadable (${firstLine(err)}); removed it`);
    done();
    return { found: null, done: () => {} };
  }
  if (lookedSince(f, flag)) {
    done();
    return { found: null, done: () => {} };
  }
  const found = flaggedCard(f, ctxs, flag);
  if (found) return { found, done };
  f.o.post(`watch: note — the watchdog's flag (${String(flag.kind)}) names no card the watcher knows; removed it`);
  done();
  return { found: null, done: () => {} };
}

// When the card last went to Blocked, by temper's own move comment; an answer must come after it.
type RawComment = { content: string; createdAt?: string; userId?: string };
const blockedSince = (comments: RawComment[]) =>
  comments
    .filter((c) => c.content.startsWith(`${MOVE_MARKER} Moved to ${COLUMN.blocked}`))
    .map((c) => c.createdAt ?? '')
    .sort()
    .at(-1) ?? new Date(0).toISOString();

// Answers on Blocked cards with no session running. Moves out of Blocked are left to the claim, which goes on from
// the card's committed handoffs.
export async function answers(f: Flow, ctxs: Ctx[]): Promise<CardEvent[]> {
  const botId = f.o.keys.botUser()?.id ?? '';
  const found: CardEvent[] = [];
  for (const ctx of ctxs) {
    for (const card of ctx.cards.filter((c) => c.column === COLUMN.blocked && c.type !== null)) {
      if (f.running.some((r) => r.card.id === card.id)) continue;
      const comments = (await ctx.board.comments(card)) as RawComment[];
      const user = {
        column: card.column,
        labels: card.labels,
        comments: comments.map((c) => ({ authorId: c.userId ?? '', text: c.content, createdAt: c.createdAt ?? '' })),
      };
      for (const event of userEvents(user, botId, blockedSince(comments))) found.push({ ctx, card, event });
    }
  }
  return found;
}

// An answer takes the card out of Blocked at once, unless decide Blocks it again: read twice, it would be decided
// twice. A round for changes asked on a PR takes the card back from In Review, so it lands again.
function withUnblock(card: Card, event: Event, actions: Action[]): Action[] {
  const back = { kind: 'move', column: COLUMN.inProgress } as const;
  if (event.kind === 'tick' && card.column === COLUMN.inReview && actions.some(isStart)) return [back, ...actions];
  if (event.kind !== 'answer' || card.column !== COLUMN.blocked || actions.some((a) => a.kind === 'block'))
    return actions;
  return [back, ...actions];
}

// Every PR that waits on review is looked at each tick, so changes asked on it reach decide.
export function reviewTicks(f: Flow, ctxs: Ctx[]): CardEvent[] {
  const waiting = prStore(f.o.paths.prs)
    .all()
    .filter((r) => r.phase === 'review');
  return waiting.flatMap((r) => {
    const ctx = ctxs.find((x) => x.projectId === r.projectId);
    const card = ctx?.cards.find((x) => x.id === r.cardId);
    if (!ctx || !card || f.running.some((x) => x.card.id === card.id)) return [];
    return [{ ctx, card, event: { kind: 'tick' } as Event }];
  });
}

// A round for changes asked on a PR: upkeep leaves the PR until the card lands again.
function holdPr(f: Flow, card: Card, event: Event, actions: Action[]) {
  if (event.kind === 'tick' && actions.some(isStart)) prStore(f.o.paths.prs).update(card.id, { phase: 'fixing' });
}

// Ops writes the card's review record from its committed handoffs as it readies the card to land.
const withRecord = (facts: CardFacts, d: Decision): Decision => ({
  ...d,
  actions: d.actions.map((a) => (a.kind === 'ready-to-land' ? { ...a, record: reviewRecord(facts.handoffs) } : a)),
});

// A usage limit's pause: until its reset, or a fixed wait when the reset can't be read, which is said.
function pausedUntil(o: CycleOptions, until: string): number | null {
  const at = pauseEnd(until, o.now(), o.limits.backoffMaxMs);
  if (!Number.isFinite(Date.parse(until)) && at !== null)
    o.post(`watch: note — the reset time "${until}" can't be read; trying again at ${new Date(at).toISOString()}`);
  return at;
}

// One event on one card: decided, carried out, and its counters kept. Returns whether anything was done.
export async function handle(f: Flow, { ctx, card, event }: CardEvent, round = 1): Promise<boolean> {
  const { o, m } = f;
  const facts = await gatherFacts(o, ctx, card, o.limits);
  const given = event.kind === 'session-ended' ? await withShots(ctx, card, facts, fillSummary(event, facts)) : event;
  const d = withRecord(facts, parkedOr(card, decide(facts, loadCounters(o, ctx, card.ticket), given, f.settings)));
  const parked = isParked(card);
  const rest = withUnblock(card, event, d.actions).filter((a) => !isStart(a));
  holdPr(f, card, event, d.actions);
  if (rest.some((a) => a.kind === 'pause')) f.paused.push({ ctx, card, event: { kind: 'resumed' } });
  const running = f.running.find((r) => r.card.id === card.id && r.started.role !== 'investigator');
  const acted = await act(o, m, ctx, card, rest, f.q, running?.session ?? null, f.runner);
  if (acted.pauseUntil) f.pauseUntil = pausedUntil(o, acted.pauseUntil);
  if (!parked) saveCounters(o, ctx, card.ticket, d.counters);
  const did = d.actions.some((a) => a.kind !== 'wait');
  if (acted.events.length) {
    if (round >= MAX_ROUNDS) {
      o.post(`${card.ticket} watch: note — ${MAX_ROUNDS} rounds of events in one poll; the rest wait for the next`);
      return true;
    }
    for (const next of acted.events) await handle(f, { ctx, card, event: next }, round + 1);
    return true;
  }
  for (const action of d.actions.filter(isStart)) await f.start(ctx, card, action);
  return did;
}

// handle, with any failure said once rather than thrown: one card's trouble never stops the others.
export async function handleSafely(f: Flow, e: CardEvent): Promise<boolean> {
  try {
    return await handle(f, e);
  } catch (err) {
    f.o.noteOnce(`${e.card.ticket} watch: note — ${e.event.kind} not acted on: ${firstLine(err)}`);
    return false;
  }
}
