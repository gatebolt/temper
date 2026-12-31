import { screenshotsDir } from '../card-files.ts';
import { itemsOf } from '../handoff-lines.ts';
import { DASH } from '../line-format.ts';
import { fileName, isPathInRepo } from '../paths.ts';
import { failedIdIn, notRunProblem, placeOfStep, QA_LINE, qaLines, STEP_LINE, type QaLine } from '../qa-lines.ts';
import type { DoneHandoff, Fields, HandoffFacts, KeyRule, RoleSpec, SessionResult, TextFormat } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';

const DOCS: TextFormat = {
  shape: 'pass|fail — <what>',
  pattern: new RegExp(`^(?<result>pass|fail) +${DASH} +(?<what>.+)$`),
};
const NO_SCREENSHOTS: TextFormat = { shape: 'none', pattern: /^none$/ };
const SCREENSHOT: TextFormat = { shape: '<file>', pattern: /\S/ };

const keysWith = (criterionLine: TextFormat): readonly KeyRule[] => [
  { key: 'result', shape: 'value', required: true, choices: ['pass', 'fail'] },
  { key: 'criteria', shape: 'list', required: true, itemFormat: criterionLine },
  { key: 'docs', shape: 'value', required: true, valueFormat: DOCS },
  { key: 'screenshots', shape: 'value-or-list', required: true, valueFormat: NO_SCREENSHOTS, itemFormat: SCREENSHOT },
];
const KEYS = keysWith(QA_LINE);
const KEYS_ON_QA_CARD = keysWith(STEP_LINE);

// How the file name of its screenshot may start. A step's number ends there, so step 30 does not show step 3.
export function screenshotStarts(id: string): string[] {
  const place = placeOfStep(id);
  if (place === null) return [`${id}-`.toLowerCase()];
  const step = `${place.test}-step-${place.step}`.toLowerCase();
  return [`${step}-`, `${step}.`];
}

function idsProblem(lines: readonly QaLine[], ids: readonly string[]): string | null {
  const judged = new Set<string>();
  for (const { id } of lines) {
    if (!ids.includes(id)) return `criteria: ${id} is not one of the card's criteria`;
    if (judged.has(id)) return `criteria: ${id} has two lines`;
    judged.add(id);
  }
  const unjudged = ids.find((id) => !judged.has(id));
  return unjudged === undefined ? null : `criteria: ${unjudged} has no line`;
}

function resultProblem(result: Fields[string], failedIds: readonly string[], docsFailed: boolean): string | null {
  const anyFailed = failedIds.length > 0 || docsFailed;
  if (result === 'fail') return anyFailed ? null : 'result: fail, but no criterion and no docs failed';
  if (!anyFailed) return null;
  return `result: pass, but ${failedIds.length > 0 ? failedIds[0] : 'the docs'} failed`;
}

export function qaFailures(
  { fields }: DoneHandoff,
  ofTechWriter: readonly string[],
): { product: string[]; docs: string[] } {
  const failed = itemsOf(fields.criteria).flatMap((line) => {
    const id = failedIdIn(line);
    return id === null ? [] : [{ line, isOfTechWriter: ofTechWriter.includes(id) }];
  });
  const linesOf = (techWriter: boolean) =>
    failed.filter(({ isOfTechWriter }) => isOfTechWriter === techWriter).map(({ line }) => line);
  const docs = didDocsFail(fields) ? [`docs: ${String(fields.docs)}`] : [];
  return { product: linesOf(false), docs: [...linesOf(true), ...docs] };
}

function didDocsFail(fields: Fields): boolean {
  return whyDocsFailed({ fields }) !== null;
}

// Null when they passed.
export function whyDocsFailed({ fields }: Pick<DoneHandoff, 'fields'>): string | null {
  const read = DOCS.pattern.exec(String(fields.docs))?.groups;
  return read?.result === 'fail' ? read.what : null;
}

export function screenshotsIn(result: SessionResult): string[] {
  return result.kind === 'accepted' && result.handoff.kind === 'done' ? screenshotsOf(result.handoff) : [];
}

