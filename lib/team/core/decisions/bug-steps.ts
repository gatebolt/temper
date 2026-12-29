import { itemsOf } from '../handoff-lines.ts';
import type { Note, RootCause } from '../types.ts';
import { roundsOf, type CardEvent } from './history.ts';
import { cardStep, designStep, type RoleStep } from './role-step.ts';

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
  const rootCause = rootCauseIn(events);
  if (rootCause === null) return cardStep(events, 'investigator', rootCauseNote);
  return rootCause.structure === 'yes' ? designStep(events) : null;
}

function rootCauseNote(round: number): Note {
  return { from: 'watcher', to: 'investigator', about: { role: null, task: 'card', round }, reason: 'root-cause' };
}
