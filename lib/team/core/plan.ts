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
type ListKey = 'Files' | 'Tests' | 'Criteria';
type FixedKey = 'Model' | ListKey;
type Unreadable = { unreadable: readonly string[] };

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
  const plan = readPlanLines(markdown);
  if ('unreadable' in plan) return refusedFor(plan.unreadable);
  return refusalOf(planProblems(plan, against)) ?? plan;
}

// The card can have changed since a plan was accepted, so it is not held against the card again.
export function readAcceptedPlan(markdown: string): Plan | Refusal {
  const plan = readPlanLines(markdown);
  return 'unreadable' in plan ? refusedFor(plan.unreadable) : plan;
}

export function readPlanLines(markdown: string): Plan | Unreadable {
  const sections = readSections(markdown);
  if ('unreadable' in sections) return sections;
  const read = sections.map(readTask);
  const unreadable = [...numberingProblems(sections), ...read.flatMap(unreadableIn)];
  if (unreadable.length > 0) return { unreadable };
  return { tasks: read.flatMap((task) => ('unreadable' in task ? [] : [task])), docsCriteria: [] };
}

export function planProblems({ tasks }: Plan, against: PlanAgainst): string[] {
  return [
    ...noTestsProblems(tasks, against.cardType),
    ...designProblems(tasks, against.designFiles),
    ...unknownCriterionProblems(tasks, against.criteria),
    ...coverageProblems(tasks, against.mustCover),
  ];
}

export function refusalOf(problems: readonly string[]): Refusal | null {
  return problems.length === 0 ? null : refusedFor(problems);
}

export function refusedFor(problems: readonly string[]): Refusal {
  if (problems.length === 1) return { refused: problems[0] };
  const numbered = problems.map((problem, index) => `(${index + 1}) ${problem}`);
  return { refused: `${problems.length} problems: ${numbered.join('; ')}` };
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
  const [outside] = filesOutsideDesign(finished, designFiles);
  return outside === undefined ? null : `task ${outside.n} is finished, so the design must keep ${outside.file}`;
}

function taskNumbered(wanted: number, tasks: readonly PlanTask[]): PlanTask | undefined {
  return tasks.find(({ n }) => n === wanted);
}

function readSections(markdown: string): Section[] | Unreadable {
  const lines = withoutFencedBlocksOrComments(markdown.split('\n'));
  if ('refused' in lines) return { unreadable: [lines.refused] };
  const sections: Section[] = [];
  const badHeadings: string[] = [];
  for (const line of lines.map((raw) => raw.trimEnd())) {
    const heading = TASK_HEADING.exec(line);
    if (heading) sections.push({ n: Number(heading[1]), name: heading[2], lines: [] });
    else if (MEANT_AS_TASK_HEADING.test(line)) badHeadings.push(line);
    else sections.at(-1)?.lines.push(line);
  }
  if (badHeadings.length > 0) return { unreadable: badHeadings.map((line) => `${HEADING_SHAPE}: ${line}`) };
  return sections.length === 0 ? { unreadable: [`the plan has no task; ${HEADING_SHAPE}`] } : sections;
}

function numberingProblems(sections: readonly Section[]): string[] {
  const wrong = sections.findIndex(({ n }, index) => n !== index + 1);
  return wrong === -1
    ? []
    : [`tasks are numbered in order from 1: expected Task ${wrong + 1}, got Task ${sections[wrong].n}`];
}

function readTask({ n, name, lines }: Section): PlanTask | Unreadable {
  const model = readModel(n, lines);
  const files = readList(n, lines, 'Files');
  const tests = readTests(n, lines);
  const criteria = readList(n, lines, 'Criteria');
  if ('unreadable' in model || 'unreadable' in files || 'unreadable' in tests || 'unreadable' in criteria) {
    return { unreadable: [model, files, tests, criteria].flatMap(unreadableIn) };
  }
  const taskFiles = [...new Set([...files.entries, ...tests.entries])];
  return { n, name, ...model, files: taskFiles, tests: tests.entries, criteria: criteria.entries };
}

