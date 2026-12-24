import type { HeaderKey } from '../lib/team/core/parties.ts';
import type { Note } from '../lib/team/core/types.ts';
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

const isAbout: Test = (value) =>
  isObject(value) &&
  hasExactly(value, ['role', 'task', 'round']) &&
  (value.role === null || isOneOf(ROLES)(value.role)) &&
  isTaskRef(value.task) &&
  isWholeAboveZero(value.round);

const isRetryNote: Test = (value) =>
  isObject(value) &&
  hasExactly(value, ['reason', 'to', 'about', 'why']) &&
  value.reason === 'handoff-refused' &&
  isOneOf(ROLES)(value.to) &&
  isAbout(value.about) &&
  isText(value.why);

export const isRetryNoteList: Test = (value) => Array.isArray(value) && value.every(isRetryNote);

const HEADER_FIELDS: Record<HeaderKey, Test> = { from: isOneOf(PARTIES), to: isOneOf(ROLES), about: isAbout };

const NOTE_FIELDS: Record<Note['reason'], Record<string, Test>> = {
  'review-blocking': { task: isTaskRef, round: isWholeAboveZero, findings: isFilledFindingList },
  'docs-blocking': { findings: isFilledFindingList },
  'qa-failed': { level: isQaLevel, failures: isFilledTextList, findings: isFindingList },
  'check-blocking': { findings: isFilledFindingList },
  'land-failed': { detail: isText },
  'ci-failed': { log: isText },
  conflict: { files: isFilledTextList },
  answer: { questions: isFilledTextList, answer: isText },
  'qa-level': { level: isQaLevel },
  'wip-saved': { commit: isText },
  'root-cause': {},
  investigate: { problem: isText },
  'quiet-session': { quietMinutes: isWholeAboveZero, runningNow: isTextOrNull, log: isText, lastLook: isTextOrNull },
  question: { questions: isFilledTextList },
};

export function hasExactly(value: JsonObject, keys: readonly string[]): boolean {
  const present = Object.keys(value);
  return present.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function isReason(reason: unknown): reason is Note['reason'] {
  return typeof reason === 'string' && Object.hasOwn(NOTE_FIELDS, reason);
}

export const isNote: Test = (value) => {
  if (!isObject(value) || !isReason(value.reason)) return false;
  const fields = { ...HEADER_FIELDS, ...NOTE_FIELDS[value.reason] };
  return (
    hasExactly(value, ['reason', ...Object.keys(fields)]) &&
    Object.entries(fields).every(([key, test]) => test(value[key]))
  );
};
