// The Flow lead's counters for each card, kept in the board's state file beside the rest of its state. An entry
// that is missing or can't be read gives fresh counters, and says so. Beside them, the role sessions it started on
// each card, so only their handoffs count.
import { isObject } from '../agent-tree.ts';
import { loadBoardState, saveBoardState } from '../watch/card-state.ts';
import type { Ctx, CycleOptions } from '../watch/options.ts';
import type { Counters, Role, TaskRef } from './types.ts';

export const freshCounters = (): Counters => ({
  trail: [],
  questions: { perTask: {}, card: 0 },
  fixHistory: {},
  retries: 0,
  looks: [],
  checkFailures: 0,
  qaFailures: { '1': 0, '2': 0, '3': 0 },
  current: null,
  investigations: 0,
  handledReviews: [],
});

const isNumber = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const isStrings = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const numbersIn = (v: unknown) => isObject(v) && Object.values(v).every(isNumber);

// A shallow check of each field: enough to tell a cut or hand-edited entry from one this file wrote.
const FIELDS: Record<keyof Counters, (v: unknown) => boolean> = {
  trail: isStrings,
  questions: (v) => isObject(v) && numbersIn(v.perTask) && isNumber(v.card),
  fixHistory: (v) => isObject(v) && Object.values(v).every(Array.isArray),
  retries: isNumber,
  looks: isStrings,
  checkFailures: isNumber,
  qaFailures: (v) => numbersIn(v) && ['1', '2', '3'].every((k) => k in (v as object)),
  current: (v) => v === null || (isObject(v) && typeof v.role === 'string' && isNumber(v.round)),
  investigations: isNumber,
  handledReviews: isStrings,
  limited: (v) => v === undefined || typeof v === 'boolean',
};

const isCounters = (v: unknown): v is Counters =>
  isObject(v) && Object.entries(FIELDS).every(([key, ok]) => ok(v[key]));

// A missing entry is a card the Flow lead hasn't counted for yet: said once. An unreadable one is said each time.
export function loadCounters(o: CycleOptions, ctx: Ctx, ticket: string): Counters {
  const saved = loadBoardState(o, ctx).counters?.[ticket];
  if (isCounters(saved)) return saved;
  if (saved === undefined) o.noteOnce(`${ticket} watch: counters — none saved; starting fresh`);
  else o.post(`${ticket} watch: note — its saved counters were unreadable; starting fresh`);
  return freshCounters();
}

// Counters a tick left as they were are not written again.
export function saveCounters(o: CycleOptions, ctx: Ctx, ticket: string, counters: Counters) {
  const state = loadBoardState(o, ctx);
  if (JSON.stringify(state.counters?.[ticket]) === JSON.stringify(counters)) return;
  saveBoardState(o, ctx, { ...state, counters: { ...state.counters, [ticket]: counters } });
}

// A role session the Flow lead started: the only one whose handoff for this (task, role, round) counts.
type StartedSession = { sessionId: string; role: Role; task: TaskRef; round: number };

const isStarted = (v: unknown): v is StartedSession =>
  isObject(v) && typeof v.sessionId === 'string' && typeof v.role === 'string' && isNumber(v.round);

export function startedSessions(o: CycleOptions, ctx: Ctx, ticket: string): StartedSession[] {
  const saved = loadBoardState(o, ctx).started?.[ticket];
  return Array.isArray(saved) ? saved.filter(isStarted) : [];
}

export function recordStarted(o: CycleOptions, ctx: Ctx, ticket: string, session: StartedSession) {
  const state = loadBoardState(o, ctx);
  const started = [...startedSessions(o, ctx, ticket), session];
  saveBoardState(o, ctx, { ...state, started: { ...state.started, [ticket]: started } });
}
