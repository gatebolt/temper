// Whether a failed check or QA run escalates, and which QA level is due. Pure: no I/O.
// Level 1 runs before landing; levels 2 (epic) and 3 (initiative) run on landed work.

// A first failure gets one remedy (a fix round before landing, a Bug card after); a repeat escalates.
export const isRepeat = (priorFailures: number) => priorFailures > 0;

export function qaDue(event: { epicDone: boolean; initiativeDone: boolean }): 2 | 3 | null {
  if (event.initiativeDone) return 3;
  return event.epicDone ? 2 : null;
}
