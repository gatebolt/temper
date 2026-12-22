import type { Action, Counters } from './types.ts';

type Reason = NonNullable<Counters['stopping']>;
type Stopped = { actions: readonly Action[]; counters: Counters };

export function stopRunning(counters: Counters, reason: Reason): Stopped {
  const { running, stopping } = counters;
  if (running === null) return { actions: [], counters };
  const actions: Action[] = stopping === null ? [{ kind: 'stop', sessionId: running.sessionId }] : [];
  const look = stopLook({ ...counters, stopping: reason });
  return { actions: [...actions, ...look.actions], counters: look.counters };
}

export function stopLook(counters: Counters): Stopped {
  const { looking } = counters;
  if (looking === null) return { actions: [], counters };
  return { actions: [{ kind: 'stop', sessionId: looking.sessionId }], counters: { ...counters, looking: null } };
}
