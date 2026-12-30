import { itemsOf } from '../handoff-lines.ts';
import type { PlanTask } from '../plan.ts';
import { ANSWER } from '../roles/answer.ts';
import { SPLIT } from '../roles/tech-lead.ts';
import { readSplit, type SplitPiece } from '../split.ts';
import type { CardSplitNote, DocsCriterion, DoneHandoff, Role, TaskRef } from '../types.ts';
import {
  droppedTasks,
  finishedTasks,
  startedTasks,
  workerIn,
  type CardEvent,
  type PieceMoved,
  type Progress,
} from './history.ts';

// `at` is the place of the report that split the card in its events.
export type CardSplit = { at: number; pieces: readonly SplitPiece[] };
export type Piece = SplitPiece & { ticket: string | null; state: PieceState };
export type PieceState = 'waiting' | 'being-built' | 'done' | 'held' | 'left-out';
// `session` is that of the report with the split, and `points` are the card's.
export type SplitToMake = { session: string; points: string; pieces: readonly SplitPiece[] };
export type ToldOfSplit = Pick<CardSplitNote, 'pieces' | 'criteria' | 'droppedTasks'>;
// The pieces that a plan has tasks for by now.
export type PlannedPieces = { split: CardSplit; planned: readonly SplitPiece[]; progress: Progress };
export type PieceToDrop = { piece: Piece; tasks: readonly number[] };
// How far a piece is. `plannedAt`: the place of its newest plan in the events. A piece that was dropped is planned again
// when the user brings it back.
type Track = { plannedAt: number | null; isToPlan: boolean; out: 'held' | 'left-out' | null; isToDrop: boolean };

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
  return tracksIn(progress.events, split).map((track, index) => ({
    ...split.pieces[index],
    ticket: tickets?.[index] ?? null,
    state: stateOf(progress, split, index, track),
  }));
}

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
  const tracks = tracksIn(progress.events, split);
  const index = tracks.findIndex((track, place) => tasksOf(progress, split, place, track).some(({ n }) => n === task));
  return piecesOf(progress)?.[index] ?? null;
}

export function pieceToPlan(progress: Progress): Piece | null {
  const pieces = piecesOf(progress) ?? [];
  if (pieces.some(({ state }) => state === 'being-built')) return null;
  return pieces.find(({ state }) => state === 'waiting') ?? null;
}

export function pieceToDrop(progress: Progress): PieceToDrop | null {
  const split = splitIn(progress.events);
  if (split === null) return null;
  const tracks = tracksIn(progress.events, split);
  const index = tracks.findIndex(({ isToDrop }) => isToDrop);
  const piece = piecesOf(progress)?.[index];
  if (piece === undefined) return null;
  const { isToPlan } = tracks[index];
  const settled = settledTasks(progress);
  const tasks = isToPlan ? [] : tasksOf(progress, split, index, tracks[index]).map(({ n }) => n);
  return { piece, tasks: tasks.filter((n) => !settled.has(n)) };
}

// The held pieces that keep the card from going on: the one that is half built, or all when nothing else is to be built.
export function piecesInTheWay(progress: Progress): readonly Piece[] {
  const split = splitIn(progress.events);
  const pieces = piecesOf(progress);
  if (split === null || pieces === null) return [];
  const tracks = tracksIn(progress.events, split);
  const held = pieces.filter(({ state }) => state === 'held');
  const halfBuilt = held.filter((piece) => !tracks[pieces.indexOf(piece)].isToPlan);
  if (halfBuilt.length > 0) return halfBuilt;
  return pieces.some(({ state }) => state === 'waiting' || state === 'being-built') ? [] : held;
}

// Those of which the plan has tasks, once it has the next one too when `withNext`.
export function plannedPieces(events: Events, split: CardSplit, { withNext }: { withNext: boolean }): SplitPiece[] {
  const tracks = tracksIn(events, split);
  const next = withNext ? nextToPlan(tracks) : -1;
  return split.pieces.filter((_, index) => !tracks[index].isToPlan || index === next);
}

