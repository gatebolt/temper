import { withoutFencedBlocksOrComments } from './markdown.ts';
import { fileOutsideDesign } from './design.ts';
import { DASH, repoPath } from './line-parts.ts';
import type { CardType, Model, Refusal } from './types.ts';

export type PlanTask = {
  n: number;
  name: string;
  model: Model;
  reason: string;
  files: string[];
  tests: string[];
  criteria: string[];
};

type PlanAgainst = { cardType: CardType; designFiles: string[] | null; criteria: string[] };
type Section = { n: number; name: string; lines: string[] };
type PathsKey = 'Files' | 'Tests';
type FixedKey = 'Model' | PathsKey | 'Criteria';

const MODELS: readonly Model[] = ['Haiku', 'Sonnet', 'Opus'];
const TASK_HEADING = /^### Task (\d+): +(\S.*)$/;
const NUMBER = '(?:\\d+|(?:one|two|three|four|five|six|seven|eight|nine|ten)\\b)';
const MARKED_UP_HEADING = `(?:#+|\\*\\*|__) *task *${NUMBER}`;
const BARE_HEADING = `task +${NUMBER} *(?:[:—–]| - |$)`;
const MEANT_AS_TASK_HEADING = new RegExp(`^ *(?:${MARKED_UP_HEADING}|${BARE_HEADING})`, 'i');
const TASK_HEADING_LINE = '### Task N: <name>';
const MODEL_LINE = `- Model: ${MODELS.join('|')} — <reason>`;
export const PLAN_TASK_LINES: readonly string[] = [
  TASK_HEADING_LINE,
  MODEL_LINE,
  '- Files: <path>, <path>',
  '- Tests: <path>, <path>',
  '- Criteria: C1, C2',
];
const NO_TESTS = 'none';
const MEANT_AS_NO_TESTS = /^none(?:\W*|\s.*)$/i;
export const NO_TESTS_LINE = `- Tests: ${NO_TESTS}`;
const HEADING_SHAPE = `a task heading is "${TASK_HEADING_LINE}"`;
const MODEL_VALUE = new RegExp(`^(\\S+) +${DASH} +(\\S.*)$`);
const MARKUP = /[`*]/;

export function readPlan(markdown: string, against: PlanAgainst): PlanTask[] | Refusal {
  const sections = readSections(markdown);
  if ('refused' in sections) return sections;
  const numbering = numberingProblem(sections);
  if (numbering !== null) return { refused: numbering };
  const tasks: PlanTask[] = [];
  for (const section of sections) {
    const task = readTask(section);
    if ('refused' in task) return task;
    tasks.push(task);
  }
  const problem =
    noTestsProblem(tasks, against.cardType) ??
    designProblem(tasks, against.designFiles) ??
    unknownCriterionProblem(tasks, against.criteria) ??
    coverageProblem(tasks, against.criteria);
  return problem === null ? tasks : { refused: problem };
}

function readSections(markdown: string): Section[] | Refusal {
  const sections: Section[] = [];
  const lines = withoutFencedBlocksOrComments(markdown.split('\n'));
  if ('refused' in lines) return lines;
  for (const line of lines.map((raw) => raw.trimEnd())) {
    const heading = TASK_HEADING.exec(line);
    if (heading) sections.push({ n: Number(heading[1]), name: heading[2], lines: [] });
    else if (MEANT_AS_TASK_HEADING.test(line)) return { refused: `${HEADING_SHAPE}: ${line}` };
    else sections.at(-1)?.lines.push(line);
  }
  return sections.length === 0 ? { refused: `the plan has no task; ${HEADING_SHAPE}` } : sections;
}

function numberingProblem(sections: readonly Section[]): string | null {
  const wrong = sections.findIndex(({ n }, index) => n !== index + 1);
  return wrong === -1
    ? null
    : `tasks are numbered in order from 1: expected Task ${wrong + 1}, got Task ${sections[wrong].n}`;
}

function readTask({ n, name, lines }: Section): PlanTask | Refusal {
  const model = readModel(n, lines);
  if ('refused' in model) return model;
  const files = readPaths(n, lines, 'Files');
  if ('refused' in files) return files;
  const tests = readTests(n, lines);
  if ('refused' in tests) return tests;
  const criteria = readList(n, lines, 'Criteria');
  if ('refused' in criteria) return criteria;
  const problem =
    repeatProblem(n, 'Files', files.entries) ??
    repeatProblem(n, 'Tests', tests.entries) ??
    repeatProblem(n, 'Criteria', criteria.entries) ??
    unlistedTestProblem(n, tests.entries, files.entries);
  if (problem !== null) return { refused: problem };
  return { n, name, ...model, files: files.entries, tests: tests.entries, criteria: criteria.entries };
}

function readPaths(n: number, lines: readonly string[], key: PathsKey): { entries: string[] } | Refusal {
  const paths = readList(n, lines, key);
  if ('refused' in paths) return paths;
  const marked = paths.entries.find((entry) => MARKUP.test(entry));
  if (marked !== undefined) return { refused: `task ${n}: "- ${key}:" takes plain paths, not markup: ${marked}` };
  return { entries: paths.entries.map(repoPath) };
}

function readTests(n: number, lines: readonly string[]): { entries: string[] } | Refusal {
  const tests = readPaths(n, lines, 'Tests');
  if ('refused' in tests) return tests;
  if (tests.entries.includes(NO_TESTS)) {
    if (tests.entries.length === 1) return { entries: [] };
    return { refused: `task ${n}: "${NO_TESTS_LINE}" stands alone: remove ${NO_TESTS}, or the paths beside it` };
  }
  const isNearMiss = tests.entries.some((entry) => MEANT_AS_NO_TESTS.test(entry));
  return isNearMiss ? { refused: `task ${n}: write "${NO_TESTS_LINE}" exactly, with nothing after it` } : tests;
}

function unlistedTestProblem(n: number, tests: readonly string[], files: readonly string[]): string | null {
  const unlisted = tests.find((path) => !files.includes(path));
  return unlisted === undefined ? null : `task ${n}: ${unlisted} is under "- Tests:" but not "- Files:"`;
}

function repeatProblem(n: number, key: FixedKey, entries: readonly string[]): string | null {
  const repeated = entries.find((entry, index) => entries.indexOf(entry) !== index);
  return repeated === undefined ? null : `task ${n}: "- ${key}:" lists ${repeated} twice`;
}

function readModel(n: number, lines: readonly string[]): { model: Model; reason: string } | Refusal {
  const line = readFixedLine(n, lines, 'Model');
  if ('refused' in line) return line;
  const match = MODEL_VALUE.exec(line.value);
  const model = match?.[1];
  if (!match || !isModel(model))
    return { refused: `task ${n}: the model line is "${MODEL_LINE}": - Model: ${line.value}` };
  return { model, reason: match[2] };
}

function isModel(name: string | undefined): name is Model {
  return MODELS.some((model) => model === name);
}

function readList(n: number, lines: readonly string[], key: FixedKey): { entries: string[] } | Refusal {
  const line = readFixedLine(n, lines, key);
  if ('refused' in line) return line;
  const entries = line.value.split(',').map((entry) => entry.trim());
  if (entries.includes('')) return { refused: `task ${n}: "- ${key}:" is a comma-separated list with no empty entry` };
  return { entries };
}

function readFixedLine(n: number, lines: readonly string[], key: FixedKey): { value: string } | Refusal {
  const start = `- ${key}:`;
  const [found, second] = lines.filter((line) => line.startsWith(start));
  if (found === undefined) return { refused: `task ${n} has no "${start}" line` };
  if (second !== undefined) return { refused: `task ${n} has two "${start}" lines` };
  return { value: found.slice(start.length).trim() };
}

function noTestsProblem(tasks: readonly PlanTask[], cardType: CardType): string | null {
  if (cardType === 'chore') return null;
  const untested = tasks.find(({ tests }) => tests.length === 0);
  return untested === undefined
    ? null
    : `task ${untested.n}: "${NO_TESTS_LINE}" is only for a chore's task. List the test files it adds or changes`;
}

function designProblem(tasks: readonly PlanTask[], designFiles: readonly string[] | null): string | null {
  for (const { n, files } of tasks) {
    const outside = fileOutsideDesign(files, designFiles);
    if (outside !== undefined) return `task ${n}: ${outside} is not in the design`;
  }
  return null;
}

function unknownCriterionProblem(tasks: readonly PlanTask[], onCard: readonly string[]): string | null {
  for (const { n, criteria } of tasks) {
    const unknown = criteria.find((id) => !onCard.includes(id));
    if (unknown !== undefined) return `task ${n}: ${unknown} is not a criterion on the card`;
  }
  return null;
}

function coverageProblem(tasks: readonly PlanTask[], onCard: readonly string[]): string | null {
  const covered = new Set(tasks.flatMap(({ criteria }) => criteria));
  const uncovered = onCard.filter((id) => !covered.has(id));
  return uncovered.length === 0 ? null : `no task covers ${uncovered.join(', ')}`;
}
