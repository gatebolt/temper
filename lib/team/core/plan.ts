import { fileOutsideDesign } from './design.ts';
import { acceptedDocsCriteria, DOCS_SECTION, idsOf, readDocsSection, type DocsSection } from './docs-criteria.ts';
import { DASH, repoPath } from './line-format.ts';
import { withoutFencedBlocksOrComments } from './markdown.ts';
import { planWithoutProof, proofLineProblems, type PlanWithoutProof } from './proof-line.ts';
import { isQuestionAboutCard } from './roles/answer.ts';
import { isMeantAsTaskHeading, TASK_HEADING } from './task-heading.ts';
import type { CardType, DocsCriterion, Model, Note, Refusal, TaskRef } from './types.ts';

export type PlanTask = {
  n: number;
  name: string;
  model: Model;
  reason: string;
  files: string[];
  tests: string[];
  proof: string | null; // null: the task has no tests
  criteria: string[];
};

export type Plan = { tasks: readonly PlanTask[]; docsCriteria: readonly DocsCriterion[] };

// Problems in the Tech writer's section stop no other check.
export type WrittenPlan = Plan & { section: Pick<DocsSection, 'problems' | 'refusedIds'> };

// Tasks may name any of `criteria`, and together must cover those in `mustCover`.
export type PlanAgainst = {
  cardType: CardType;
  designFiles: string[] | null;
  criteria: readonly string[];
  mustCover: readonly string[];
  note: Note | null;
};
type Section = { n: number; name: string; lines: string[] };
type ListKey = 'Files' | 'Tests' | 'Criteria';
type FixedKey = 'Model' | 'Proof' | ListKey;
type Unreadable = { unreadable: readonly string[] };
type ReadTasks = { tasks: readonly PlanTask[] } & Unreadable;

