import type { CycleOptions } from '../watch/types.ts';
import { stepsSoFar } from './core/decisions/cut-off.ts';
import type { Progress } from './core/decisions/history.ts';

// Once each: a card that Kaneo or GitHub fails on is walked again at every poll.
export function logWalk(o: CycleOptions, ticket: string, checked: readonly string[], goesOnAt: string): void {
  for (const line of checked) o.noteOnce(`${ticket} watch: checked — ${line}`);
  o.noteOnce(`${ticket} watch: goes on — ${goesOnAt}`);
}

export function whereItGoesOn(progress: Progress): string {
  const last = progress.events.at(-1);
  const looks = 'the Architect looks first';
  if (last?.kind === 'place-unclear') return `${looks}: ${last.what}`;
  return stepsSoFar(progress).notDone ?? looks;
}