export function screenshotsOf({ role, fields }: DoneHandoff): string[] {
  if (role !== 'qa') return [];
  const lines = qaLines(itemsOf(fields.criteria));
  return 'refused' in lines ? pathsOf(fields.screenshots) : allScreenshots(fields.screenshots, lines);
}

function allScreenshots(listed: Fields[string], lines: readonly QaLine[]): string[] {
  const lookedAt = lines.flatMap((line) => ('screenshot' in line && line.screenshot !== null ? [line.screenshot] : []));
  return [...new Set([...pathsOf(listed), ...lookedAt])];
}

function pathsOf(screenshots: Fields[string]): string[] {
  return Array.isArray(screenshots) ? screenshots : [];
}

function screenshotsProblem(
  paths: readonly string[],
  failedIds: readonly string[],
  { slug }: HandoffFacts,
): string | null {
  const folder = screenshotsDir(slug);
  const elsewhere = paths.find((path) => !isPathInRepo(path) || !path.startsWith(folder));
  if (elsewhere !== undefined) {
    return `screenshots: ${elsewhere} is not in ${folder}: save every screenshot there, and name it by its path from the top of the worktree`;
  }
  const fileNames = paths.map((path) => fileName(path).toLowerCase());
  const unshown = failedIds.find(
    (id) => !fileNames.some((name) => screenshotStarts(id).some((start) => name.startsWith(start))),
  );
  return unshown === undefined
    ? null
    : `screenshots: ${unshown} failed and no file name starts ${screenshotStarts(unshown).join(' or ')}`;
}

function validate({ fields }: DoneHandoff, facts: HandoffFacts): string | null {
  const lines = qaLines(itemsOf(fields.criteria));
  if ('refused' in lines) return lines.refused;
  const failedIds = lines.filter(({ result }) => result === 'fail').map(({ id }) => id);
  return (
    idsProblem(lines, facts.criteria) ??
    notRunProblem(lines, facts.criteria) ??
    resultProblem(fields.result, failedIds, didDocsFail(fields)) ??
    screenshotsProblem(allScreenshots(fields.screenshots, lines), failedIds, facts)
  );
}

const failedHandoff = [
  'from: qa',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Exported two files: a field with a comma splits, so C2 fails.',
  'result: fail',
  'criteria:',
  '- C1 pass — ran `bin/export-csv rows.json` — saw `name,city` as the first line',
  '- C2 fail — ran `bin/export-csv commas.json` — saw `Smith, Ann,Leeds`, three columns in place of two',
  'docs: pass — README.md describes the export command',
  'screenshots:',
  '- .scratch/export-csv/qa/c2-split-column.png',
  'done',
  '',
].join('\n');

const failedOnQaCard = [
  'from: qa',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Ran both tests: the export of J1 has no row for a person without a city, and J2 passes.',
  'result: fail',
  'criteria:',
  '- J1.1 pass — ran `bin/export-csv people.json` — saw `Exported 3 people`',
  '- J1.2 fail — ran `cat people.csv` — saw two rows below `name,city`, and none for Ann',
  '- J1.3 not-run — J1.2',
  '- J2.1 pass — ran `bin/export-csv nobody.json` — saw `Nothing to export`',
  'docs: pass — README.md describes the export command',
  'screenshots:',
  '- .scratch/export-csv/qa/j1-step-2.png',
  'done',
  '',
].join('\n');

export const qa: RoleSpec = {
  role: 'qa',
  skills: [],
  findingPrefix: null,
  keys: ({ cardType }) => (cardType === 'e2e' ? KEYS_ON_QA_CARD : KEYS),
  validate,
  examples: [
    {
      text: failedHandoff,
      facts: { ...STORY_FACTS, changedFiles: [], committedFiles: [] },
      task: 'card',
      round: 1,
    },
    {
      text: failedOnQaCard,
      facts: {
        ...STORY_FACTS,
        cardType: 'e2e',
        criteria: ['J1.1', 'J1.2', 'J1.3', 'J2.1'],
        designFiles: null,
        changedFiles: [],
        committedFiles: [],
      },
      task: 'card',
      round: 1,
    },
  ],
};
