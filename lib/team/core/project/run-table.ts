// The comment of one run of a QA card, which temper writes and reads back. Every text of a run is redacted already.
import type { Comment } from '../../../board.ts';
import { itemsOf } from '../handoff-lines.ts';
import { fileName } from '../paths.ts';
import { qaLines } from '../qa-lines.ts';
import { screenshotsOf, whyDocsFailed } from '../roles/qa.ts';
import { dayAndTime } from '../ticket/date-and-time.ts';
import type { DoneHandoff } from '../types.ts';
import type { Journey } from './journeys.ts';
import { cellsOf, escapedCell, onOneLine, rowOf, tableStart } from './table.ts';

export type TestResult = {
  id: string;
  title: string;
  failedAt: string | null; // null: it passed, or it is the row of the docs
  expected: string;
  saw: string;
  ticket: string | null;
};
export type Run = {
  n: number;
  result: 'passed' | 'failed';
  tests: TestResult[];
  commit: string;
  at: string;
  screenshots: string[];
};
export type PlacedRun = Run & { commentIds: string[]; writtenAt: number }; // the time of its last part
type RunFacts = { n: number; commit: string; at: number };
type Part = Pick<Run, 'n' | 'result'> & { part: number; parts: number; comment: Comment };
type PartText = { tests: TestResult[]; end: string[] }; // `end`: the lines below the table
type End = Pick<Run, 'commit' | 'at' | 'screenshots'>;

// Stands in the table only when the docs failed.
export const DOCS_ROW = 'docs';
const DOCS_TITLE = 'The docs';
const COLUMNS = ['Test', 'Result', 'Failed at', 'Expected', 'Saw', 'Bug card'];
const TABLE_START = tableStart(COLUMNS);
const LONGEST_CELL = 300;
const LONGEST_LIST = 1_500;
// Kept free in a part for each failed row, as the link to its ticket comes later. A `|` in it counts as two characters.
export const ROOM_FOR_TICKET = 600;
// Kept free in every part for what stands below the table: two lists and the words around them. What stands there can
// differ each time that the run is written, and must not move a row to another part.
const ROOM_FOR_END = 2 * LONGEST_LIST + 400;
// Has room for the number of the ticket, which is read back.
const SHORTEST_TITLE = 50;
const ELLIPSIS = '…';
const SHORT_COMMIT = 7;
const NO_SCREENSHOTS = 'none';

const HEADING =
  /^\S+ temper:\s*## Run (?<n>\d+): (?<result>passed|failed)(?: \(part (?<part>\d+) of (?<parts>\d+)\))?[ \t]*(?:\n|$)/;
