import { itemsOf } from '../handoff-lines.ts';
import { DASH } from '../proof.ts';
import type { DoneHandoff, Fields, HandoffFacts, KeyRule, RoleSpec } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';

const KEYS: readonly KeyRule[] = [
  { key: 'level', shape: 'value', required: true, choices: ['1', '2', '3'] },
  { key: 'result', shape: 'value', required: true, choices: ['pass', 'fail'] },
  { key: 'criteria', shape: 'list', required: true },
  { key: 'docs', shape: 'value', required: true },
  { key: 'screenshots', shape: 'value-or-list', required: true },
];

const CRITERION = new RegExp(`^(\\S+) +(pass|fail) +${DASH} +.+$`);
const DOCS = new RegExp(`^(pass|fail) +${DASH} +.+$`);

type Criterion = { id: string; failed: boolean };

function readCriteria(items: readonly string[], ids: readonly string[]): Criterion[] | string {
  const criteria = new Map<string, Criterion>();
  for (const item of items) {
    const match = CRITERION.exec(item);
    if (!match) return `criteria: an item is <id> pass|fail — <what>: ${item}`;
    const [, id, result] = match;
    if (!ids.includes(id)) return `criteria: ${id} is not one of the card's criteria`;
    if (criteria.has(id)) return `criteria: ${id} has two lines`;
    criteria.set(id, { id, failed: result === 'fail' });
  }
  const unjudged = ids.find((id) => !criteria.has(id));
  return unjudged === undefined ? [...criteria.values()] : `criteria: ${unjudged} has no line`;
}

function levelProblem({ level }: Fields, { note }: HandoffFacts): string | null {
  if (note?.reason !== 'qa-level' && note?.reason !== 'qa-failed') return null;
  return level === String(note.level) ? null : `level must be ${note.level}, as the note asked`;
}

function resultProblem(result: Fields[string], failedIds: readonly string[], docsFailed: boolean): string | null {
  const anyFailed = failedIds.length > 0 || docsFailed;
  if (result === 'fail') return anyFailed ? null : 'result: fail, but no criterion and no docs failed';
  if (!anyFailed) return null;
  return `result: pass, but ${failedIds.length > 0 ? failedIds[0] : 'the docs'} failed`;
}

function screenshotsProblem(screenshots: Fields[string], failedIds: readonly string[]): string | null {
  if (typeof screenshots === 'string' && screenshots !== 'none') {
    return 'screenshots: expected "screenshots:" then "- <file>" lines, or "screenshots: none"';
  }
  const fileNames = itemsOf(screenshots).map((path) => path.slice(path.lastIndexOf('/') + 1).toLowerCase());
  const unshown = failedIds.find((id) => !fileNames.some((name) => name.startsWith(`${id.toLowerCase()}-`)));
  return unshown === undefined ? null : `screenshots: ${unshown} failed and no file name starts ${unshown.toLowerCase()}-`;
}

function check({ fields }: DoneHandoff, facts: HandoffFacts): string | null {
  const criteria = readCriteria(itemsOf(fields.criteria), facts.criteria);
  if (typeof criteria === 'string') return criteria;
  const docs = DOCS.exec(String(fields.docs));
  if (!docs) return 'docs: expected "docs: pass|fail — <what>"';
  const failedIds = criteria.filter(({ failed }) => failed).map(({ id }) => id);
  return levelProblem(fields, facts) ?? resultProblem(fields.result, failedIds, docs[1] === 'fail') ?? screenshotsProblem(fields.screenshots, failedIds);
}

const failedHandoff = [
  'level: 2',
  'result: fail',
  'criteria:',
  '- C1 pass — the export downloads with a header row',
  '- C2 fail — a field with a comma splits into two columns',
  'docs: pass — README.md describes the export button',
  'screenshots:',
  '- .scratch/export-csv/qa/c2-split-column.png',
  'done',
  '',
].join('\n');

export const qa: RoleSpec = {
  role: 'qa',
  skills: [],
  findingPrefix: null,
  keys: () => KEYS,
  check,
  examples: [{ text: failedHandoff, facts: { ...STORY_FACTS, note: { reason: 'qa-level', level: 2 }, changedFiles: [] } }],
};
