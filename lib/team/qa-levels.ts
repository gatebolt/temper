// What a failed check or QA run leads to, and which QA level is due. Pure: no I/O.
// Level 1 runs before landing; levels 2 (epic) and 3 (initiative) run on landed work.

export type QaOutcome = { kind: 'fix-round' } | { kind: 'bug-card' } | { kind: 'escalate' };

// A first failure gets one remedy: a fix round before landing, a Bug card after. A second escalates.
export function qaFailure(level: 1 | 2 | 3, landed: boolean, priorFailures: number): QaOutcome {
  if (priorFailures > 0) return { kind: 'escalate' };
  // L2/L3 only run on landed work; an unlanded L2/L3 failure falls back to a fix round.
  return level > 1 && landed ? { kind: 'bug-card' } : { kind: 'fix-round' };
}

export function checkFailure(priorFailures: number): 'fix-round' | 'escalate' {
  return priorFailures === 0 ? 'fix-round' : 'escalate';
}

export function qaDue(event: { epicDone: boolean; initiativeDone: boolean }): 2 | 3 | null {
  if (event.initiativeDone) return 3;
  return event.epicDone ? 2 : null;
}
