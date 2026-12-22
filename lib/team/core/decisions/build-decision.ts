import type { Action, Counters, Decision } from './types.ts';

export function decision(before: readonly Action[], last: Action, counters: Counters): Decision {
  const [first, ...rest] = [...before, last];
  return { actions: [first, ...rest], counters };
}

export function wait(counters: Counters, reason: string): Decision {
  return decision([], { kind: 'wait', reason }, counters);
}

export function precededBy(before: readonly Action[], { actions, counters }: Decision): Decision {
  const [first, ...rest] = [...before, ...actions];
  return { actions: [first, ...rest], counters };
}
