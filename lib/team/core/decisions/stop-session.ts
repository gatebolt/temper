import type { Action, Counters } from './types.ts';

export function stopRunning(counters: Counters, because: string): { actions: readonly Action[]; counters: Counters } {
  const { running, stopping } = counters;
  if (running === null) return { actions: [], counters };
  const actions: Action[] = stopping === null ? [{ kind: 'stop', sessionId: running.sessionId }] : [];
  return { actions, counters: { ...counters, stopping: { because, then: 'wait' } } };
}
