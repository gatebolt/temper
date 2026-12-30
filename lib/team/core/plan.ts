import { withoutFencedBlocksOrComments } from './markdown.ts';
import { fileOutsideDesign } from './design.ts';
import { DASH, repoPath } from './line-format.ts';
import type { CardType, DocsCriterion, Model, Refusal, TaskRef } from './types.ts';

export type PlanTask = {
  n: number;
  name: string;
  model: Model;
  reason: string;
  files: string[];
  tests: string[];
  criteria: string[];
};

export type Plan = { tasks: readonly PlanTask[]; docsCriteria: readonly DocsCriterion[] };

// Tasks may name any of `criteria`, and together must cover those in `mustCover`.
type PlanAgainst = {
  cardType: CardType;
  designFiles: string[] | null;
  criteria: readonly string[];
  mustCover: readonly string[];
};
type Section = { n: number; name: string; lines: string[] };
type PathsKey = 'Files' | 'Tests';
type FixedKey = 'Model' | PathsKey | 'Criteria';

export const MODELS: readonly Model[] = ['Haiku', 'Sonnet', 'Opus'];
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
  '- Files: <code file>, <code file>',
  '- Tests: <test file>, <test file>',
  '- Criteria: C1, C2',
];
const HEADING_SHAPE = `a task heading is "${TASK_HEADING_LINE}"`;
const MODEL_VALUE = new RegExp(`^(\\S+) +${DASH} +(\\S.*)$`);
const MARKUP = /[`*]/;
const NO_TESTS = 'none';
const NO_TESTS_LINE = `- Tests: ${NO_TESTS}`;

export function readPlan(markdown: string, against: PlanAgainst): Plan | Refusal {
  const plan = readAcceptedPlan(markdown);
  if ('refused' in plan) return plan;
  const { tasks } = plan;
  const problem =
    noTestsProblem(tasks, against.cardType) ??
    designProblem(tasks, against.designFiles) ??
    unknownCriterionProblem(tasks, against.criteria) ??
    coverageProblem(tasks, against.mustCover);
  return problem === null ? plan : { refused: problem };
}

// The card can have changed since a plan was accepted, so it is not held against the card again.
export function readAcceptedPlan(markdown: string): Plan | Refusal {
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
  return { tasks, docsCriteria: [] };
}

export function isPlannedWithoutTests(plan: readonly PlanTask[] | null, task: TaskRef): boolean {
  const planned = plan?.find(({ n }) => n === task);
  return planned !== undefined && !hasTests(planned);
}

function hasTests({ tests }: PlanTask): boolean {
  return tests.length > 0;
}

export function changedFinishedTask(finished: readonly PlanTask[], after: readonly PlanTask[]): string | null {
  const changed = finished.find((task) => JSON.stringify(task) !== JSON.stringify(taskNumbered(task.n, after)));
  return changed === undefined ? null : `task ${changed.n} is finished, so the plan must keep it as it is`;
}

export function changedDroppedTask(
  dropped: ReadonlySet<number>,
  before: readonly PlanTask[],
  after: readonly PlanTask[],
): string | null {
  const kept = before.filter(({ n }) => dropped.has(n));
  const changed = kept.find((task) => JSON.stringify(task) !== JSON.stringify(taskNumbered(task.n, after)));
  return changed === undefined
    ? null
    : `task ${changed.n} was taken out and is not built, but the plan must keep it as it is`;
}

// Its rounds are counted by its number, so without it the findings that are still open would be lost.
export function droppedStartedTask(started: readonly PlanTask[], after: readonly PlanTask[]): string | null {
  const dropped = started.find(({ n }) => taskNumbered(n, after) === undefined);
  return dropped === undefined
    ? null
    : `task ${dropped.n} has been started, so the plan must still have a task ${dropped.n}`;
}

// The answer to its Engineer would reach the Engineer of another task.
export function renumberedStartedTask(started: readonly PlanTask[], after: readonly PlanTask[]): string | null {
  for (const { n, name } of started) {
    const moved = after.find((task) => task.name === name);
    if (moved !== undefined && taskNumbered(n, after)?.name !== name) {
      return `task ${n} has been started, so it must keep its number: the plan now has it as task ${moved.n}`;
    }
  }
  return null;
}

// The new task would be built before the role that asked goes on.
export function addedTask(before: readonly PlanTask[], after: readonly PlanTask[]): string | null {
  const added = after.find(({ n }) => taskNumbered(n, before) === undefined);
  return added === undefined
    ? null
    : `task ${added.n} is new, but the question is about the whole card: keep the plan's tasks, and put the work in your answer`;
}

export function splitTaskProblem(
  before: readonly PlanTask[],
  after: readonly PlanTask[],
  { task, into }: { task: number; into: number },
): string | null {
  const added = into - 1;
  const expected = before.length + added;
  if (after.length !== expected) {
    return `split-into is ${into}, so the plan must have ${expected} tasks, but it has ${after.length}`;
  }
  const lost = before.find(({ n, name }) => n > task && taskNumbered(n + added, after)?.name !== name);
  return lost === undefined
    ? null
    : `task ${lost.n} comes after the split task, so the plan must have it as task ${lost.n + added}, under the same name: ${lost.name}`;
}

export function finishedTaskOutsideDesign(
  finished: readonly PlanTask[],
  designFiles: readonly string[],
): string | null {
  const outside = firstFileOutsideDesign(finished, designFiles);
  return outside === null ? null : `task ${outside.n} is finished, so the design must keep ${outside.file}`;
}

function taskNumbered(wanted: number, tasks: readonly PlanTask[]): PlanTask | undefined {
  return tasks.find(({ n }) => n === wanted);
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
    repeatProblem(n, 'Criteria', criteria.entries);
  if (problem !== null) return { refused: problem };
  const taskFiles = [...new Set([...files.entries, ...tests.entries])];
  return { n, name, ...model, files: taskFiles, tests: tests.entries, criteria: criteria.entries };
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
  const saysNone = tests.entries.length === 1 && tests.entries[0] === NO_TESTS;
  return saysNone ? { entries: [] } : tests;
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
  return tasks.some(hasTests)
    ? null
    : `no task names a test file: only on a chore may every task have "${NO_TESTS_LINE}"`;
}

function designProblem(tasks: readonly PlanTask[], designFiles: readonly string[] | null): string | null {
  const outside = firstFileOutsideDesign(tasks, designFiles);
  return outside === null ? null : `task ${outside.n}: ${outside.file} is not in the design`;
}

function firstFileOutsideDesign(
  tasks: readonly PlanTask[],
  designFiles: readonly string[] | null,
): { n: number; file: string } | null {
  for (const { n, files } of tasks) {
    const file = fileOutsideDesign(files, designFiles);
    if (file !== undefined) return { n, file };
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

function coverageProblem(tasks: readonly PlanTask[], mustCover: readonly string[]): string | null {
  const covered = new Set(tasks.flatMap(({ criteria }) => criteria));
  const uncovered = mustCover.filter((id) => !covered.has(id));
  return uncovered.length === 0 ? null : `no task covers ${uncovered.join(', ')}`;
}