const NAMED_TEST = /^(?<id>(?:\S+\.)?J\d+): (?<title>.+)$/;
const TICKET = /^\[?([A-Z0-9-]+-\d+)\b/;
const LINK = /^\[(?<title>.*)\](?<address>\(\S+\))$/;
const TESTED = /^Tested: commit (?<commit>\S+), (?<at>.+)$/;
const SCREENSHOTS = /^Screenshots: (?<names>.+)$/;
const CHANGED = /^Changed on the card since this run began: .+ as they are now$/;
const AND_MORE = /^and \d+ more$/;

export function runOf(report: DoneHandoff, tests: readonly Journey[], { n, commit, at }: RunFacts): Run {
  const whyDocs = whyDocsFailed(report);
  const docs = whyDocs === null ? [] : [{ ...passed(DOCS_ROW, DOCS_TITLE), saw: whyDocs }];
  const sawAtFailedStep = failedSteps(report);
  const results = [...tests.map((test) => resultOf(test, sawAtFailedStep)), ...docs];
  return {
    n,
    result: results.some(didFail) ? 'failed' : 'passed',
    tests: results,
    commit: commit.slice(0, SHORT_COMMIT),
    at: dayAndTime(at),
    screenshots: screenshotsOf(report).map(fileName),
  };
}

function failedSteps({ fields }: DoneHandoff): ReadonlyMap<string, string> {
  const lines = qaLines(itemsOf(fields.criteria));
  if ('refused' in lines) throw new Error(lines.refused);
  return new Map(lines.flatMap((line): [string, string][] => (line.result === 'fail' ? [[line.id, line.saw]] : [])));
}

function resultOf({ id, title, steps }: Journey, sawAtFailedStep: ReadonlyMap<string, string>): TestResult {
  for (const [index, step] of steps.entries()) {
    const saw = sawAtFailedStep.get(step.id);
    if (saw !== undefined)
      return { id, title, failedAt: `step ${index + 1}`, expected: step.expect, saw, ticket: null };
  }
  return passed(id, title);
}

function passed(id: string, title: string): TestResult {
  return { id, title, failedAt: null, expected: '', saw: '', ticket: null };
}

export const didFail = ({ id, failedAt }: TestResult): boolean => failedAt !== null || id === DOCS_ROW;

export function failuresIn({ tests }: Pick<Run, 'tests'>): TestResult[] {
  return tests.filter(didFail);
}

export function nameOfTest({ id, title }: Pick<TestResult, 'id' | 'title'>): string {
  return id === DOCS_ROW ? title : `${id}: ${title}`;
}

export function asCell(text: string): string {
  const characters = [...onOneLine(text)];
  return characters.length <= LONGEST_CELL
    ? characters.join('')
    : `${characters.slice(0, LONGEST_CELL).join('')}${ELLIPSIS}`;
}

// A title that the comment of a run has cut is still the same one.
export function isSameTest(one: Pick<TestResult, 'id' | 'title'>, other: Pick<TestResult, 'id' | 'title'>): boolean {
  return asCell(nameOfTest(one)) === asCell(nameOfTest(other));
}

// `room`: the characters that one comment has for the text. `changed`: the tests that the user edited since the run began.
export function runComments(run: Run, room: number, changed: readonly string[] = []): string[] {
  const most = run.tests.length;
  const roomForRows = room - partText(headingOf(run, most, most), []).length - ROOM_FOR_END;
  const parts = inParts(run.tests, roomForRows);
  return parts.map((tests, index) => {
    const isLast = index === parts.length - 1;
    const end = isLast ? ['', ...endOf(run, changed)] : [];
    return partText(headingOf(run, index + 1, parts.length), [...tests.map(rowOfTest), ...end]);
  });
}

export function headingOf({ n, result }: Pick<Run, 'n' | 'result'>, part: number, parts: number): string {
  return `## Run ${n}: ${result}${parts === 1 ? '' : ` (part ${part} of ${parts})`}`;
}

// The empty line keeps the heading apart from the mark that starts each comment of temper.
function partText(heading: string, lines: readonly string[]): string {
  return ['', heading, '', ...TABLE_START, ...lines].join('\n');
}

function inParts(tests: readonly TestResult[], room: number): TestResult[][] {
  const parts: TestResult[][] = [];
  let left = 0;
  for (const test of tests) {
    const size = roomFor(test);
    const current = parts.at(-1);
    if (current === undefined || size > left) {
      parts.push([test]);
      left = room - size;
    } else {
      current.push(test);
      left -= size;
    }
  }
  return parts;
}

// The same with a ticket and without, so that a run keeps its parts once its tickets are there.
function roomFor(test: TestResult): number {
  const row = `\n${rowOfTest({ ...test, ticket: null })}`;
  return row.length + (didFail(test) ? ROOM_FOR_TICKET : 0);
}

function rowOfTest(test: TestResult): string {
  const cells = [nameOfTest(test), didFail(test) ? 'fail' : 'pass', test.failedAt ?? '', test.expected, test.saw];
  return rowOf([...cells.map(asCell), ticketCell(test.ticket ?? '')]);
}

// A link is cut in its title, so that it still leads to the ticket.
function ticketCell(ticket: string): string {
  const whole = onOneLine(ticket);
  if (escapedCell(whole).length <= ROOM_FOR_TICKET) return whole;
  const { title, address = '' } = LINK.exec(whole)?.groups ?? {};
  const roomForTitle = ROOM_FOR_TICKET - escapedCell(`[]${address}`).length;
  if (title === undefined || roomForTitle < SHORTEST_TITLE) return cutEscaped(whole, ROOM_FOR_TICKET);
  return `[${cutEscaped(title, roomForTitle)}]${address}`;
}

// `links`: by the id of the test. Only the last cell of their rows changes, so what stands around the table stays.
export function withTickets(text: string, links: ReadonlyMap<string, string>): string {
  return text
    .split('\n')
    .map((line) => {
      const link = links.get(testIn(line)?.id ?? '');
      return link === undefined ? line : rowOf([...cellsOf(line).slice(0, -1), ticketCell(link)]);
    })
    .join('\n');
}

function cutEscaped(text: string, longest: number): string {
  let cut = '';
  let length = ELLIPSIS.length;
  for (const character of text) {
    length += character === '|' ? '\\|'.length : character.length;
    if (length > longest) return `${cut}${ELLIPSIS}`;
    cut += character;
  }
  return cut;
}

function endOf({ commit, at, screenshots }: Run, changed: readonly string[]): string[] {
  const names = screenshots.length === 0 ? NO_SCREENSHOTS : listed(screenshots);
  const lines = [`Tested: commit ${commit}, ${at}`, `Screenshots: ${names}`];
  if (changed.length === 0) return lines;
  const what = `Changed on the card since this run began: ${listed(changed)}.`;
  return [...lines, `${what} This run tested them as they were. Move this card to Ready to test them as they are now`];
}

function listed(names: readonly string[]): string {
  const shown: string[] = [];
  let length = 0;
  for (const name of names.map(onOneLine)) {
    length += name.length + ', '.length;
    if (length > LONGEST_LIST) return [...shown, `and ${names.length - shown.length} more`].join(', ');
    shown.push(name);
  }
  return shown.join(', ');
}

export function runsIn(comments: readonly Comment[], botId: string): PlacedRun[] {
  const parts = partsIn(comments, botId);
  const numbers = [...new Set(parts.map(({ n }) => n))].sort((a, b) => a - b);
  return numbers.flatMap((n) => wholeRun(parts.filter((part) => part.n === n)) ?? []);
}

export function nextRunNumber(comments: readonly Comment[], botId: string): number {
  return Math.max(0, ...partsIn(comments, botId).map(({ n }) => n)) + 1;
}

// Which parts of that run have a comment, counted from 1.
export function partsWritten(comments: readonly Comment[], botId: string, run: number): number[] {
  return partsIn(comments, botId).flatMap(({ n, part }) => (n === run ? [part] : []));
}

function partsIn(comments: readonly Comment[], botId: string): Part[] {
  return comments.flatMap((comment) => (comment.userId === botId ? (partOf(comment) ?? []) : []));
}

function partOf(comment: Comment): Part | null {
  const heading = HEADING.exec(comment.content)?.groups;
  if (heading === undefined) return null;
  const { n, result, part = '1', parts = '1' } = heading;
  return {
    n: Number(n),
    result: result === 'passed' ? 'passed' : 'failed',
    part: Number(part),
    parts: Number(parts),
    comment,
  };
}

// Null while a part is missing, or was cut.
function wholeRun(found: readonly Part[]): PlacedRun | null {
  const [{ n, result, parts }] = found;
  const ordered = Array.from({ length: parts }, (_, index) => found.find(({ part }) => part === index + 1));
  const comments = ordered.flatMap((part) => part?.comment ?? []);
  const texts = comments.flatMap(({ content }) => readPart(content) ?? []);
  const last = texts.at(-1);
  if (last === undefined || texts.length < parts) return null;
  const end = readEnd(last.end);
  if (end === null || texts.slice(0, -1).some((text) => text.end.length > 0)) return null;
  return {
    n,
    result,
    tests: texts.flatMap(({ tests }) => tests),
    ...end,
    commentIds: comments.map(({ id }) => id),
    writtenAt: Math.max(...comments.map(({ createdAt }) => Date.parse(createdAt ?? '') || 0)),
  };
}

function readPart(content: string): PartText | null {
  const lines = content
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const isRow = (line: string): boolean => line.startsWith('|');
  const rows = lines.filter(isRow).slice(TABLE_START.length);
  const tests = rows.map(testIn).filter((test) => test !== null);
  if (rows.length === 0 || tests.length < rows.length) return null;
  return { tests, end: lines.slice(lines.findLastIndex(isRow) + 1) };
}

// Null when a line is missing or is not as temper writes it, as in a comment that was cut.
function readEnd([testedLine = '', screenshotsLine = '', ...others]: readonly string[]): End | null {
  const tested = TESTED.exec(testedLine)?.groups;
  const screenshots = SCREENSHOTS.exec(screenshotsLine)?.groups;
  const isAsWritten = others.length === 0 || (others.length === 1 && CHANGED.test(others[0]));
  if (tested === undefined || screenshots === undefined || !isAsWritten) return null;
  return { commit: tested.commit, at: tested.at, screenshots: namesIn(screenshots.names) };
}

function testIn(row: string): TestResult | null {
  const cells = cellsOf(row);
  if (cells.length !== COLUMNS.length) return null;
  const [name, , failedAt, expected, saw, ticket] = cells;
  const named = name === DOCS_TITLE ? { id: DOCS_ROW, title: DOCS_TITLE } : NAMED_TEST.exec(name)?.groups;
  if (named === undefined) return null;
  const { id, title } = named;
  return {
    id,
    title,
    failedAt: failedAt === '' ? null : failedAt,
    expected,
    saw,
    ticket: TICKET.exec(ticket)?.[1] ?? null,
  };
}

function namesIn(list: string): string[] {
  return list === NO_SCREENSHOTS ? [] : list.split(', ').filter((name) => !AND_MORE.test(name));
}
