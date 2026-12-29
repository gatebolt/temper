import { itemsOf } from '../handoff-lines.ts';
import type { PlanTask } from '../plan.ts';
import { ANSWER } from '../roles/answer.ts';
import { SPLIT } from '../roles/tech-lead.ts';
import { readSplit, type SplitPiece } from '../split.ts';
import type { CardSplitNote, DoneHandoff, Role, TaskRef } from '../types.ts';
import { finishedTasks, startedTasks, type CardEvent, type Progress, type Worker } from './history.ts';

// `at` is the place of the report that split the card in its events.
export type CardSplit = { at: number; pieces: readonly SplitPiece[] };
export type Piece = SplitPiece & { ticket: string | null; state: 'waiting' | 'being-built' | 'done' };
// `session` is that of the report with the split, and `points` are the card's.
export type SplitToMake = { session: string; points: string; pieces: readonly SplitPiece[] };
export type ToldOfSplit = Pick<CardSplitNote, 'pieces' | 'criteria'>;

type Events = readonly CardEvent[];

// The Architect and the Tech lead are on the whole card while pieces are built too.
const ROLES_AFTER_PIECES: readonly Role[] = ['engineer', 'reviewer', 'tech-writer', 'qa', 'check'];

export function splitIn(events: Events): CardSplit | null {
  for (const [at, event] of events.entries()) {
    if (event.kind !== 'round' && event.kind !== 'answered') continue;
    const pieces = piecesIn(event.handoff);
    if (pieces !== null) return { at, pieces };
  }
  return null;
}

export function piecesIn({ role, fields }: DoneHandoff): SplitPiece[] | null {
  if (role !== 'tech-lead' || fields[SPLIT.key] === undefined) return null;
  const pieces = readSplit(itemsOf(fields[SPLIT.key]));
  return 'refused' in pieces ? null : pieces;
}

// Splits the card, or plans its next piece.
export function plansPiece(handoff: DoneHandoff): boolean {
  return piecesIn(handoff) !== null || isPlanOfItsOwn(handoff);
}

export function piecesOf(progress: Progress): readonly Piece[] | null {
  const split = splitIn(progress.events);
  if (split === null) return null;
  const tickets = ticketsIn(progress.events);
  return split.pieces.map((piece, index) => ({
    ...piece,
    ticket: tickets?.[index] ?? null,
    state: stateOf(progress, split, index),
  }));
}

// Null when the card is not split, or has its sub-tickets.
export function splitToMake(events: Events): SplitToMake | null {
  const split = splitIn(events);
  if (split === null || ticketsIn(events) !== null) return null;
  const report = events[split.at];
  if (report.kind !== 'round' && report.kind !== 'answered') return null;
  const { sessionId: session, fields } = report.handoff;
  return { session, points: String(fields.points), pieces: split.pieces };
}

// Right after the split, as the last event says what the card waits for.
export function withSplitMade(events: Events, tickets: readonly string[]): Events {
  const split = splitIn(events);
  if (split === null) throw new Error('the card is not split, so it has no sub-tickets');
  return events.toSpliced(split.at + 1, 0, { kind: 'split-made', tickets });
}

function ticketsIn(events: Events): readonly string[] | null {
  return events.find((event) => event.kind === 'split-made')?.tickets ?? null;
}

export function pieceOfTask(progress: Progress, task: TaskRef): Piece | null {
  const split = splitIn(progress.events);
  if (split === null) return null;
  const index = split.pieces.findIndex((_, at) => tasksOf(progress, split, at).some(({ n }) => n === task));
  return piecesOf(progress)?.[index] ?? null;
}

export function pieceToPlan(progress: Progress): Piece | null {
  const pieces = piecesOf(progress) ?? [];
  if (pieces.some(({ state }) => state === 'being-built')) return null;
  return pieces.find(({ state }) => state === 'waiting') ?? null;
}

// The split's own report plans the first.
export function plannedPieces(events: Events, { at }: CardSplit): number {
  return 1 + laterPlans(events, at).length;
}

// Those of the split and of the work before it, or those on the card when it is not split.
export function criteriaThatCount({ plan, events }: Progress, onCard: readonly string[]): string[] {
  const split = splitIn(events);
  if (split === null) return [...onCard];
  const before = startedTasks({ plan, events: events.slice(0, split.at) });
  const all = [...before, ...split.pieces].flatMap(({ criteria }) => criteria);
  return [...new Set(all)].sort((one, other) => numberOf(one) - numberOf(other));
}

export function cardSplitIn(progress: Progress): ToldOfSplit | null {
  const pieces = piecesOf(progress);
  if (pieces === null) return null;
  return {
    pieces: pieces.map(({ name, criteria, ticket }) => ({ name, criteria, ticket })),
    criteria: criteriaThatCount(progress, []),
  };
}

export function hasWholeCardWorkStarted(events: Events, { at }: CardSplit): boolean {
  return wholeCardWorkAt(events, at) !== null;
}

export function isWithin(criteria: readonly string[], piece: SplitPiece): boolean {
  return criteria.every((id) => piece.criteria.includes(id));
}

const numberOf = (criterion: string): number => Number(criterion.slice(1));

function stateOf(progress: Progress, split: CardSplit, index: number): Piece['state'] {
  const { events } = progress;
  if (index >= plannedPieces(events, split)) return 'waiting';
  const finished = new Set(finishedTasks(progress).map(({ n }) => n));
  return tasksOf(progress, split, index).every(({ n }) => finished.has(n)) ? 'done' : 'being-built';
}

// A task that starts after the piece was done is the card's own, whatever its criteria are.
function tasksOf({ plan, events }: Progress, split: CardSplit, index: number): PlanTask[] {
  if (index >= plannedPieces(events, split)) return [];
  const end = endOf(events, split, index);
  const tasks = end === null ? (plan ?? []) : startedTasks({ plan, events: events.slice(0, end) });
  const before = new Set(finishedTasks({ plan, events: events.slice(0, split.at) }).map(({ n }) => n));
  return tasks.filter(({ n, criteria }) => !before.has(n) && isWithin(criteria, split.pieces[index]));
}

// Where the next piece was planned, or work on the whole card began. temper starts both only once every task is
// finished.
function endOf(events: Events, { at }: CardSplit, index: number): number | null {
  return laterPlans(events, at)[index] ?? wholeCardWorkAt(events, at);
}

function laterPlans(events: Events, splitAt: number): number[] {
  return events.flatMap((event, at) =>
    at > splitAt && event.kind === 'round' && isPlanOfItsOwn(event.handoff) ? [at] : [],
  );
}

// Never a decision or an answer that changes the plan.
function isPlanOfItsOwn({ role, fields }: DoneHandoff): boolean {
  return role === 'tech-lead' && fields.plan !== undefined && fields[ANSWER.key] === undefined;
}

// Work on the whole card from before the split ends no piece.
function wholeCardWorkAt(events: Events, splitAt: number): number | null {
  const at = events.findIndex((event, place) => place > splitAt && isWholeCardWork(event));
  return at === -1 ? null : at;
}

function isWholeCardWork(event: CardEvent): boolean {
  const worker = workerIn(event);
  return worker?.task === 'card' && ROLES_AFTER_PIECES.includes(worker.role);
}

function workerIn(event: CardEvent): Worker | null {
  if ('handoff' in event) return event.handoff;
  return event.kind === 'memory-full' ? event.worker : null;
}
