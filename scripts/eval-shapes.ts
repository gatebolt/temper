import { ATTEMPTS, PARTIES, ROLES, type Note, type Restart } from '../lib/team/core/types.ts';

export type Test = (value: unknown) => boolean;
export type JsonObject = Record<string, unknown>;
type FieldTests = Record<string, Test>;

export const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const isText: Test = (value) => typeof value === 'string' && value !== '';
export const isTextList: Test = (value) => Array.isArray(value) && value.every(isText);
export const isWholeAboveZero: Test = (value) => Number.isInteger(value) && Number(value) > 0;
export const isTaskRef: Test = (value) => value === 'card' || isWholeAboveZero(value);
export const orNull =
  (test: Test): Test =>
  (value) =>
    value === null || test(value);
export const isOneOf =
  (choices: readonly unknown[]): Test =>
  (value) =>
    choices.includes(value);

export const isEmptyList: Test = (value) => Array.isArray(value) && value.length === 0;
const isFilledTextList: Test = (value) => isTextList(value) && !isEmptyList(value);
const isQaLevel = isOneOf([1, 2, 3]);

const isFinding: Test = (value) =>
  isObject(value) &&
  hasExactly(value, ['id', 'severity', 'location', 'text']) &&
  isText(value.id) &&
  isText(value.text) &&
  ((value.severity === 'blocking' && isText(value.location)) ||
    (value.severity === 'minor' && value.location === null));

const isFindingList: Test = (value) => Array.isArray(value) && value.every(isFinding);
const isFilledFindingList: Test = (value) => isFindingList(value) && !isEmptyList(value);

const isAbout: Test = (value) =>
  isObject(value) && hasFields(value, { role: orNull(isOneOf(ROLES)), task: isTaskRef, round: isWholeAboveZero });

const HEADER_FIELDS: FieldTests = { from: isOneOf(PARTIES), to: isOneOf(ROLES), about: isAbout };

const FAULT_FIELDS: FieldTests = { cause: isText, evidence: isTextList };

const NOTE_FIELDS: Record<Note['reason'], FieldTests> = {
  'root-cause': {},
  investigate: { problem: isText },
  'quiet-session': {
    quietMinutes: isWholeAboveZero,
    runningNow: orNull(isText),
    log: isText,
    lastLook: orNull(isText),
  },
  'fault-found': FAULT_FIELDS,
  question: { questions: isFilledTextList },
  'decision-needed': { why: isText, findings: isFindingList },
  'review-blocking': { task: isTaskRef, round: isWholeAboveZero, findings: isFilledFindingList },
  'docs-blocking': { findings: isFilledFindingList },
  'check-blocking': { findings: isFilledFindingList },
  'qa-failed': { level: isQaLevel, failures: isFilledTextList },
  'qa-level': { level: isQaLevel },
  'changes-requested': { changes: isFilledTextList },
  'land-failed': { detail: isText },
  'ci-failed': { log: isText },
  conflict: { files: isFilledTextList },
};

const SAVED_WORK: FieldTests = { savedCommit: orNull(isText) };
const RETRY_FIELDS: FieldTests = { attempt: isOneOf(ATTEMPTS), why: isText, ...SAVED_WORK };

const RESTART_FIELDS: Record<Restart['reason'], FieldTests> = {
  answer: { questions: isFilledTextList, answer: isText },
  'fault-found': { ...FAULT_FIELDS, ...SAVED_WORK },
  retry: RETRY_FIELDS,
  'handoff-refused': RETRY_FIELDS,
};

function hasFields(value: JsonObject, fields: FieldTests): boolean {
  return hasExactly(value, Object.keys(fields)) && Object.entries(fields).every(([key, test]) => test(value[key]));
}

function hasExactly(value: JsonObject, keys: readonly string[]): boolean {
  const present = Object.keys(value);
  return present.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

const hasHeaderAndReasonFields =
  (fieldsByReason: Record<string, FieldTests>): Test =>
  (value) => {
    if (!isObject(value)) return false;
    const { reason, ...fields } = value;
    if (typeof reason !== 'string' || !Object.hasOwn(fieldsByReason, reason)) return false;
    return hasFields(fields, { ...HEADER_FIELDS, ...fieldsByReason[reason] });
  };

export const isNote = hasHeaderAndReasonFields(NOTE_FIELDS);
const isRestart = hasHeaderAndReasonFields(RESTART_FIELDS);
export const isRestartList: Test = (value) => Array.isArray(value) && value.every(isRestart);
