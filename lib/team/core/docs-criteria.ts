import { DASH, repoPath } from './line-format.ts';
import { fencedText, isFencedBlock, linesInFencedBlocks, LIST_MARKER } from './markdown.ts';
import { DOC_FILES, isDocFile, isPathInRepo } from './paths.ts';
import { isMeantAsTaskHeading } from './task-heading.ts';
import type { DocsCriterion, Refusal, TextFormat } from './types.ts';

// `refusedIds` are the criteria that its refused lines name.
export type DocsSection = { docsCriteria: DocsCriterion[]; problems: string[]; refusedIds: string[] };

export const DOCS_SECTION = '## For the Tech writer';
export const DOCS_CRITERION: TextFormat = {
  shape: '<criterion> — <doc file> — <what>',
  pattern: new RegExp(`^(C\\d+) +${DASH} +(\\S.*?) +${DASH} +(\\S.*)$`),
};
const ITEM_START = '- ';
const IN_CODE_BLOCK = `lines in a code block are not read: write "${DOCS_SECTION}" and its lines without the fence`;
const EXAMPLE: DocsCriterion = {
  id: 'C3',
  file: 'README.md',
  what: 'explain how to export to CSV, with an example',
};
export const PLAN_DOCS_RULE = [
  'When only docs can meet a criterion, give it to the Tech writer: put it above the first task, under this heading, with one line for each file. Write it without the fence, and nothing else in the section:',
  fencedText(`${DOCS_SECTION}\n\n${ITEM_START}${docsCriterionLine(EXAMPLE)}`),
  `A doc here is ${DOC_FILES}, written as one plain path without spaces. A criterion that needs any code or other file goes to a task, also when that file is only text. Never give one to both. Leave the section out when there is no such criterion.`,
].join('\n\n');
export const NO_NEW_DOCS_CRITERION_RULE =
  'Give the Tech writer no new criterion or file either: leave the plan as it is, and put the work in your answer.';
