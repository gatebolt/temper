import { stepInWords } from '../parties.ts';
import type { NeedsYou } from '../ticket/needs-you.ts';
import { turnInWords } from '../ticket/story-changes.ts';
import type { Progress } from './history.ts';
import { nextStepIfKnown } from './next-step.ts';
import { stopped, withDetails } from './stops.ts';

export type CutOff = {
  atWork: string | null; // null: temper was between two steps
  done: readonly string[];
  notDone: string | null; // null: temper cannot tell where the card was
  branch: string;
  why: string | null; // the error that stopped temper
};

export function cutOff({ atWork, done, notDone, branch, why }: CutOff): NeedsYou {
  const when = `temper stopped ${atWork === null ? 'between two steps' : `while ${atWork} was at work`}`;
  // A branch run/… is never pushed, so the user cannot find it.
  const isFound = atWork !== null && !branch.startsWith('run/');
  const whereItIs = isFound ? ` What temper could save of it is on the branch ${branch}.` : '';
  const happened = [
    whyStopped(when, why),
    `Done and safe: ${done.join(', ') || 'nothing yet'}.`,
    `Not finished: ${notDone ?? 'temper cannot tell, so the Architect looks first'}.${whereItIs}`,
  ].join('\n');
  return stopped(happened, branch, why === null ? [] : undefined);
}

export function whyStopped(when: string, why: string | null): string {
  return why === null ? `${when}.` : withDetails(when, [why]);
}

export function stepsSoFar({ plan, events }: Progress): Pick<CutOff, 'done' | 'notDone'> {
  const done = events.flatMap((event) =>
    event.kind === 'round' || event.kind === 'answered' ? [stepInWords(event.handoff)] : [],
  );
  if (events.at(-1)?.kind === 'place-unclear') return { done, notDone: null };
  return { done, notDone: nextInWords({ plan, events }) };
}

function nextInWords(progress: Progress): string {
  const next = nextStepIfKnown(progress);
  if (next === null) return 'temper cannot work out what comes next';
  return next.kind === 'run' ? stepInWords(next) : turnInWords(next);
}
