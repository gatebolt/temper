import type { HeaderKey } from '../lib/team/core/parties.ts';
import type { DocsCriterion, Note, RequestedChange, RetryNote } from '../lib/team/core/types.ts';
import { PARTIES, ROLES } from '../lib/team/core/types.ts';

export type Test = (value: unknown) => boolean;
export type JsonObject = Record<string, unknown>;

export const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const isText: Test = (value) => typeof value === 'string' && value !== '';
export const isTextList: Test = (value) => Array.isArray(value) && value.every(isText);
export const isWholeAboveZero: Test = (value) => Number.isInteger(value) && Number(value) > 0;
export const isOneOf =
  (choices: readonly unknown[]): Test =>
  (value) =>
    choices.includes(value);
export const isTaskRef: Test = (value) => value === 'card' || isWholeAboveZero(value);

const isFilledTextList: Test = (value) => Array.isArray(value) && value.length > 0 && value.every(isText);
const isTextOrNull: Test = (value) => value === null || isText(value);
const isSizeOrNull: Test = (value) => value === null || isWholeAboveZero(value);
const isQaLevel = isOneOf([1, 2, 3]);

const isFinding: Test = (value) =>
  isObject(value) &&
  hasExactly(value, ['id', 'severity', 'location', 'text']) &&
  isText(value.id) &&
  isText(value.text) &&
  ((value.severity === 'blocking' && isText(value.location)) ||
    (value.severity === 'minor' && value.location === null));

const isFindingList: Test = (value) => Array.isArray(value) && value.every(isFinding);
const isFilledFindingList: Test = (value) => Array.isArray(value) && value.length > 0 && isFindingList(value);

const hasFields = (value: unknown, fields: Record<string, Test>): boolean =>
  isObject(value) &&
  hasExactly(value, Object.keys(fields)) &&
  Object.entries(fields).every(([key, test]) => test(value[key]));

const isPlace: Test = (value) =>
  value === null || hasFields(value, { file: isText, line: (line) => line === null || isWholeAboveZero(line) });

const REQUESTED_CHANGE_FIELDS: Record<keyof RequestedChange, Test> = {
  n: isWholeAboveZero,
  author: isText,
  text: isText,
  place: isPlace,
  decided: isTextOrNull,
};
const isFilledChangeList: Test = (value) =>
  Array.isArray(value) && value.length > 0 && value.every((change) => hasFields(change, REQUESTED_CHANGE_FIELDS));

const isAbout: Test = (value) =>
  isObject(value) &&
  hasExactly(value, ['role', 'task', 'round']) &&
  (value.role === null || isOneOf(ROLES)(value.role)) &&
  isTaskRef(value.task) &&
  isWholeAboveZero(value.round);

const HEADER_FIELDS: Record<HeaderKey, Test> = { from: isOneOf(PARTIES), to: isOneOf(ROLES), about: isAbout };

type FieldsOf<Reason extends Note['reason']> = Exclude<keyof Extract<Note, { reason: Reason }>, 'reason' | HeaderKey>;

const NOTE_FIELDS: { [Reason in Note['reason']]: Record<FieldsOf<Reason>, Test> } = {
  'review-blocking': { task: isTaskRef, round: isWholeAboveZero, findings: isFilledFindingList },
  'docs-blocking': { findings: isFilledFindingList },
  'qa-failed': { level: isQaLevel, failures: isFilledTextList, findings: isFindingList },
  'check-blocking': { findings: isFilledFindingList },
  'land-failed': { detail: isText },
  'ci-failed': { checks: isFilledTextList, log: isText },
  conflict: { files: isFilledTextList },
  'qa-level': { level: isQaLevel },
  'wip-saved': { commit: isText },
  'root-cause': {},
  investigate: { problem: isText },
  'quiet-session': {
    quietMinutes: isWholeAboveZero,
    runningNow: isTextOrNull,
    log: isText,
    worktree: isText,
    lastLook: isTextOrNull,
  },
  question: { questions: isFilledTextList },
  'decision-needed': { why: isText, open: isFilledTextList, mayMakeCard: isOneOf([true, false]) },
  'changes-requested': { comments: isFilledChangeList },
  'memory-full': { task: isWholeAboveZero, tokens: isSizeOrNull, commits: isTextOrNull },
  'plan-piece': { name: isText, criteria: isFilledTextList, ticket: isTextOrNull },
};

const PIECE_FIELDS: Record<string, Test> = {
  name: isText,
  criteria: isFilledTextList,
  ticket: isTextOrNull,
  isLeftOut: isOneOf([true, false]),
};
const DOCS_CRITERION_FIELDS: Record<keyof DocsCriterion, Test> = { id: isText, file: isText, what: isText };
const isFilledDocsCriterionList: Test = (value) =>
  Array.isArray(value) && value.length > 0 && value.every((criterion) => hasFields(criterion, DOCS_CRITERION_FIELDS));
const EVERY_RETRY_NOTE: Record<string, Test> = { to: isOneOf(ROLES), about: isAbout };
const RETRY_NOTE_FIELDS: Record<RetryNote['reason'], Record<string, Test>> = {
  'handoff-refused': { why: isText },
  'session-crashed': { why: isText },
  'session-stuck': { why: isText },
  'session-not-started': { why: isText },
  decision: { from: isOneOf(ROLES), why: isText, answer: isText, newCard: isTextOrNull },
  answered: {
    from: isOneOf(PARTIES),
    questions: (value) => value === null || isFilledTextList(value),
    answer: isTextOrNull,
    notes: isTextOrNull,
  },
  'memory-full': { tokens: isSizeOrNull, commits: isTextOrNull },
  'task-split': {},
  'no-tests-planned': {},
  'docs-criteria': { criteria: isFilledDocsCriterionList },
  'card-split': {
    pieces: (value) => Array.isArray(value) && value.every((piece) => hasFields(piece, PIECE_FIELDS)),
    criteria: isFilledTextList,
    droppedTasks: (value) => Array.isArray(value) && value.every(isWholeAboveZero),
  },
  'root-cause-found': {
    cause: isText,
    reproduce: isText,
    evidence: isFilledTextList,
    structure: isOneOf(['yes', 'no']),
  },
  'left-docs-only': { open: isTextList },
};

export function hasExactly(value: JsonObject, keys: readonly string[]): boolean {
  const present = Object.keys(value);
  return present.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function hasFieldsOfItsReason(
  value: unknown,
  always: Record<string, Test>,
  fieldsOf: Record<string, Record<string, Test>>,
): boolean {
  if (!isObject(value) || typeof value.reason !== 'string' || !Object.hasOwn(fieldsOf, value.reason)) return false;
  const fields = { ...always, ...fieldsOf[value.reason] };
  return hasFields(value, { reason: isText, ...fields });
}

export const isNote: Test = (value) => hasFieldsOfItsReason(value, HEADER_FIELDS, NOTE_FIELDS);

const isRetryNote: Test = (value) => hasFieldsOfItsReason(value, EVERY_RETRY_NOTE, RETRY_NOTE_FIELDS);

export const isRetryNoteList: Test = (value) => Array.isArray(value) && value.every(isRetryNote);