export const MODELS: readonly Model[] = ['Haiku', 'Sonnet', 'Opus'];
const TASK_HEADING_LINE = '### Task N: <name>';
const MODEL_LINE = `- Model: ${MODELS.join('|')} — <reason>`;
export const PLAN_TASK_LINES: readonly string[] = [
  TASK_HEADING_LINE,
  MODEL_LINE,
  '- Files: <code file>, <code file>',
  '- Tests: <test file>, <test file>',
  '- Proof: <command that runs one of those test files>',
  '- Criteria: C1, C2',
];
const HEADING_SHAPE = `a task heading is "${TASK_HEADING_LINE}"`;
const MODEL_VALUE = new RegExp(`^(\\S+) +${DASH} +(\\S.*)$`);
const MARKUP = /[`*]/g;
const NONE = 'none';
const NO_TESTS_LINE = `- Tests: ${NONE}`;

export function readPlan(
  markdown: string,
  against: PlanAgainst,
  checksNeedingProgress: (plan: WrittenPlan) => readonly string[],
): Plan | { problems: readonly string[] } {
  const plan = readPlanLines(markdown);
  if ('unreadable' in plan) return { problems: plan.unreadable };
  const problems = [...planProblems(plan, against), ...checksNeedingProgress(plan)];
  const { tasks, docsCriteria } = plan;
  return problems.length > 0 ? { problems } : { tasks, docsCriteria };
}

// The card can have changed since a plan was accepted, so it is not held against the card again.
export function readAcceptedPlan(markdown: string): Plan | PlanWithoutProof | Refusal {
  const lines = linesOf(markdown);
  if ('unreadable' in lines) return refusedFor(lines.unreadable);
  const withoutProof = tasksWithoutProof(lines);
  if (withoutProof.length > 0) return planWithoutProof(withoutProof);
  const { tasks, unreadable } = readTasks(lines);
  return refusalOf(unreadable) ?? { tasks, docsCriteria: acceptedDocsCriteria(lines) };
}

function readPlanLines(markdown: string): WrittenPlan | Unreadable {
  const lines = linesOf(markdown);
  if ('unreadable' in lines) return lines;
  const { tasks, unreadable } = readTasks(lines);
  const { docsCriteria, ...section } = readDocsSection(lines, markdown.split('\n'));
  return unreadable.length > 0
    ? { unreadable: [...unreadable, ...section.problems] }
    : { tasks, docsCriteria, section };
}

function planProblems({ tasks, docsCriteria, section }: WrittenPlan, against: PlanAgainst): string[] {
  const ofTasks = tasks.flatMap(({ criteria }) => criteria);
  return [
    ...section.problems,
    ...noTestsProblems(tasks, against.cardType),
    ...proofLineProblems(tasks),
    ...designProblems(tasks, against.designFiles),
    ...unknownCriterionProblems(tasks, against.criteria),
    ...unknownDocsCriterionProblems(docsCriteria, against.criteria),
    ...coverageProblems([...ofTasks, ...idsOf(docsCriteria), ...section.refusedIds], against),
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

export function splitTaskProblems(
  before: readonly PlanTask[],
  after: readonly PlanTask[],
  { task, into }: { task: number; into: number },
): string[] {
  const added = into - 1;
  const expected = before.length + added;
  if (after.length !== expected) {
    return [`split-into is ${into}, so the plan must have ${expected} tasks, but it has ${after.length}`];
  }
  return before
    .filter(({ n, name }) => n > task && taskNumbered(n + added, after)?.name !== name)
    .map(
      ({ n, name }) =>
        `task ${n} comes after the split task, so the plan must have it as task ${n + added}, under the same name: ${name}`,
    );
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

function linesOf(markdown: string): string[] | Unreadable {
  const lines = withoutFencedBlocksOrComments(markdown.split('\n'));
  return 'refused' in lines ? { unreadable: [lines.refused] } : lines.map((line) => line.trimEnd());
}

function readTasks(lines: readonly string[]): ReadTasks {
  const sections = readSections(lines);
  if ('unreadable' in sections) return { tasks: [], ...sections };
  const read = sections.map(readTask);
  return {
    tasks: read.flatMap((task) => ('unreadable' in task ? [] : [task])),
    unreadable: [...numberingProblems(sections), ...read.flatMap(unreadableIn)],
  };
}

function tasksWithoutProof(lines: readonly string[]): number[] {
  const sections = readSections(lines);
  if ('unreadable' in sections) return [];
  return sections.filter((section) => linesWith('Proof', section.lines).length === 0).map(({ n }) => n);
}

function readSections(lines: readonly string[]): Section[] | Unreadable {
  const sections: Section[] = [];
  const badHeadings: string[] = [];
  for (const line of lines) {
    const heading = TASK_HEADING.exec(line);
    if (heading) sections.push({ n: Number(heading[1]), name: heading[2], lines: [] });
    else if (isMeantAsTaskHeading(line)) badHeadings.push(line);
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
  const proof = readProof(n, lines);
  const criteria = readList(n, lines, 'Criteria');
  if (
    'unreadable' in model ||
    'unreadable' in files ||
    'unreadable' in tests ||
    'unreadable' in proof ||
    'unreadable' in criteria
  ) {
    return { unreadable: [model, files, tests, proof, criteria].flatMap(unreadableIn) };
  }
  const taskFiles = [...new Set([...files.entries, ...tests.entries])];
  return { n, name, ...model, files: taskFiles, tests: tests.entries, ...proof, criteria: criteria.entries };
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
  const saysNone = tests.entries.length === 1 && tests.entries[0] === NONE;
  return saysNone ? { entries: [] } : tests;
}

function readProof(n: number, lines: readonly string[]): { proof: string | null } | Unreadable {
  const line = readFixedLine(n, lines, 'Proof');
  if ('unreadable' in line) return line;
  if (line.value === '') return { unreadable: [`task ${n}: "- Proof:" is empty`] };
  return { proof: line.value === NONE ? null : line.value };
}

function readList(n: number, lines: readonly string[], key: ListKey): { entries: string[] } | Unreadable {
  const line = readFixedLine(n, lines, key);
  if ('unreadable' in line) return line;
  const written = line.value.split(',').map((entry) => entry.trim());
  const marked = key === 'Criteria' ? [] : written.filter((entry) => withoutMarkup(entry) !== entry);
  const entries = key === 'Criteria' ? written : written.map((entry) => repoPath(withoutMarkup(entry)));
  const problems = [
    ...(written.includes('') ? ['is a comma-separated list with no empty entry'] : []),
    ...[...new Set(marked)].map((entry) => `takes plain paths, not markup: ${entry}`),
    ...repeatProblems(entries),
  ];
  return problems.length === 0
    ? { entries }
    : { unreadable: problems.map((problem) => `task ${n}: "- ${key}:" ${problem}`) };
}

function withoutMarkup(entry: string): string {
  return entry.replaceAll(MARKUP, '');
}

function repeatProblems(entries: readonly string[]): string[] {
  const repeated = entries.filter((entry, index) => entry !== '' && entries.indexOf(entry) !== index);
  return [...new Set(repeated)].map((entry) => `lists ${entry} twice`);
}

function readFixedLine(n: number, lines: readonly string[], key: FixedKey): { value: string } | Unreadable {
  const start = startOf(key);
  const [found, second] = linesWith(key, lines);
  if (found === undefined) return { unreadable: [`task ${n} has no "${start}" line`] };
  if (second !== undefined) return { unreadable: [`task ${n} has two "${start}" lines`] };
  return { value: found.slice(start.length).trim() };
}

const startOf = (key: FixedKey): string => `- ${key}:`;

function linesWith(key: FixedKey, lines: readonly string[]): string[] {
  return lines.filter((line) => line.startsWith(startOf(key)));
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

function unknownDocsCriterionProblems(docsCriteria: readonly DocsCriterion[], onCard: readonly string[]): string[] {
  return idsOf(docsCriteria)
    .filter((id) => !onCard.includes(id))
    .map((id) => `for the Tech writer: ${id} is not a criterion on the card`);
}

function coverageProblems(covered: readonly string[], { mustCover, note }: PlanAgainst): string[] {
  const uncovered = mustCover.filter((id) => !covered.includes(id));
  return uncovered.length === 0 ? [] : [nobodyCovers(uncovered.join(', '), note)];
}

export function nobodyCovers(what: string, note: Note | null): string {
  if (isQuestionAboutCard(note)) {
    return `nobody covers ${what}, but the question is about the whole card: keep what the plan had for it, or else put the plan back as it was, and put that work in your answer`;
  }
  return `nobody covers ${what}: name it in a task, or under "${DOCS_SECTION}" when only docs are needed`;
}
