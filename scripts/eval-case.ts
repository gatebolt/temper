import { readFileSync } from 'node:fs';
import { ROLES, type CardType, type HandoffFacts, type Invocation } from '../lib/team/core/types.ts';
import {
  isNote,
  isObject,
  isOneOf,
  isRetryNoteList,
  isTaskRef,
  isText,
  isTextList,
  isWholeAboveZero,
  type JsonObject,
  type Test,
} from './eval-shapes.ts';

export type CaseFacts = Pick<HandoffFacts, 'criteria' | 'designFiles'>;
export type CaseFiles = Pick<HandoffFacts, 'changedFiles' | 'committedFiles'>;
export type EvalCase = { invocation: Invocation; facts: CaseFacts };

type Check = { test: Test; is: string };

const CARD_TYPES: readonly CardType[] = ['story', 'improvement', 'bug', 'chore', 'spike', 'project', 'e2e', 'comment'];
const REVIEW_RANGE = /^\S+\.\.\S+$/;

const orNull =
  (test: Test): Test =>
  (value) =>
    value === null || test(value);

const TEXT: Check = { test: isText, is: 'a non-empty string' };
const TEXT_LIST: Check = { test: isTextList, is: 'a list of non-empty strings' };

const INVOCATION_CHECKS: Record<keyof Invocation, Check> = {
  role: { test: isOneOf(ROLES), is: `one of ${ROLES.join(', ')}` },
  ticket: TEXT,
  slug: TEXT,
  task: { test: isTaskRef, is: '"card" or a whole number above 0' },
  round: { test: isWholeAboveZero, is: 'a whole number above 0' },
  sessionId: { test: (value) => isText(value) && !String(value).includes('.'), is: 'a string with no dot' },
  base: TEXT,
  cardType: { test: isOneOf(CARD_TYPES), is: `one of ${CARD_TYPES.join(', ')}` },
  docsOnly: { test: isOneOf([true, false]), is: 'true or false' },
  projectDesign: { test: orNull(isText), is: 'null or a path' },
  note: { test: orNull(isNote), is: "null or a note with its header and its reason's fields" },
  retryNotes: {
    test: isRetryNoteList,
    is: "a list of failed tries, decisions and answers, each with its reason's fields",
  },
  notePath: { test: orNull(isText), is: 'null or a path' },
  reviewRange: {
    test: orNull((value) => typeof value === 'string' && REVIEW_RANGE.test(value)),
    is: 'null or a range <from>..<to>',
  },
  engineerHandoff: { test: orNull(isText), is: 'null or a path' },
  gates: TEXT_LIST,
};

// Only a ticket of a project has a project design, so the other cases leave it out.
const INVOCATION_DEFAULTS: Pick<Invocation, 'projectDesign'> = { projectDesign: null };

const FACTS_CHECKS: Record<keyof CaseFacts, Check> = {
  criteria: TEXT_LIST,
  designFiles: { test: orNull(isTextList), is: 'null or a list of paths' },
};

export function readEvalCase(file: string): EvalCase {
  const parsed = withDefaults(JSON.parse(readFileSync(file, 'utf8')));
  const problem = caseProblem(parsed);
  if (problem !== null) throw new Error(`${file}: ${problem}`);
  return parsed as EvalCase;
}

export function handoffFacts({ invocation, facts }: EvalCase, files: CaseFiles): HandoffFacts {
  const { slug, cardType, docsOnly, projectDesign, round, note, retryNotes, reviewRange, gates } = invocation;
  return {
    ...facts,
    slug,
    cardType,
    docsOnly,
    projectDesign,
    mustChangeDocs: docsOnly && round === 1,
    isAfterCodeFinding: false,
    note,
    retryNotes,
    reviewRange,
    gates,
    ...files,
    changedByCardAndBase: [],
  };
}

function withDefaults(value: unknown): unknown {
  if (!isObject(value) || !isObject(value.invocation)) return value;
  return { ...value, invocation: { ...INVOCATION_DEFAULTS, ...value.invocation } };
}

function caseProblem(value: unknown): string | null {
  if (!isObject(value)) return 'expected an object with invocation and facts';
  const topKeys = keysProblem('the case', value, ['invocation', 'facts']);
  if (topKeys !== null) return topKeys;
  const { invocation, facts } = value;
  if (!isObject(invocation) || !isObject(facts)) return 'invocation and facts must be objects';
  return (
    fieldsProblem('invocation', invocation, INVOCATION_CHECKS) ??
    fieldsProblem('facts', facts, FACTS_CHECKS) ??
    notePathProblem(invocation) ??
    reviewInputProblem(invocation)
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

function notePathProblem({ note, retryNotes, notePath }: JsonObject): string | null {
  const hasNoteFile = note !== null || (retryNotes as unknown[]).length > 0;
  return hasNoteFile === (notePath !== null)
    ? null
    : 'invocation.notePath is set exactly when there is a note or a retry note';
}

function reviewInputProblem({ role, reviewRange, engineerHandoff }: JsonObject): string | null {
  const isReviewer = role === 'reviewer';
  return (reviewRange !== null) === isReviewer && (engineerHandoff !== null) === isReviewer
    ? null
    : 'invocation.reviewRange and invocation.engineerHandoff are set exactly for a Reviewer';
}
