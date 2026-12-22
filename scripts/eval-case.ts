import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { NOTE_PREFIXES } from '../lib/team/core/note.ts';
import { ROLES, type CardType, type HandoffFacts, type Invocation } from '../lib/team/core/types.ts';

export const CASE_MODELS = ['haiku', 'sonnet', 'opus'] as const;
export type CaseModel = (typeof CASE_MODELS)[number];
export type EvalCase = { invocation: Invocation; facts: HandoffFacts; model: CaseModel };

type Check = { test: (value: unknown) => boolean; is: string };
type JsonObject = Record<string, unknown>;

const CARD_TYPES: readonly CardType[] = ['story', 'improvement', 'bug', 'chore', 'spike'];
const MODEL_CHOICES = 'haiku, sonnet or opus';
const SHARED_KEYS = ['cardType', 'note', 'reviewRange', 'gates'] as const;
const REVIEW_RANGE = /^\S+\.\.\S+$/;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): boolean => typeof value === 'string' && value !== '';
const isTextList = (value: unknown): boolean => Array.isArray(value) && value.every(isText);
const isWholeAboveZero = (value: unknown): boolean => Number.isInteger(value) && Number(value) > 0;
const isOneOf =
  (choices: readonly unknown[]) =>
  (value: unknown): boolean =>
    choices.includes(value);
const orNull =
  (test: (value: unknown) => boolean) =>
  (value: unknown): boolean =>
    value === null || test(value);
const isNote = (value: unknown): boolean => isObject(value) && Object.hasOwn(NOTE_PREFIXES, String(value.reason));
const isReviewRange = (value: unknown): boolean => typeof value === 'string' && REVIEW_RANGE.test(value);

const TEXT: Check = { test: isText, is: 'a non-empty string' };
const TEXT_LIST: Check = { test: isTextList, is: 'a list of non-empty strings' };
const CARD_TYPE: Check = { test: isOneOf(CARD_TYPES), is: `one of ${CARD_TYPES.join(', ')}` };
const NOTE: Check = { test: orNull(isNote), is: 'null or a note with a known reason' };
const REVIEW: Check = { test: orNull(isReviewRange), is: 'null or a range <from>..<to>' };

const INVOCATION_CHECKS: Record<keyof Invocation, Check> = {
  role: { test: isOneOf(ROLES), is: `one of ${ROLES.join(', ')}` },
  ticket: TEXT,
  slug: TEXT,
  task: { test: (value) => value === 'card' || isWholeAboveZero(value), is: '"card" or a whole number above 0' },
  round: { test: isWholeAboveZero, is: 'a whole number above 0' },
  sessionId: { test: (value) => isText(value) && !String(value).includes('.'), is: 'a string with no dot' },
  base: TEXT,
  cardType: CARD_TYPE,
  note: NOTE,
  notePath: { test: orNull(isText), is: 'null or a path' },
  reviewRange: REVIEW,
  gates: TEXT_LIST,
};

const FACTS_CHECKS: Record<keyof HandoffFacts, Check> = {
  cardType: CARD_TYPE,
  criteria: TEXT_LIST,
  note: NOTE,
  designFiles: { test: orNull(isTextList), is: 'null or a list of paths' },
  changedFiles: { test: Array.isArray, is: 'a list of paths' },
  reviewRange: REVIEW,
  gates: TEXT_LIST,
};

function isEvalCase(value: unknown): value is EvalCase {
  return caseProblem(value) === null;
}

export function readEvalCase(file: string): EvalCase {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!isEvalCase(parsed)) throw new Error(`${file}: ${caseProblem(parsed)}`);
  return parsed;
}

function caseProblem(value: unknown): string | null {
  if (!isObject(value)) return 'expected an object with invocation, facts and model';
  const topKeys = keysProblem('the case', value, ['invocation', 'facts', 'model']);
  if (topKeys !== null) return topKeys;
  const { invocation, facts, model } = value;
  if (!isOneOf(CASE_MODELS)(model)) return `model is not ${MODEL_CHOICES}`;
  if (!isObject(invocation) || !isObject(facts)) return 'invocation and facts must be objects';
  return (
    fieldsProblem('invocation', invocation, INVOCATION_CHECKS) ??
    fieldsProblem('facts', facts, FACTS_CHECKS) ??
    disagreementProblem(invocation, facts)
  );
}

function keysProblem(where: string, value: JsonObject, keys: readonly string[]): string | null {
  const unknown = Object.keys(value).find((key) => !keys.includes(key));
  if (unknown !== undefined) return `${where} has an unknown key ${unknown}`;
  const missing = keys.find((key) => !Object.hasOwn(value, key));
  return missing === undefined ? null : `${where} has no ${missing}`;
}

function fieldsProblem(where: string, value: JsonObject, checks: Record<string, Check>): string | null {
  const keys = keysProblem(where, value, Object.keys(checks));
  if (keys !== null) return keys;
  const wrong = Object.entries(checks).find(([key, { test }]) => !test(value[key]));
  return wrong === undefined ? null : `${where}.${wrong[0]} is not ${wrong[1].is}`;
}

function disagreementProblem(invocation: JsonObject, facts: JsonObject): string | null {
  const differing = SHARED_KEYS.find((key) => !isDeepStrictEqual(invocation[key], facts[key]));
  if (differing !== undefined) return `facts.${differing} differs from the invocation`;
  const hasNote = invocation.note !== null;
  return hasNote === (invocation.notePath !== null) ? null : 'invocation.notePath is set exactly when there is a note';
}
