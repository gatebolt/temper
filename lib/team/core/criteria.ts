import { withoutFencedBlocksOrComments } from './markdown.ts';
import type { Refusal } from './types.ts';

const HEADING = '## Acceptance criteria';
const NEXT_HEADING = /^##? /;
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
  return readNumbers(section.filter((line) => CHECKBOX.test(line)));
}

function readNumbers(checkboxes: readonly string[]): string[] | Refusal {
  if (checkboxes.length === 0) return { refused: `the "${HEADING}" section has no "${criterionLine('C1')}" line` };
  const expected = checkboxes.map((_, index) => `C${index + 1}`);
  const wrong = checkboxes.findIndex((line, index) => NUMBERED_CHECKBOX.exec(line)?.[1] !== expected[index]);
  if (wrong === -1) return expected;
  return {
    refused: `the acceptance criteria are numbered in order from C1: expected "${criterionLine(expected[wrong])}", got "${checkboxes[wrong].trim()}"`,
  };
}
