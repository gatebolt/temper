import type {
  Answered,
  Decision,
  DocsCriterion,
  MemoryFullNote,
  Model,
  Note,
  Role,
  RootCause,
  TaskRef,
} from '../types.ts';
import { AS_STORY } from './built-as.ts';
import {
  hasDoneCardStep,
  nextRoundNumber,
  type AcceptedRound,
  type BuiltAs,
  type CardEvent,
  type RoundSoFar,
} from './history.ts';
import { roleModel, type CardRole } from './models.ts';
import type { ToldOfSplit } from './pieces.ts';

export type RoleStep = {
  kind: 'run';
  role: Role;
  task: TaskRef;
  round: number;
  model: Model;
  reason: string;
  note: Note | null;
  decision: Decision | null;
  reviewed: AcceptedRound | null;
  answers: readonly (Answered | MemoryFullNote)[]; // oldest first
  isFromSplit: boolean; // of a task that was split as a memory was full
  isWithoutTests: boolean; // of a task that the plan gives no tests
  docsCriteria: readonly DocsCriterion[]; // that the Tech writer owns; none for every other role
  cardSplit: ToldOfSplit | null; // null: the card is not split
  builtAs: BuiltAs;
  rootCause: RootCause | null; // null: not a bug, or not found yet
  // What docs-only time left to the team when the user took the label off. Null: they never did.
  leftOpen: readonly string[] | null;
  soFar: RoundSoFar | null; // null: the round starts with this step
};
export type NoteForRound = (round: number) => Note | null;

const MODEL_REASONS: Record<CardRole, string> = {
  researcher: 'it looks up facts, and the role that asked decides',
  architect: 'every later step builds on the design',
  'tech-lead': 'every task is built from the plan',
  'tech-writer': 'the code is finished, and the docs only describe it',
  qa: 'the criteria on the card say what to try',
  check: 'every task has already been reviewed',
  investigator: 'a fix needs a proven cause',
};

export const NO_NOTE: NoteForRound = () => null;
export const FIRST_SESSION = {
  decision: null,
  reviewed: null,
  answers: [],
  isFromSplit: false,
  isWithoutTests: false,
  docsCriteria: [],
  cardSplit: null,
  builtAs: AS_STORY,
  rootCause: null,
  leftOpen: null,
  soFar: null,
};

export function cardStep(events: readonly CardEvent[], role: CardRole, noteFor: NoteForRound): RoleStep {
  const round = nextRoundNumber(events, role, 'card');
  const choice = { model: roleModel(role), reason: MODEL_REASONS[role] };
  return { kind: 'run', role, task: 'card', round, ...choice, note: noteFor(round), ...FIRST_SESSION };
}

export function designStep(events: readonly CardEvent[]): RoleStep | null {
  return hasDoneCardStep(events, 'architect') ? null : cardStep(events, 'architect', NO_NOTE);
}
