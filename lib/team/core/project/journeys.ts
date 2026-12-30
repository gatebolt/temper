// The tests on a QA card, as the user writes them.
import { FENCE_PLACEHOLDER, sectionsUnder } from '../markdown.ts';
import type { Refusal } from '../types.ts';

export type Step = { id: string; do: string; expect: string };
export type Journey = { id: string; title: string; cards: string[]; start: string; steps: Step[] };

export const JOURNEYS_HEADING = '## Journeys';
export const JOURNEYS_EXAMPLE = [
  JOURNEYS_HEADING,
  '',
  '### J1: A click is counted',
  '',
  'Cards: KAN-11, KAN-12, KAN-13',
  'Start: the app is running, with no links in it',
  '',
  '| Step | Do                                    | Expect                 |',
  '|------|---------------------------------------|------------------------|',
  '| 1    | Run `linkctl add https://example.com` | It prints a short code |',
  '| 2    | Open the short link in a browser      | example.com opens      |',
  '| 3    | Run `linkctl stats <code>`            | It prints `clicks: 1`  |',
].join('\n');

const COLUMN_NAMES = ['Step', 'Do', 'Expect'];
const HEADER_ROW = `| ${COLUMN_NAMES.join(' | ')} |`;
const CARDS = 'Cards:';
const START = 'Start:';
const TITLE_LINE = /^###(?!#)/;
const NUMBERED_TITLE = /^### (J\d+): +(.+)$/;
const TICKET = /^[A-Z0-9]+(?:-[A-Z0-9]+)*-\d+$/;
// Kaneo's editor can end a line with a `\`, to keep the next one below it.
const LINE_END = /[\s\\]+$/;
const CELL_END = /(?<!\\)\|/;
const SEPARATOR_CELL = /^:?-+:?$/;

export function journeysOf(description: string): Journey[] | Refusal {
  const sections = sectionsUnder(JOURNEYS_HEADING, description);
  if ('refused' in sections) return sections;
  if (sections.length === 0) return { refused: `the card has no "${JOURNEYS_HEADING}" section` };
  const lines = sections.flat().map((line) => line.replace(LINE_END, '').trimStart());
  const starts = lines.flatMap((line, index) => (TITLE_LINE.test(line) ? [index] : []));
  if (starts.length === 0) return { refused: `the "${JOURNEYS_HEADING}" section has no "### J1: <title>" line` };
  const journeys: Journey[] = [];
  for (const [index, start] of starts.entries()) {
    const journey = readJourney(`J${index + 1}`, lines[start], lines.slice(start + 1, starts[index + 1]));
    if ('refused' in journey) return journey;
    journeys.push(journey);
  }
  return journeys;
}

// Without the section there are none. A description that can't be read may have them.
export function mayHaveJourneys(description: string): boolean {
  const sections = sectionsUnder(JOURNEYS_HEADING, description);
  return 'refused' in sections || sections.length > 0;
}

function readJourney(id: string, titleLine: string, lines: readonly string[]): Journey | Refusal {
  const [, writtenId, title] = NUMBERED_TITLE.exec(titleLine) ?? [];
  if (writtenId !== id) {
    return {
      refused: `the tests are numbered in order from J1: expected "### ${id}: <title>", got "${titleLine}"`,
    };
  }
  const stray = strayLineIn(lines);
  if (stray === FENCE_PLACEHOLDER) {
    return { refused: `${id} has a code block, and a test has only its lines and its table` };
  }
  if (stray !== undefined) return { refused: `${id} has a line that is not part of a test: "${stray}"` };
  const cards = readCards(id, lines);
  if ('refused' in cards) return cards;
  const start = textAfter(START, lines);
  if (!start) return { refused: `${id} has no "${START} <what is there before step 1>" line` };
  const steps = readSteps(id, lines.filter(isRow));
  return 'refused' in steps ? steps : { id, title, cards, start, steps };
}

function strayLineIn(lines: readonly string[]): string | undefined {
  const withoutPlace = lines.filter((line) => line !== '' && !isRow(line) && !isCards(line) && !isStart(line));
  const givenAgain = [isCards, isStart].flatMap((isKind) => lines.filter(isKind).slice(1));
  return [...withoutPlace, ...givenAgain].at(0);
}

const isRow = (line: string): boolean => line.startsWith('|');
const isCards = (line: string): boolean => line.startsWith(CARDS);
const isStart = (line: string): boolean => line.startsWith(START);

function textAfter(name: string, lines: readonly string[]): string | undefined {
  return lines
    .find((line) => line.startsWith(name))
    ?.slice(name.length)
    .trim();
}

function readCards(id: string, lines: readonly string[]): string[] | Refusal {
  const names = textAfter(CARDS, lines);
  if (names === undefined) return { refused: `${id} has no "${CARDS} <ticket>, <ticket>" line` };
  const tickets = names.split(',').map((name) => name.trim().toUpperCase());
  if (tickets.every((ticket) => TICKET.test(ticket))) return tickets;
  const example = `"${CARDS} KAN-11, KAN-12"`;
  return {
    refused: `a "${CARDS}" line names tickets with commas between them, such as ${example}: got "${lines.find(isCards)}"`,
  };
}

function readSteps(id: string, [header, ...rows]: readonly string[]): Step[] | Refusal {
  if (header === undefined || cellsOf(header).join() !== COLUMN_NAMES.join()) {
    return { refused: `${id} has no table that starts with "${HEADER_ROW}"` };
  }
  const hasSeparator = rows.length > 0 && cellsOf(rows[0]).every((cell) => SEPARATOR_CELL.test(cell));
  const written = rows.slice(hasSeparator ? 1 : 0).filter((row) => cellsOf(row).some((cell) => cell !== ''));
  if (written.length === 0) return { refused: `${id} has no steps in its table` };
  const steps: Step[] = [];
  for (const [index, row] of written.entries()) {
    const step = readStep(id, index + 1, row);
    if ('refused' in step) return step;
    steps.push(step);
  }
  return steps;
}

function readStep(id: string, number: number, row: string): Step | Refusal {
  const cells = cellsOf(row);
  if (cells.length !== COLUMN_NAMES.length) {
    return { refused: `a step has three cells, and a "|" inside a cell is written "\\|": got "${row}"` };
  }
  if (cells[0] !== String(number)) {
    return {
      refused: `the steps under ${id} are numbered in order from 1: expected step ${number}, got "${row}"`,
    };
  }
  const empty = cells.indexOf('');
  if (empty !== -1) {
    return { refused: `step ${number} under ${id} has nothing under "${COLUMN_NAMES[empty]}": "${row}"` };
  }
  return { id: `${id}.${number}`, do: cells[1], expect: cells[2] };
}

function cellsOf(row: string): string[] {
  const cells = row
    .slice(1)
    .split(CELL_END)
    .map((cell) => cell.trim().replaceAll('\\|', '|'));
  return cells.at(-1) === '' ? cells.slice(0, -1) : cells;
}
