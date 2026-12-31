import { itemsOf } from '../handoff-lines.ts';
import type { LookAtFix } from '../project/bug-card.ts';
import type { Note, RootCause } from '../types.ts';
import { isLookAtFix, roundsOf, type CardEvent } from './history.ts';
import { cardStep, designStep, type RoleStep } from './role-step.ts';

const WHY_LOOK = 'the first fix did not help, so someone senior finds out why';

// The other jobs of an Investigator say nothing about the structure.
export function rootCauseIn(events: readonly CardEvent[]): RootCause | null {
  const found = roundsOf(events, 'investigator', 'card').findLast(
    ({ round }) => round.handoff.fields.structure !== undefined,
  );
  if (found === undefined) return null;
  const { cause, reproduce, evidence, structure } = found.round.handoff.fields;
  return {
    cause: String(cause),
    reproduce: String(reproduce),
    evidence: itemsOf(evidence),
    structure: structure === 'yes' ? 'yes' : 'no',
  };
}

// Null: the Tech lead and everyone after.
export function bugStep(events: readonly CardEvent[]): RoleStep | null {
  if (awaitsLookAtFix(events)) return { ...cardStep(events, 'tech-lead', fixDidNotHelpNote), reason: WHY_LOOK };
  const rootCause = rootCauseIn(events);
  if (rootCause === null) return cardStep(events, 'investigator', rootCauseNote);
  return rootCause.structure === 'yes' ? designStep(events) : null;
}

function awaitsLookAtFix(events: readonly CardEvent[]): boolean {
  return (
    events.some(({ kind }) => kind === 'fix-did-not-help') &&
    !events.some((event) => event.kind === 'round' && isLookAtFix(event.handoff))
  );
}

// Null once a later round has ended, as the look was on the card before that one began.
export function lookToWrite(events: readonly CardEvent[]): LookAtFix | null {
  const newest = events.findLast((event) => event.kind === 'round');
  if (newest === undefined || !isLookAtFix(newest.handoff)) return null;
  const { why, differently } = newest.handoff.fields;
  return { why: String(why), differently: String(differently) };
}

function fixDidNotHelpNote(round: number): Note {
  return { from: 'watcher', to: 'tech-lead', about: { role: null, task: 'card', round }, reason: 'fix-did-not-help' };
}

function rootCauseNote(round: number): Note {
  return { from: 'watcher', to: 'investigator', about: { role: null, task: 'card', round }, reason: 'root-cause' };
}
