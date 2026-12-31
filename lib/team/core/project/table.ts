// One row of a Markdown table, in which a `|` inside a cell is written `\|`.
import { oneLine } from '../../../watch/text.ts';

const CELL_END = /(?<!\\)\|/;
// Each of them ends a line for a pattern with `^`, `$` or `.` in it.
const OTHER_LINE_ENDS = /[\r\u2028\u2029]/g;

export function onOneLine(text: string): string {
  return oneLine(text.replace(OTHER_LINE_ENDS, '\n'));
}

export function escapedCell(text: string): string {
  return onOneLine(text).replaceAll('|', '\\|');
}

export function rowOf(cells: readonly string[]): string {
  return `| ${cells.map(escapedCell).join(' | ')} |`;
}

export function tableStart(columns: readonly string[]): [names: string, separator: string] {
  return [rowOf(columns), `|${'---|'.repeat(columns.length)}`];
}

export function cellsOf(row: string): string[] {
  const cells = row
    .slice(1)
    .split(CELL_END)
    .map((cell) => cell.trim().replaceAll('\\|', '|'));
  return cells.at(-1) === '' ? cells.slice(0, -1) : cells;
}
