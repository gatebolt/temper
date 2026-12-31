import { screenshotsDir } from '../card-files.ts';
import { itemsOf } from '../handoff-lines.ts';
import { DASH } from '../line-format.ts';
import { fileName, isPathInRepo } from '../paths.ts';
import { isFailedLine, notRunProblem, QA_LINE, qaLines, type QaLine } from '../qa-lines.ts';
import type { DoneHandoff, Fields, HandoffFacts, KeyRule, RoleSpec, SessionResult, TextFormat } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';

const DOCS: TextFormat = { shape: 'pass|fail — <what>', pattern: new RegExp(`^(pass|fail) +${DASH} +.+$`) };
const NO_SCREENSHOTS: TextFormat = { shape: 'none', pattern: /^none$/ };
const SCREENSHOT: TextFormat = { shape: '<file>', pattern: /\S/ };

const KEYS: readonly KeyRule[] = [
  { key: 'result', shape: 'value', required: true, choices: ['pass', 'fail'] },
  { key: 'criteria', shape: 'list', required: true, itemFormat: QA_LINE },
  { key: 'docs', shape: 'value', required: true, valueFormat: DOCS },
  { key: 'screenshots', shape: 'value-or-list', required: true, valueFormat: NO_SCREENSHOTS, itemFormat: SCREENSHOT },
];

export function screenshotPrefix(criterionId: string): string {
  return `${criterionId.toLowerCase()}-`;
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

export function qaFailures({ fields }: DoneHandoff): { product: string[]; docs: string[] } {
  const docs = didDocsFail(fields) ? [`docs: ${String(fields.docs)}`] : [];
  return { product: itemsOf(fields.criteria).filter(isFailedLine), docs };
}

function didDocsFail({ docs }: Fields): boolean {
  return DOCS.pattern.exec(String(docs))?.[1] === 'fail';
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
  const unshown = failedIds.find((id) => !fileNames.some((name) => name.startsWith(screenshotPrefix(id))));
  return unshown === undefined
    ? null
    : `screenshots: ${unshown} failed and no file name starts ${screenshotPrefix(unshown)}`;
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

export const qa: RoleSpec = {
  role: 'qa',
  skills: [],
  findingPrefix: null,
  keys: () => KEYS,
  validate,
  examples: [
    {
      text: failedHandoff,
      facts: { ...STORY_FACTS, changedFiles: [], committedFiles: [] },
      task: 'card',
      round: 1,
    },
  ],
};