const DOCS_ANSWERS_RULE = [
  'Give each of them at least one line under criteria: the criterion, the doc that meets it, and where in that doc.',
  'The doc may be one that you did not change, when it met the criterion already.',
  'Leave a criterion out only beside a blocking finding for the code problem that keeps you from meeting it.',
].join(' ');
const SAME_OR_HIGHER_HEADING = /^ {0,3}#{1,2}(?: |$)/;
const MEANT_AS_DOCS_SECTION = /^ *(?:#|\*\*|__)(?:#|\*\*|__| )*for the tech writer[\W_]*$/i;
// Underscores, brackets and quotes can be in a real name, so they are markup only round the whole path.
const MARKUP = /[`*]|^_.*_$|^\[.*[\])]$|^<.*>$|^(["']).*\1$/;
const SEVERAL_PATHS = /[\s,;]/;
const FOLDER = /\/$|^(?:docs|examples)$/;
const HORIZONTAL_RULE = /^ *([-*_])(?: *\1){2,}$/;
const CRITERION_ID = /\bC\d+\b/g;
const INDENTED = /^\s+\S/;
const STARTS_WITH_CRITERION = new RegExp(`^C\\d+ +${DASH}`);

// Empty when the Tech writer has none.
export function docsAnswersRule(docsCriteria: readonly DocsCriterion[]): string {
  if (docsCriteria.length === 0) return '';
  return `The plan gives you these criteria: ${idsOf(docsCriteria).join(', ')}. ${DOCS_ANSWERS_RULE}`;
}

export function docsCriterionLine({ id, file, what }: DocsCriterion): string {
  return `${id} — ${file} — ${what}`;
}

export function readDocsCriterion(item: string): DocsCriterion | Refusal {
  const criterion = writtenDocsCriterion(item);
  if (criterion === null) return notALine(`${ITEM_START}${item}`);
  const { id, file } = criterion;
  const problem = docsPathProblem(file);
  if (problem !== null) return { refused: `for the Tech writer: ${id} takes ${problem}: ${file}` };
  if (!isDocFile(file))
    return { refused: `${id}: ${file} is not a doc, which is ${DOC_FILES}: the section is for docs only` };
  return criterion;
}

// As it is written, whatever is wrong with its file. Null when the line has another shape.
export function writtenDocsCriterion(item: string): DocsCriterion | null {
  const match = DOCS_CRITERION.pattern.exec(item);
  if (match === null) return null;
  const [, id, path, what] = match;
  return { id, file: repoPath(path), what };
}

// The end of "<criterion> takes …".
export function docsPathProblem(file: string): string | null {
  if (MARKUP.test(file)) return 'a plain path, not markup';
  if (SEVERAL_PATHS.test(file)) return 'one path without spaces, and a line of its own for each file';
  if (FOLDER.test(file)) return 'a file, not a folder';
  return isPathInRepo(file) ? null : 'a path from the root of the repo, such as docs/export.md';
}

// `lines` are the plan without code blocks and comments. An older plan can have text that only looks like the section, so
// this gives what can be read, whatever is wrong with the rest.
export function acceptedDocsCriteria(lines: readonly string[]): DocsCriterion[] {
  const read = linesUnder(lines, (line) => line === DOCS_SECTION).map(readLine);
  return eachOnce(read.flatMap((criterion) => ('refused' in criterion ? [] : [criterion])));
}

// `markdownLines` are the whole plan, to find what a code block hides. The lines under a badly written heading are read
// too, so that all their problems are said at once.
export function readDocsSection(lines: readonly string[], markdownLines: readonly string[]): DocsSection {
  const inSection = linesUnder(lines, (line) => MEANT_AS_DOCS_SECTION.test(line));
  const read = inSection.filter((line) => !isFencedBlock(line)).map((line) => ({ line, criterion: readLine(line) }));
  const written = read.flatMap(({ criterion }) => ('refused' in criterion ? [] : [criterion]));
  const refused = read.flatMap(({ line, criterion }) => ('refused' in criterion ? [{ line, ...criterion }] : []));
  const docsCriteria = eachOnce(written);
  const repeated = docsCriteria.filter((criterion) => written.filter(isSameAs(criterion)).length > 1);
  const inBlocks = linesInFencedBlocks(aboveFirstTask(markdownLines));
  // The rules show the section in a code block, and a copy of that hides it whole.
  const isHidden = !lines.includes(DOCS_SECTION) && inBlocks.some((line) => line.trim() === DOCS_SECTION);
  const hasCodeBlock = isHidden || inSection.some(isFencedBlock);
  return {
    docsCriteria,
    problems: [
      ...headingProblems(lines, inSection.length > 0),
      ...(hasCodeBlock ? [IN_CODE_BLOCK] : []),
      ...refused.map((line) => line.refused),
      ...repeated.map(({ id, file }) => `for the Tech writer: ${id} — ${file} is there twice`),
    ],
    refusedIds: [...refused.map(({ line }) => line), ...(hasCodeBlock ? inBlocks : [])].flatMap(idsNamedIn),
  };
}

function eachOnce(written: readonly DocsCriterion[]): DocsCriterion[] {
  return written.filter((criterion, index) => written.findIndex(isSameAs(criterion)) === index);
}

function idsNamedIn(line: string): string[] {
  const criterion = writtenDocsCriterion(line.trim().replace(LIST_MARKER, ''));
  return criterion === null ? (line.match(CRITERION_ID) ?? []) : [criterion.id];
}

export function isSameAs({ id, file }: DocsCriterion): (other: DocsCriterion) => boolean {
  return (other) => other.id === id && other.file === file;
}

// Each once, as a criterion has a line for each file.
export function idsOf(docsCriteria: readonly DocsCriterion[]): string[] {
  return [...new Set(docsCriteria.map(({ id }) => id))];
}

function aboveFirstTask(lines: readonly string[]): readonly string[] {
  const firstTask = lines.findIndex(isMeantAsTaskHeading);
  return firstTask === -1 ? lines : lines.slice(0, firstTask);
}

// An indented line goes on with the line right above it.
function linesUnder(lines: readonly string[], isHeading: (line: string) => boolean): string[] {
  const inSection: string[] = [];
  let isInSection = false;
  let canGoOn = false;
  for (const line of lines) {
    if (endsSection(line)) {
      isInSection = isHeading(line);
      canGoOn = false;
    } else if (HORIZONTAL_RULE.test(line)) {
      canGoOn = false;
    } else if (isInSection) {
      if (canGoOn && goesOn(line)) inSection.push(`${inSection.pop()} ${line.trim()}`);
      else if (line !== '') inSection.push(line);
      canGoOn = line !== '' && !isFencedBlock(line);
    }
  }
  return inSection;
}

function endsSection(line: string): boolean {
  return SAME_OR_HIGHER_HEADING.test(line) || isMeantAsTaskHeading(line) || MEANT_AS_DOCS_SECTION.test(line);
}

function goesOn(line: string): boolean {
  return (
    INDENTED.test(line) && !isFencedBlock(line) && !STARTS_WITH_CRITERION.test(line.trim().replace(LIST_MARKER, ''))
  );
}

function readLine(line: string): DocsCriterion | Refusal {
  return line.startsWith(ITEM_START) ? readDocsCriterion(line.slice(ITEM_START.length).trim()) : notALine(line);
}

function notALine(line: string): Refusal {
  return { refused: `a line for the Tech writer is "${ITEM_START}${DOCS_CRITERION.shape}": ${line}` };
}

function headingProblems(lines: readonly string[], hasLines: boolean): string[] {
  const misnamed = lines
    .filter((line) => MEANT_AS_DOCS_SECTION.test(line) && line !== DOCS_SECTION)
    .map((line) => `the heading for the Tech writer's criteria is "${DOCS_SECTION}": ${line}`);
  const first = lines.indexOf(DOCS_SECTION);
  if (first === -1) return misnamed;
  return [
    ...misnamed,
    ...(aboveFirstTask(lines).length < first ? [`"${DOCS_SECTION}" goes above the first task`] : []),
    ...(lines.includes(DOCS_SECTION, first + 1) ? [`"${DOCS_SECTION}" is there twice`] : []),
    ...(hasLines ? [] : [`"${DOCS_SECTION}" has no line: write one, or leave the section out`]),
  ];
}
