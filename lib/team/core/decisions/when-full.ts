import { SPLIT_INTO } from '../roles/tech-lead.ts';
import type { TaskRef } from '../types.ts';
import { isStarted, type CardEvent, type MemoryFull, type Worker } from './history.ts';
import { splitIn } from './pieces.ts';

export type WhenFull = 'split' | 'fresh' | 'carry-on' | 'ask-user';
export type Filled = {
  worker: Worker;
  hasNewCommit: boolean; // of the role, since its last full memory or the start of its round
  hasNewFiles: boolean; // changed since the last time its memory was full
  timesInSession: number; // the first time is 1
};

export function whenFull(events: readonly CardEvent[], filled: Filled): WhenFull {
  const { worker, hasNewCommit, hasNewFiles, timesInSession } = filled;
  const isOnTask = worker.role === 'engineer' && worker.task !== 'card';
  if (isOnTask && (hasNewCommit || !isFromSplit(events, worker.task))) return 'split';
  if (isOnTask && !hasUserSpokenLast(events)) return 'ask-user';
  if (!isOnTask && lastFull(events, worker) === null) return 'fresh';
  return timesInSession === 1 || hasNewCommit || hasNewFiles ? 'carry-on' : 'ask-user';
}

// The user answered, or moved the card to Ready, after the last role ended.
function hasUserSpokenLast(events: readonly CardEvent[]): boolean {
  const spokenAt = events.findLastIndex(({ kind }) => kind === 'user-answered' || kind === 'retried');
  return spokenAt > events.findLastIndex(endsWordOfUser);
}

// A Tech lead who leaves the task whole only passes the user's word on.
function endsWordOfUser(event: CardEvent): boolean {
  return event.kind === 'memory-full' || ('handoff' in event && tasksMadeBy(event) !== 1);
}

export function lastFull(events: readonly CardEvent[], { role, task, round }: Worker): MemoryFull | null {
  const ofRound = events.flatMap((event) => {
    if (event.kind !== 'memory-full') return [];
    const { worker } = event;
    return worker.role === role && worker.task === task && worker.round === round ? [event] : [];
  });
  return ofRound.at(-1) ?? null;
}

// By the numbers they got when their task was split, moved up by later splits. A plan that renumbers tasks that have not
// started is not followed.
export function tasksFromSplits(events: readonly CardEvent[]): ReadonlySet<number> {
  let fromSplits: readonly number[] = [];
  let toSplit: TaskRef | null = null;
  const splitAt = splitIn(events)?.at;
  for (const [at, event] of events.entries()) {
    if (at === splitAt) fromSplits = fromSplits.filter((task) => isStarted(events.slice(0, at), task));
    if (event.kind === 'memory-full' && event.next === 'split') toSplit = event.worker.task;
    const into = tasksMadeBy(event);
    if (into === null || typeof toSplit !== 'number') continue;
    fromSplits = afterSplit(fromSplits, toSplit, into);
    toSplit = null;
  }
  return new Set(fromSplits);
}

export function isFromSplit(events: readonly CardEvent[], task: TaskRef): boolean {
  return task !== 'card' && tasksFromSplits(events).has(task);
}

function tasksMadeBy(event: CardEvent): number | null {
  if (event.kind !== 'answered' || event.handoff.role !== 'tech-lead') return null;
  const into = event.handoff.fields[SPLIT_INTO.key];
  return into === undefined ? null : Number(into);
}

function afterSplit(fromSplits: readonly number[], split: number, into: number): number[] {
  const others = fromSplits.filter((task) => task !== split).map((task) => (task > split ? task + into - 1 : task));
  return [...others, ...Array.from({ length: into }, (_, index) => split + index)];
}
