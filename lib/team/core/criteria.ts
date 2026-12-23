import { sectionsUnder } from './markdown.ts';
import type { Refusal } from './types.ts';

const HEADING = '## Acceptance criteria';
const TOP_LEVEL_ITEM = /^ ?(?:[-*+]|\d+[.)])\s/;
const CHECKBOX = /^\s*[-*+] +\[[ xX]\]/;
const NUMBERED_CHECKBOX = /^\s*[-*+] +\[[ xX]\] +(C\d+): +\S/;

const criterionLine = (id: string) => `- [ ] ${id}: <what>`;

export function criteriaOf(description: string): string[] | Refusal {
  const sections = sectionsUnder(HEADING, description);
  if ('refused' in sections) return sections;
  if (sections.length === 0) return { refused: `the card has no "${HEADING}" section` };
  const [section] = sections;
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
