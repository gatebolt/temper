// One row of a Markdown table, in which a `|` inside a cell is written `\|`.
import { oneLine } from '../../../watch/text.ts';

const CELL_END = /(?<!\\)\|/;

export function rowOf(cells: readonly string[]): string {
  return `| ${cells.map((cell) => oneLine(cell).replaceAll('|', '\\|')).join(' | ')} |`;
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
