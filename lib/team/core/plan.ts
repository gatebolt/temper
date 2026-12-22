import { withoutFencedBlocksOrComments } from './markdown.ts';
import { DASH, repoPath } from './line-parts.ts';
import type { Model, Refusal } from './types.ts';

export type PlanTask = { n: number; name: string; model: Model; reason: string; files: string[]; criteria: string[] };

type PlanAgainst = { designFiles: string[] | null; criteria: string[] };
type Section = { n: number; name: string; lines: string[] };
type FixedKey = 'Model' | 'Files' | 'Criteria';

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
  '- Criteria: C1, C2',
];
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
  const files = readFiles(n, lines);
  if ('refused' in files) return files;
  const criteria = readList(n, lines, 'Criteria');
  if ('refused' in criteria) return criteria;
  const repeated = repeatProblem(n, 'Files', files.entries) ?? repeatProblem(n, 'Criteria', criteria.entries);
  if (repeated !== null) return { refused: repeated };
  return { n, name, ...model, files: files.entries, criteria: criteria.entries };
}

function readFiles(n: number, lines: readonly string[]): { entries: string[] } | Refusal {
  const files = readList(n, lines, 'Files');
  if ('refused' in files) return files;
  const marked = files.entries.find((entry) => MARKUP.test(entry));
  if (marked !== undefined) return { refused: `task ${n}: "- Files:" takes plain paths, not markup: ${marked}` };
  return { entries: files.entries.map(repoPath) };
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

function designProblem(tasks: readonly PlanTask[], designFiles: readonly string[] | null): string | null {
  if (designFiles === null) return null;
  const designed = new Set(designFiles.map(repoPath));
  for (const { n, files } of tasks) {
    const outside = files.find((file) => !designed.has(file));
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
