import { itemsOf } from './handoff-lines.ts';
import { DASH, fileOfLocation, lineOfLocation } from './line-format.ts';
import type { DoneHandoff, TextFormat } from './types.ts';

export type Source = { origin: string; copy: string; line: number; quote: string };
type Reading = (text: string) => string;

const LINK_START = 'https://';
const FILE_AT_LINE = '[^\\s:]+:[1-9]\\d*';
export const SOURCE: TextFormat = {
  shape: '<https link, or file:line> — <copy>:<line> — "<quote>"',
  pattern: new RegExp(`^(${LINK_START}\\S+|${FILE_AT_LINE}) ${DASH} (${FILE_AT_LINE}) ${DASH} "(.+)"$`),
};

// A tag or comment that begins on the last line read may end on a later one.
const TAG_OR_COMMENT = /<!--.*?(?:-->|$)|<[/!]?[a-z][^<>]*(?:>|$)/gis;
const ESCAPED: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};
const ESCAPES = new RegExp(Object.keys(ESCAPED).join('|'), 'g');

export function sourcesIn({ fields }: DoneHandoff): Source[] {
  return itemsOf(fields.sources).flatMap((item) => {
    const match = SOURCE.pattern.exec(item);
    if (match === null) return [];
    const [, origin, copyAtLine, quote] = match;
    return [{ origin, copy: fileOfLocation(copyAtLine), line: lineOfLocation(copyAtLine), quote }];
  });
}

export function repoFileOf({ origin }: Source): string | null {
  return origin.startsWith(LINK_START) ? null : fileOfLocation(origin);
}

export function sourceProblem(
  source: Source,
  { copy: copied, original }: { copy: string | null; original: string | null },
  folder: string,
): string | null {
  const { origin, copy, line, quote } = source;
  const file = repoFileOf(source);
  if (copied === null) return `sources: ${copy} is not committed under ${folder}`;
  if (file !== null && original === null) return `sources: ${file} is not in the repo`;
  if (file !== null && copied !== original) return `sources: ${copy} is not the same as ${file} in the repo`;
  const lines = file === null ? [line] : [line, lineOfLocation(origin)];
  // Code is not read as a page: what stands between < and > in it is no tag.
  const readings = file === null ? [asWritten, asShownOnPage] : [asWritten];
  const missingAt = lines.find((each) => !startsAtLine(quote, copied, each, readings));
  return missingAt === undefined ? null : `sources: the quote is not at ${copy}:${missingAt}: "${quote}"`;
}

function startsAtLine(quote: string, text: string, line: number, readings: readonly Reading[]): boolean {
  if (readings.some((read) => read(quote) === '')) return false;
  const [firstLine = '', ...laterLines] = text.split('\n').slice(line - 1);
  const words = asWritten(quote);
  return readings.some((read) => {
    const start = read([firstLine, ...laterLines].join('\n')).indexOf(words);
    return start !== -1 && start < read(firstLine).length;
  });
}

function asWritten(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function asShownOnPage(html: string): string {
  return asWritten(html.replace(TAG_OR_COMMENT, '').replace(ESCAPES, (escape) => ESCAPED[escape]));
}
