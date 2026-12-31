import { screenshotsDir } from '../card-files.ts';
import { itemsOf } from '../handoff-lines.ts';
import { DASH } from '../line-format.ts';
import { fileName, isPathInRepo } from '../paths.ts';
import type {
  DoneHandoff,
  Fields,
  HandoffFacts,
  KeyRule,
  Note,
  QaLevel,
  Refusal,
  RoleSpec,
  SessionResult,
  TextFormat,
} from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';

const CRITERION: TextFormat = {
  shape: '<id> pass|fail — <what>',
  pattern: new RegExp(`^(\\S+) +(pass|fail) +${DASH} +.+$`),
};
const DOCS: TextFormat = { shape: 'pass|fail — <what>', pattern: new RegExp(`^(pass|fail) +${DASH} +.+$`) };
const NO_SCREENSHOTS: TextFormat = { shape: 'none', pattern: /^none$/ };
const SCREENSHOT: TextFormat = { shape: '<file>', pattern: /\S/ };

const KEYS: readonly KeyRule[] = [
  { key: 'level', shape: 'value', required: true, choices: ['1', '2', '3'] },
  { key: 'result', shape: 'value', required: true, choices: ['pass', 'fail'] },
  { key: 'criteria', shape: 'list', required: true, itemFormat: CRITERION },
  { key: 'docs', shape: 'value', required: true, valueFormat: DOCS },
  { key: 'screenshots', shape: 'value-or-list', required: true, valueFormat: NO_SCREENSHOTS, itemFormat: SCREENSHOT },
];

export function screenshotPrefix(criterionId: string): string {
  return `${criterionId.toLowerCase()}-`;
}

export function noteLevel(note: Note | null): QaLevel | null {
  return note?.reason === 'qa-level' || note?.reason === 'qa-failed' ? note.level : null;
}

function readFailedIds(items: readonly string[], ids: readonly string[]): string[] | Refusal {
  const judged = new Set<string>();
  const failedIds: string[] = [];
  const judgements = items.map((item) => CRITERION.pattern.exec(item)).filter((match) => match !== null);
  for (const [, id, result] of judgements) {
    if (!ids.includes(id)) return { refused: `criteria: ${id} is not one of the card's criteria` };
    if (judged.has(id)) return { refused: `criteria: ${id} has two lines` };
    judged.add(id);
    if (result === 'fail') failedIds.push(id);
  }
  const unjudged = ids.find((id) => !judged.has(id));
  return unjudged === undefined ? failedIds : { refused: `criteria: ${unjudged} has no line` };
}

function levelProblem(level: Fields[string], { note }: HandoffFacts): string | null {
  const asked = noteLevel(note);
  return asked === null || level === String(asked) ? null : `level must be ${asked}, as the note asked`;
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
    const [, id, result] = CRITERION.pattern.exec(line) ?? [];
    return result === 'fail' ? [{ line, isOfTechWriter: ofTechWriter.includes(id) }] : [];
  });
  const linesOf = (techWriter: boolean) =>
    failed.filter(({ isOfTechWriter }) => isOfTechWriter === techWriter).map(({ line }) => line);
  const docs = didDocsFail(fields) ? [`docs: ${String(fields.docs)}`] : [];
  return { product: linesOf(false), docs: [...linesOf(true), ...docs] };
}

function didDocsFail({ docs }: Fields): boolean {
  return DOCS.pattern.exec(String(docs))?.[1] === 'fail';
}

export function screenshotsIn(result: SessionResult): string[] {
  if (result.kind !== 'accepted' || result.handoff.kind !== 'done' || result.handoff.role !== 'qa') return [];
  return pathsOf(result.handoff.fields.screenshots);
}

function pathsOf(screenshots: Fields[string]): string[] {
  return Array.isArray(screenshots) ? screenshots : [];
}

function screenshotsProblem(
  screenshots: Fields[string],
  failedIds: readonly string[],
  { slug }: HandoffFacts,
): string | null {
  const paths = pathsOf(screenshots);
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
  const failedIds = readFailedIds(itemsOf(fields.criteria), facts.criteria);
  if ('refused' in failedIds) return failedIds.refused;
  return (
    levelProblem(fields.level, facts) ??
    resultProblem(fields.result, failedIds, didDocsFail(fields)) ??
    screenshotsProblem(fields.screenshots, failedIds, facts)
  );
}

const failedHandoff = [
  'from: qa',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Tried the export at level 1: a field with a comma splits, so it fails.',
  'level: 1',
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
  validate,
  examples: [
    {
      text: failedHandoff,
      facts: {
        ...STORY_FACTS,
        note: {
          from: 'watcher',
          to: 'qa',
          about: { role: null, task: 'card', round: 1 },
          reason: 'qa-level',
          level: 1,
        },
        changedFiles: [],
        committedFiles: [],
      },
      task: 'card',
      round: 1,
    },
  ],
};
