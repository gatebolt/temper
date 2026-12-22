import type { Refusal } from './types.ts';

export const QUOTE_MARKER = /^\s*(?:>\s?)+/;
export const LIST_MARKER = /^\s*(?:(?:[-*+]|\d+[.)])\s+)+/;

// Stands for a removed block, keeping apart the text around it.
export const FENCE_PLACEHOLDER = '```';

// A backtick later on the line makes it inline code, not a fence.
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})(.*)$/;

type Fence = { marks: string; line: number; quoted: boolean };

export function withoutFencedBlocks(lines: readonly string[]): string[] | Refusal {
  const kept: string[] = [];
  let open: Fence | null = null;
  for (const [index, line] of lines.entries()) {
    if (open?.quoted && !QUOTE_MARKER.test(line)) open = null;
    if (open !== null) {
      if (closes(line, open)) open = null;
      continue;
    }
    const marks = FENCE.exec(line.replace(QUOTE_MARKER, '').replace(LIST_MARKER, ''))?.[1];
    if (marks === undefined) kept.push(line);
    else {
      open = { marks, line: index + 1, quoted: QUOTE_MARKER.test(line) };
      kept.push(line.slice(0, line.indexOf(marks)) + FENCE_PLACEHOLDER);
    }
  }
  return open === null || open.quoted
    ? kept
    : { refused: `the code block opened on line ${open.line} is never closed` };
}

function closes(line: string, open: Fence): boolean {
  const [, marks, rest] = FENCE.exec(open.quoted ? line.replace(QUOTE_MARKER, '') : line) ?? [];
  return marks !== undefined && marks.startsWith(open.marks) && rest.trim() === '';
}