function unreadableIn(read: object | Unreadable): readonly string[] {
  return 'unreadable' in read ? read.unreadable : [];
}

function readModel(n: number, lines: readonly string[]): { model: Model; reason: string } | Unreadable {
  const line = readFixedLine(n, lines, 'Model');
  if ('unreadable' in line) return line;
  const match = MODEL_VALUE.exec(line.value);
  const model = match?.[1];
  if (!match || !isModel(model))
    return { unreadable: [`task ${n}: the model line is "${MODEL_LINE}": - Model: ${line.value}`] };
  return { model, reason: match[2] };
}

function isModel(name: string | undefined): name is Model {
  return MODELS.some((model) => model === name);
}

function readTests(n: number, lines: readonly string[]): { entries: string[] } | Unreadable {
  const tests = readList(n, lines, 'Tests');
  if ('unreadable' in tests) return tests;
  const saysNone = tests.entries.length === 1 && tests.entries[0] === NO_TESTS;
  return saysNone ? { entries: [] } : tests;
}

function readList(n: number, lines: readonly string[], key: ListKey): { entries: string[] } | Unreadable {
  const line = readFixedLine(n, lines, key);
  if ('unreadable' in line) return line;
  const written = line.value.split(',').map((entry) => entry.trim());
  const entries = key === 'Criteria' ? written : written.map(repoPath);
  const problems = [
    ...emptyEntryProblems(written),
    ...(key === 'Criteria' ? [] : markupProblems(written)),
    ...repeatProblems(entries),
  ];
  return problems.length === 0
    ? { entries }
    : { unreadable: problems.map((problem) => `task ${n}: "- ${key}:" ${problem}`) };
}

function emptyEntryProblems(entries: readonly string[]): string[] {
  return entries.includes('') ? ['is a comma-separated list with no empty entry'] : [];
}

function markupProblems(entries: readonly string[]): string[] {
  return entries.filter((entry) => MARKUP.test(entry)).map((entry) => `takes plain paths, not markup: ${entry}`);
}

function repeatProblems(entries: readonly string[]): string[] {
  const repeated = entries.filter((entry, index) => entry !== '' && entries.indexOf(entry) !== index);
  return [...new Set(repeated)].map((entry) => `lists ${entry} twice`);
}

function readFixedLine(n: number, lines: readonly string[], key: FixedKey): { value: string } | Unreadable {
  const start = `- ${key}:`;
  const [found, second] = lines.filter((line) => line.startsWith(start));
  if (found === undefined) return { unreadable: [`task ${n} has no "${start}" line`] };
  if (second !== undefined) return { unreadable: [`task ${n} has two "${start}" lines`] };
  return { value: found.slice(start.length).trim() };
}

function noTestsProblems(tasks: readonly PlanTask[], cardType: CardType): string[] {
  if (cardType === 'chore' || tasks.some(hasTests)) return [];
  return [`no task names a test file: only on a chore may every task have "${NO_TESTS_LINE}"`];
}

function designProblems(tasks: readonly PlanTask[], designFiles: readonly string[] | null): string[] {
  return filesOutsideDesign(tasks, designFiles).map(({ n, file }) => `task ${n}: ${file} is not in the design`);
}

function filesOutsideDesign(
  tasks: readonly PlanTask[],
  designFiles: readonly string[] | null,
): { n: number; file: string }[] {
  return tasks.flatMap(({ n, files }) =>
    files.filter((file) => fileOutsideDesign([file], designFiles) !== undefined).map((file) => ({ n, file })),
  );
}

function unknownCriterionProblems(tasks: readonly PlanTask[], onCard: readonly string[]): string[] {
  return tasks.flatMap(({ n, criteria }) =>
    criteria.filter((id) => !onCard.includes(id)).map((id) => `task ${n}: ${id} is not a criterion on the card`),
  );
}

function coverageProblems(tasks: readonly PlanTask[], mustCover: readonly string[]): string[] {
  const covered = new Set(tasks.flatMap(({ criteria }) => criteria));
  const uncovered = mustCover.filter((id) => !covered.has(id));
  return uncovered.length === 0 ? [] : [`no task covers ${uncovered.join(', ')}`];
}
