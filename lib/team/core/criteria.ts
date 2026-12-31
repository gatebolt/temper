import { FENCE_PLACEHOLDER, sectionsUnder } from './markdown.ts';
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
  return readNumbers(section.filter(isItem));
}

// True too when the card can't be read: `criteriaOf` then says what is wrong with it.
export function hasCriteriaSection(description: string): boolean {
  const sections = sectionsUnder(HEADING, description);
  return 'refused' in sections || sections.length > 0;
}

// Each with the lines under it, as on the card. One that can't be found is left out.
export function criteriaTexts(description: string): ReadonlyMap<string, string> {
  const sections = sectionsUnder(HEADING, description);
  if ('refused' in sections) return new Map();
  const texts = new Map<string, string>();
  let id: string | undefined;
  for (const line of sections.flat().filter(isText)) {
    if (isItem(line)) id = NUMBERED_CHECKBOX.exec(line)?.[1];
    if (id === undefined) continue;
    const above = texts.get(id);
    texts.set(id, above === undefined ? line : `${above}\n${line}`);
  }
  return texts;
}

function isItem(line: string): boolean {
  return TOP_LEVEL_ITEM.test(line) || CHECKBOX.test(line);
}

function isText(line: string): boolean {
  return !['', FENCE_PLACEHOLDER].includes(line.trim());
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