// Without those of the pieces that the user took out. QA and the Check go by these.
export function criteriaThatCount(progress: Progress, onCard: readonly string[]): string[] {
  const leftOut = criteriaLeftOut(progress);
  return criteriaOfPlan(progress, onCard).filter((id) => !leftOut.includes(id));
}

// Those that the Tech writer owns. An older plan can have text that only looks like the section for them, so a task that
// is still built keeps what it names.
export function docsCriteriaThatCount(progress: Progress): readonly DocsCriterion[] {
  const ofTasks = owningTasks(progress).flatMap(({ criteria }) => criteria);
  const elsewhere = [...ofTasks, ...criteriaLeftOut(progress)];
  return (progress.plan?.docsCriteria ?? []).filter(({ id }) => !elsewhere.includes(id));
}

export function owningTasks(progress: Progress): PlanTask[] {
  const { plan, events } = progress;
  const split = splitIn(events);
  const pieces = split && { split, planned: plannedPieces(events, split, { withNext: false }), progress };
  return tasksThatOwn(plan?.tasks ?? [], pieces);
}

// Each with only the criteria that it owns. Nobody builds a dropped task. What a piece still had open at the split is
// not owned by a task that was finished before it.
export function tasksThatOwn(tasks: readonly PlanTask[], pieces: PlannedPieces | null): PlanTask[] {
  if (pieces === null) return [...tasks];
  const { split, planned, progress } = pieces;
  const dropped = droppedTasks(progress.events);
  const before = finishedBefore(split, progress);
  const isOpen = (id: string) => planned.some(({ criteria }) => criteria.includes(id));
  return tasks
    .filter(({ n }) => !dropped.has(n))
    .map((task) => (before.has(task.n) ? { ...task, criteria: task.criteria.filter((id) => !isOpen(id)) } : task));
}

function finishedBefore({ at }: CardSplit, { plan, events }: Progress): ReadonlySet<number> {
  return new Set(finishedTasks({ plan, events: events.slice(0, at) }).map(({ n }) => n));
}

function criteriaLeftOut(progress: Progress): string[] {
  const leftOut = (piecesOf(progress) ?? []).filter(({ state }) => state === 'left-out');
  return leftOut.flatMap(({ criteria }) => criteria);
}

// Those that a task may name: of the split and of the work before it, or those on the card when it is not split.
export function criteriaOfPlan(progress: Progress, onCard: readonly string[]): string[] {
  const split = splitIn(progress.events);
  return split === null ? [...onCard] : criteriaOfSplit(progress, split);
}

export function criteriaOfSplit({ plan, events }: Progress, split: CardSplit): string[] {
  const before = startedTasks({ plan, events: events.slice(0, split.at) });
  const all = [...before, ...split.pieces].flatMap(({ criteria }) => criteria);
  return [...new Set(all)].sort((one, other) => numberOf(one) - numberOf(other));
}

export function cardSplitIn(progress: Progress): ToldOfSplit | null {
  const pieces = piecesOf(progress);
  if (pieces === null) return null;
  return {
    pieces: pieces.map(({ name, criteria, ticket, state }) => ({
      name,
      criteria,
      ticket,
      isLeftOut: state === 'left-out',
    })),
    criteria: criteriaThatCount(progress, []),
    droppedTasks: [...droppedTasks(progress.events)],
  };
}

// Work from before the split ends no piece.
export function hasWholeCardWorkStarted(events: Events, { at }: CardSplit): boolean {
  return events.slice(at + 1).some(isWholeCardWork);
}

export function isWithin(criteria: readonly string[], piece: SplitPiece): boolean {
  return criteria.every((id) => piece.criteria.includes(id));
}

export function isInPiece(id: string, pieces: readonly SplitPiece[]): boolean {
  return pieces.some(({ criteria }) => criteria.includes(id));
}

