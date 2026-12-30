import { DASH, repoPath } from './line-format.ts';
import { fencedText, LIST_MARKER } from './markdown.ts';
import { DOC_FILES, isDocFile } from './paths.ts';
import { isMeantAsTaskHeading } from './task-heading.ts';
import type { DocsCriterion, Refusal, TextFormat } from './types.ts';

export type DocsSection = { docsCriteria: DocsCriterion[]; problems: string[] };

export const DOCS_SECTION = '## For the Tech writer';
// No comma in the file, so that two files on one line are not read as one.
export const DOCS_CRITERION: TextFormat = {
  shape: '<criterion> — <doc file> — <what>',
  pattern: new RegExp(`^(C\\d+) +${DASH} +(\\S[^,]*?) +${DASH} +(\\S.*)$`),
};
const ITEM_START = '- ';
const EXAMPLE: DocsCriterion = {
  id: 'C3',
  file: 'README.md',
  what: 'explain how to export to CSV, with an example',
};
export const PLAN_DOCS_RULE = [
  'When only docs can meet a criterion, give it to the Tech writer: put it above the first task, under this heading, with one line for each file:',
  fencedText(`${DOCS_SECTION}\n\n${ITEM_START}${docsCriterionLine(EXAMPLE)}`),
  'A criterion that needs any code goes to a task. Never give one to both. Leave the section out when there is no such criterion.',
].join('\n\n');
export const NO_NEW_DOCS_CRITERION_RULE =
  'Give the Tech writer no new criterion either: leave the plan as it is, and put the work in your answer.';
const HEADING = /^ {0,3}#{1,6}(?: |$)/;
const MEANT_AS_DOCS_SECTION = /^ *(?:#|\*\*|__)(?:#|\*\*|__| )*for the tech writer[\W_]*$/i;
const MARKUP = /[`*]/;

export function docsCriterionLine({ id, file, what }: DocsCriterion): string {
  return `${id} — ${file} — ${what}`;
}

export function readDocsCriterion(item: string): DocsCriterion | Refusal {
  const match = DOCS_CRITERION.pattern.exec(item);
  if (match === null) return notALine(`${ITEM_START}${item}`);
  const [, id, written, what] = match;
  if (MARKUP.test(written)) {
    return { refused: `for the Tech writer: ${id} takes a plain path, not markup: ${written}` };
  }
  const file = repoPath(written);
  if (!isDocFile(file)) return { refused: `${id}: ${file} is not a doc, which is ${DOC_FILES}: give ${id} to a task` };
  return { id, file, what };
}

// `lines` have no code blocks and no comments. What can be read is given beside the problems, as an accepted plan is
// read whatever is wrong with its section.
export function readDocsSection(lines: readonly string[]): DocsSection {
  const items = itemsInSection(lines);
  const read = items.map(readItem);
  const written = read.flatMap((criterion) => ('refused' in criterion ? [] : [criterion]));
  const docsCriteria = written.filter((criterion, index) => written.findIndex(isSameAs(criterion)) === index);
  const repeated = docsCriteria.filter((criterion) => written.filter(isSameAs(criterion)).length > 1);
  return {
    docsCriteria,
    problems: [
      ...headingProblems(lines, items.length > 0),
      ...read.flatMap((criterion) => ('refused' in criterion ? [criterion.refused] : [])),
      ...repeated.map(({ id, file }) => `for the Tech writer: ${id} — ${file} is there twice`),
    ],
  };
}

export function isSameAs({ id, file }: DocsCriterion): (other: DocsCriterion) => boolean {
  return (other) => other.id === id && other.file === file;
}

// Each once, as a criterion has a line for each file.
export function idsOf(docsCriteria: readonly DocsCriterion[]): string[] {
  return [...new Set(docsCriteria.map(({ id }) => id))];
}

function itemsInSection(lines: readonly string[]): string[] {
  const items: string[] = [];
  let isInSection = false;
  for (const line of lines) {
    if (isAnyHeading(line)) isInSection = line === DOCS_SECTION;
    else if (isInSection && LIST_MARKER.test(line)) items.push(line);
  }
  return items;
}

function isAnyHeading(line: string): boolean {
  return HEADING.test(line) || isMeantAsTaskHeading(line) || MEANT_AS_DOCS_SECTION.test(line);
}

function readItem(line: string): DocsCriterion | Refusal {
  return line.startsWith(ITEM_START) ? readDocsCriterion(line.slice(ITEM_START.length).trim()) : notALine(line);
}

function notALine(line: string): Refusal {
  return { refused: `a line for the Tech writer is "${ITEM_START}${DOCS_CRITERION.shape}": ${line}` };
}

function headingProblems(lines: readonly string[], hasItems: boolean): string[] {
  const misnamed = lines
    .filter((line) => MEANT_AS_DOCS_SECTION.test(line) && line !== DOCS_SECTION)
    .map((line) => `the heading for the Tech writer's criteria is "${DOCS_SECTION}": ${line}`);
  const first = lines.indexOf(DOCS_SECTION);
  if (first === -1) return misnamed;
  return [
    ...misnamed,
    ...(lines.slice(0, first).some(isMeantAsTaskHeading) ? [`"${DOCS_SECTION}" goes above the first task`] : []),
    ...(lines.includes(DOCS_SECTION, first + 1) ? [`"${DOCS_SECTION}" is there twice`] : []),
    ...(hasItems ? [] : [`"${DOCS_SECTION}" has no line: write one, or leave the section out`]),
  ];
}
