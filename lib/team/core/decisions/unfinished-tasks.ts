import type { TaskRef } from '../types.ts';
import { pausedRound, workerIn, type CardEvent, type CommitRange } from './history.ts';
import { talkIn } from './questions.ts';

type Events = readonly CardEvent[];

// The commit from before the first work on these tasks. Null when none of them was begun.
export function startOfTasks(events: Events, tasks: readonly TaskRef[]): string | null {
  if (tasks.length === 0) return null;
  const first = events.find((event) => {
    const worker = workerIn(event);
    return worker?.role === 'engineer' && tasks.includes(worker.task);
  });
  // A first session that was stopped is only in the round that goes on, which then is the Engineer's.
  return first === undefined ? (talkIn(events).soFar?.startCommit ?? null) : startOf(first);
}

// What was committed since then and is no work on these tasks: that of others, and accepted work on anything else.
export function commitsToKeep(events: Events, tasks: readonly TaskRef[], since: string): CommitRange[] {
  const startedAt = events.findIndex((event) => startOf(event) === since);
  return events.slice(startedAt).flatMap((event) => {
    if (event.kind === 'others-committed') return [{ from: event.from, to: event.to }];
    const isOnAnother = event.kind === 'round' && !tasks.includes(event.handoff.task);
    return isOnAnother ? [{ from: event.startCommit, to: event.endCommit }] : [];
  });
}

function startOf(event: CardEvent): string | null {
  return 'startCommit' in event ? event.startCommit : (pausedRound(event)?.startCommit ?? null);
}