const numberOf = (criterion: string): number => Number(criterion.slice(1));

function tracksIn(events: Events, { at, pieces }: CardSplit): Track[] {
  const tickets = ticketsIn(events) ?? [];
  // The split's own report plans the first.
  const atSplit = pieces.map((_, index): Track => {
    const isFirst = index === 0;
    return { plannedAt: isFirst ? at : null, isToPlan: !isFirst, out: null, isToDrop: false };
  });
  return events.reduce(
    (tracks, event, place) => (place > at ? tracksAfter(tracks, event, place, tickets) : tracks),
    atSplit,
  );
}

function tracksAfter(tracks: Track[], event: CardEvent, place: number, tickets: readonly string[]): Track[] {
  const changed = (index: number, change: (track: Track) => Partial<Track>) =>
    tracks.map((track, one) => (one === index ? { ...track, ...change(track) } : track));
  if (isPlanOfPiece(event)) return changed(nextToPlan(tracks), () => ({ plannedAt: place, isToPlan: false }));
  if (event.kind === 'piece-moved') return changed(tickets.indexOf(event.ticket), (track) => afterMove(track, event));
  if (event.kind !== 'piece-dropped') return tracks;
  return changed(tickets.indexOf(event.ticket), () => ({ isToPlan: true, isToDrop: false }));
}

function afterMove({ isToPlan, isToDrop }: Track, { to, wasBeingPlanned }: PieceMoved): Partial<Track> {
  if (to === 'back') return { out: null, isToDrop: false };
  return { out: to, isToDrop: isToPlan ? isToDrop || wasBeingPlanned : to === 'left-out' };
}

function nextToPlan(tracks: readonly Track[]): number {
  return tracks.findIndex(({ isToPlan, out }) => isToPlan && out === null);
}

function stateOf(progress: Progress, split: CardSplit, index: number, track: Track): PieceState {
  if (track.out !== null) return track.out;
  if (track.isToPlan) return 'waiting';
  const settled = settledTasks(progress);
  return tasksOf(progress, split, index, track).every(({ n }) => settled.has(n)) ? 'done' : 'being-built';
}

function settledTasks(progress: Progress): ReadonlySet<number> {
  return new Set([...finishedTasks(progress).map(({ n }) => n), ...droppedTasks(progress.events)]);
}

// A task that starts after the piece was done is the card's own, whatever its criteria are.
function tasksOf({ plan, events }: Progress, split: CardSplit, index: number, { plannedAt }: Track): PlanTask[] {
  if (plannedAt === null) return [];
  const end = endOf(events, plannedAt);
  const tasks = end === null ? (plan?.tasks ?? []) : startedTasks({ plan, events: events.slice(0, end) });
  const before = finishedBefore(split, { plan, events });
  return tasks.filter(({ n, criteria }) => !before.has(n) && isWithin(criteria, split.pieces[index]));
}

// Where the next piece was planned, or work on the whole card began. temper starts both only once every task is
// finished or dropped.
function endOf(events: Events, plannedAt: number): number | null {
  const end = events.findIndex((event, at) => at > plannedAt && (isPlanOfPiece(event) || isWholeCardWork(event)));
  return end === -1 ? null : end;
}

export function isPiecePlannedAfter(events: Events, at: number): boolean {
  return events.slice(at + 1).some(isPlanOfPiece);
}

function isPlanOfPiece(event: CardEvent): boolean {
  return event.kind === 'round' && isPlanOfItsOwn(event.handoff);
}

// Never a decision or an answer that changes the plan.
function isPlanOfItsOwn({ role, fields }: DoneHandoff): boolean {
  return role === 'tech-lead' && fields.plan !== undefined && fields[ANSWER.key] === undefined;
}

function isWholeCardWork(event: CardEvent): boolean {
  const worker = workerIn(event);
  return worker?.task === 'card' && ROLES_AFTER_PIECES.includes(worker.role);
}
