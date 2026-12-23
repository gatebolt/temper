import { withoutFencedBlocksOrComments } from './markdown.ts';
import type { Refusal } from './types.ts';

const HEADING = '## Acceptance criteria';
const NEXT_HEADING = /^##? /;
const TOP_LEVEL_ITEM = /^ ?(?:[-*+]|\d+[.)])\s/;
const CHECKBOX = /^\s*[-*+] +\[[ xX]\]/;
const NUMBERED_CHECKBOX = /^\s*[-*+] +\[[ xX]\] +(C\d+): +\S/;

const criterionLine = (id: string) => `- [ ] ${id}: <what>`;

export function criteriaOf(description: string): string[] | Refusal {
  const lines = withoutFencedBlocksOrComments(description.split('\n').map((line) => line.trimEnd()));
  if ('refused' in lines) return lines;
  const start = lines.findIndex((line) => line.toLowerCase() === HEADING.toLowerCase());
  if (start === -1) return { refused: `the card has no "${HEADING}" section` };
  const following = lines.slice(start + 1);
  const end = following.findIndex((line) => NEXT_HEADING.test(line));
  const section = end === -1 ? following : following.slice(0, end);
  return readNumbers(section.filter((line) => TOP_LEVEL_ITEM.test(line) || CHECKBOX.test(line)));
}

function readNumbers(items: readonly string[]): string[] | Refusal {
  if (items.length === 0) return { refused: `the "${HEADING}" section has no "${criterionLine('C1')}" line` };
  const expected = items.map((_, index) => `C${index + 1}`);
  const wrong = items.findIndex((line, index) => NUMBERED_CHECKBOX.exec(line)?.[1] !== expected[index]);
  if (wrong === -1) return expected;
  return {
    refused: `the acceptance criteria are numbered in order from C1: expected "${criterionLine(expected[wrong])}", got "${items[wrong].trim()}"`,
  };
}
