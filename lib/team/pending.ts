// What waits for the Flow lead between ticks, kept in the state folder so a restart loses none of it: the events
// landings led to (QA on a finished Epic or Initiative, a conflict with main, a failed land, a red project PR), the
// starts left waiting for a free slot, and the sessions running, which the next watcher finds gone.
import path from 'node:path';
import { type Options, readJson, writeJson } from '../watch/options.ts';
import type { Action, Event, Role, TaskRef, Tier } from './types.ts';

export type PendingLanding = { projectId: string; cardId: string; event: Event };
export type PendingStart = {
  projectId: string;
  cardId: string;
  action: Extract<Action, { kind: 'start' | 'investigate' }>;
};
export type PendingRunning = {
  projectId: string;
  cardId: string;
  sessionId: string;
  role: Role;
  task: TaskRef;
  round: number;
  tier: Tier;
  model: string;
  // The watcher stopped it at shutdown, rather than losing it to a crash.
  stopped?: true;
};
export type Pending = { landings: PendingLanding[]; queued: PendingStart[]; running: PendingRunning[] };

const file = (o: Options) => path.join(o.paths.state, 'flow.json');

export function loadPending(o: Options): Pending {
  const saved = readJson<Partial<Pending> | null>(o, file(o), null);
  return { landings: saved?.landings ?? [], queued: saved?.queued ?? [], running: saved?.running ?? [] };
}

export const savePending = (o: Options, pending: Pending) => writeJson(file(o), pending);

// One more landing for the next tick, written at once: the land that led to it is already done.
export function addLanding(o: Options, landing: PendingLanding) {
  const pending = loadPending(o);
  savePending(o, { ...pending, landings: [...pending.landings, landing] });
}

// The landings, taken: they are the Flow lead's from now on.
export function takeLandings(o: Options): PendingLanding[] {
  const pending = loadPending(o);
  if (pending.landings.length) savePending(o, { ...pending, landings: [] });
  return pending.landings;
}
