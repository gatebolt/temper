import { oneLine } from '../../watch/text.ts';
import type { Refusal } from './types.ts';

export const QUOTE_MARKER = /^\s*(?:>\s?)+/;
export const LIST_MARKER = /^\s*(?:(?:[-*+]|\d+[.)])\s+)+/;
const CODE_FENCE = '```';

// Keeps apart the text on either side of a removed block.
export const FENCE_PLACEHOLDER = CODE_FENCE;

// A backtick later on the line makes it inline code, not a fence.
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})(.*)$/;
const STARTS_MARKUP = /[\\[\]`*<]/g;
const ESCAPED_MARKUP = /\\([\\[\]`*<])/g;
const STARTS_BLOCK = /^(?:\d+(?=[.)]\s)|(?=[#>~|+=-]))/;
const COMMENT_OPEN = '<!--';
const COMMENT_CLOSE = '-->';
// Escapes and code spans are matched too, so that a comment opener in one of them stays text.
const ESCAPE_CODE_SPAN_OR_COMMENT_OPEN = /\\.|`[^`]*`|<!--/g;

type Fence = { marks: string; line: number; quoted: boolean };
type Reading = { kept: string[]; inBlocks: string[]; fence: Fence | null; inComment: boolean };

// On one line and with no markup, so that a link or a line in it is not taken for one of temper's own.
export function asPlainText(text: string): string {
  return oneLine(text).replace(STARTS_MARKUP, '\\$&');
}

export function fromPlainText(plain: string): string {
  return plain.replace(ESCAPED_MARKUP, '$1');
}

// For a text that stands at the start of a line or a list item, where a heading, a list or a fence could begin.
export function asPlainLine(text: string): string {
  return asPlainText(text).replace(STARTS_BLOCK, '$&\\');
}

export function fencedText(body: string): string {
  const fence = fenceLongerThanAnyIn(body);
  return `${fence}text\n${body}\n${fence}`;
}

// Behind `> ` too, as some readers of a card go by the start of a line and don't know code blocks.
export const quotedBlock = (text: string): string => fencedText(text).replace(/^/gm, '> ');

export function fenceLongerThanAnyIn(body: string): string {
  const runs = body.match(/`+/g) ?? [];
  const longest = Math.max(0, ...runs.map((run) => run.length));
  return '`'.repeat(Math.max(CODE_FENCE.length, longest + 1));
}

export function withoutFencedBlocksOrComments(lines: readonly string[]): string[] | Refusal {
  const { kept, fence } = readLines(lines);
  // A quoted fence ends with its quote, so it is never left unclosed.
  return fence === null || fence.quoted
    ? kept
    : { refused: `the code block opened on line ${fence.line} is never closed` };
}

export function linesInFencedBlocks(lines: readonly string[]): string[] {
  return readLines(lines).inBlocks;
}

export function isFencedBlock(keptLine: string): boolean {
  return keptLine.replace(QUOTE_MARKER, '').replace(LIST_MARKER, '').trim() === FENCE_PLACEHOLDER;
}

function readLines(lines: readonly string[]): Reading {
  const reading: Reading = { kept: [], inBlocks: [], fence: null, inComment: false };
  for (const [index, line] of lines.entries()) {
    if (reading.fence?.quoted && !QUOTE_MARKER.test(line)) reading.fence = null;
    if (reading.fence === null) readLine(reading, line, () => closesLater(lines, index), index + 1);
    else if (closes(line, reading.fence)) reading.fence = null;
    else reading.inBlocks.push(line);
  }
  return reading;
}

export function sectionsUnder(heading: string, markdown: string): string[][] | Refusal {
  const lines = withoutFencedBlocksOrComments(markdown.split('\n').map((line) => line.trimEnd()));
  if ('refused' in lines) return lines;
  const level = heading.indexOf(' ');
  const sameOrHigherHeading = new RegExp(`^#{1,${level}} `);
  const sections: string[][] = [];
  let inSection = false;
  for (const line of lines) {
    if (sameOrHigherHeading.test(line)) {
      inSection = line.toLowerCase() === heading.toLowerCase();
      if (inSection) sections.push([]);
    } else if (inSection) sections.at(-1)?.push(line);
  }
  return sections;
}

function readLine(reading: Reading, line: string, isClosedLater: () => boolean, lineNumber: number): void {
  const text = reading.inComment ? afterComment(line) : line;
  reading.inComment = text === null;
  if (text === null) {
    reading.kept.push('');
    return;
  }
  const marks = FENCE.exec(text.replace(QUOTE_MARKER, '').replace(LIST_MARKER, ''))?.[1];
  if (marks === undefined) {
    const uncommented = withoutLineComments(text, isClosedLater);
    reading.inComment = uncommented.opensComment;
    reading.kept.push(uncommented.text);
  } else {
    reading.fence = { marks, line: lineNumber, quoted: QUOTE_MARKER.test(text) };
    reading.kept.push(text.slice(0, text.indexOf(marks)) + FENCE_PLACEHOLDER);
  }
}

function afterComment(line: string): string | null {
  const end = line.indexOf(COMMENT_CLOSE);
  return end === -1 ? null : line.slice(end + COMMENT_CLOSE.length);
}

// A comment opener with no closer after it is text, as it is in HTML.
function withoutLineComments(line: string, isClosedLater: () => boolean): { text: string; opensComment: boolean } {
  const start = commentStart(line);
  if (start === -1) return { text: line, opensComment: false };
  const end = line.indexOf(COMMENT_CLOSE, start + COMMENT_OPEN.length);
  if (end !== -1)
    return withoutLineComments(line.slice(0, start) + line.slice(end + COMMENT_CLOSE.length), isClosedLater);
  return isClosedLater() ? { text: line.slice(0, start), opensComment: true } : { text: line, opensComment: false };
}

function commentStart(line: string): number {
  const opener = [...line.matchAll(ESCAPE_CODE_SPAN_OR_COMMENT_OPEN)].find(([found]) => found === COMMENT_OPEN);
  return opener?.index ?? -1;
}

function closesLater(lines: readonly string[], index: number): boolean {
  return lines.slice(index + 1).some((line) => line.includes(COMMENT_CLOSE));
}

function closes(line: string, open: Fence): boolean {
  const [, marks, rest] = FENCE.exec(open.quoted ? line.replace(QUOTE_MARKER, '') : line) ?? [];
  return marks !== undefined && marks.startsWith(open.marks) && rest.trim() === '';
}
