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
import { isInstant, pauseEnd } from './pause-time.ts';
import { fillSummary, type Running, withLines } from './flow-lead-session.ts';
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
  // The pause is one more in a streak already said: its end is not said either.
  pauseQuiet: boolean;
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

type Flag = { ticket?: unknown; kind?: unknown; raisedAt?: unknown };

// The card on the first of `ctxs` that is its board, or null. Put the board a card was last seen on after those read
// now, and it is looked for there when its board was not read.
export function findCard(ctxs: Ctx[], { projectId, cardId }: { projectId: string; cardId: string }) {
  const ctx = ctxs.find((x) => x.projectId === projectId);
  const card = ctx?.cards.find((x) => x.id === cardId);
  return ctx && card ? { ctx, card } : null;
}

const building = (f: Flow, ticket: unknown) =>
  f.running.find((x) => x.card.ticket === ticket && x.started.role !== 'investigator');

// The card of the quiet session the flag names by its ticket, as the board shows it now; null when none runs there.
function flaggedCard(f: Flow, ctxs: Ctx[], flag: Flag): CardEvent | null {
  const r = building(f, flag.ticket);
  if (!r) return null;
  const ctx = ctxs.find((x) => x.cards.some((c) => c.id === r.card.id)) ?? r.ctx;
  const card = ctx.cards.find((c) => c.id === r.card.id) ?? r.card;
  return { ctx, card, event: { kind: 'flag' } };
}

// A quiet-session flag raised before an Investigator last finished looking at that card's session: the look answered it.
function lookedSince(f: Flow, flag: Flag): boolean {
  if (typeof flag.raisedAt !== 'string') return false;
  const raised = Date.parse(flag.raisedAt);
  const r = building(f, flag.ticket);
  return r?.lookedAt != null && r.lookedAt >= raised;
}

const NONE = { found: null, done: () => {} };

function parsed(f: Flow, file: string): Flag | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    f.o.post(`watch: note — the watchdog's flag was unreadable (${firstLine(err)}); removed it`);
    return null;
  }
}

// The flag as an event, and the file's removal once it has been acted on. Only a quiet-session flag is trouble with a
// session, the one running on its ticket. A watcher-frozen flag is read by a watcher that polls again, so it is only
// said; it, and a flag that names no running session, is removed at once.
export function readFlag(f: Flow, ctxs: Ctx[]): { found: CardEvent | null; done: () => void } {
  const file = flagFile(f.o);
  const done = () => rmSync(file, { force: true });
  if (!existsSync(file)) return NONE;
  const flag = parsed(f, file);
  if (flag?.kind === 'quiet-session' && !lookedSince(f, flag)) {
    const found = flaggedCard(f, ctxs, flag);
    if (found) return { found, done };
    f.o.post(`watch: note — the watchdog's quiet-session flag names no session running now; removed it`);
  } else if (flag?.kind === 'watcher-frozen') {
    f.o.post(`watch: note — the watchdog saw the watcher frozen since ${String(flag.raisedAt)}; it is polling again`);
  } else if (flag && flag.kind !== 'quiet-session') {
    f.o.post(`watch: note — the watchdog's flag (${String(flag.kind)}) is no kind the watcher acts on; removed it`);
  }
  done();
  return NONE;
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
    const found = findCard(ctxs, r);
    if (!found || f.running.some((x) => x.card.id === found.card.id)) return [];
    return [{ ...found, event: { kind: 'tick' } as Event }];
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

// A usage limit's pause: until its reset, or a fixed recheck when the reset is words, which is said. A reset already
// past by now holds nothing, so its end is said at once. A quiet pause says neither.
function pausedUntil(o: CycleOptions, until: string, quiet: boolean): number | null {
  const at = pauseEnd(until, o.now());
  if (quiet) return at;
  if (at === null) o.post('watch: pause ended — the usage limit has reset');
  else if (!isInstant(until))
    o.post(`watch: note — the reset time "${until}" can't be read; trying again at ${new Date(at).toISOString()}`);
  return at;
}

// One event on one card: decided, carried out, and its counters kept. Returns whether anything was done.
export async function handle(f: Flow, { ctx, card, event }: CardEvent, round = 1): Promise<boolean> {
  const { o, m } = f;
  const facts = await gatherFacts(o, ctx, card, o.limits);
  const given =
    event.kind === 'session-ended'
      ? await withShots(ctx, card, facts, withLines(ctx, facts, fillSummary(event, facts)))
      : event;
  const d = withRecord(facts, parkedOr(card, decide(facts, loadCounters(o, ctx, card.ticket), given, f.settings)));
  const parked = isParked(card);
  const rest = withUnblock(card, event, d.actions).filter((a) => !isStart(a));
  holdPr(f, card, event, d.actions);
  if (rest.some((a) => a.kind === 'pause')) f.paused.push({ ctx, card, event: { kind: 'resumed' } });
  const running = building(f, card.ticket);
  const acted = await act({ o, m, ctx, card, q: f.q, running: running?.session ?? null, runner: f.runner }, rest);
  if (acted.pauseUntil) {
    f.pauseQuiet = Boolean(acted.pauseQuiet);
    f.pauseUntil = pausedUntil(o, acted.pauseUntil, f.pauseQuiet);
  }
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
export async function handleSafely(f: Flow, e: CardEvent, onFail = () => {}): Promise<boolean> {
  try {
    return await handle(f, e);
  } catch (err) {
    f.o.noteOnce(`${e.card.ticket} watch: note — ${e.event.kind} not acted on: ${firstLine(err)}`);
    onFail();
    return false;
  }
}
