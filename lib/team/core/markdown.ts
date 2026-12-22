import type { Refusal } from './types.ts';

export const LIST_MARKER = /^\s*(?:(?:[-*+]|\d+[.)])\s+)+/;

// A backtick later on the line makes it inline code, not a fence.
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})(.*)$/;

type Fence = { marks: string; line: number };

export function withoutFencedBlocks(lines: readonly string[]): string[] | Refusal {
  const kept: string[] = [];
  let open: Fence | null = null;
  for (const [index, line] of lines.entries()) {
    if (open !== null) {
      if (closes(line, open)) open = null;
      continue;
    }
    const marks = FENCE.exec(line.replace(LIST_MARKER, ''))?.[1];
    if (marks === undefined) kept.push(line);
    else {
      open = { marks, line: index + 1 };
      // Keeps the text before the block apart from the text after it.
      kept.push('');
    }
  }
  return open === null ? kept : { refused: `the code block opened on line ${open.line} is never closed` };
}

function closes(line: string, open: Fence): boolean {
  const [, marks, rest] = FENCE.exec(line) ?? [];
  return marks !== undefined && marks.startsWith(open.marks) && rest.trim() === '';
}
