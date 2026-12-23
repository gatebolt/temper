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

// A tag or comment may be left open at the end of the text, as when a quote's first line is read on its own.
const TAG_OR_COMMENT = /<!--.*?(?:-->|$)|<[/!]?[a-z][^<>]*(?:>|$)/gis;
const HTML_PAGE = /<!doctype\b|<html\b/i;
const CHARACTER_CODE = /&(?:#(\d+|x[\da-f]+)|([a-z]+));/gi;
const LAST_CHARACTER = 0x10ffff;
const NAMED_CHARACTERS = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['lsquo', '‘'],
  ['rsquo', '’'],
  ['ldquo', '“'],
  ['rdquo', '”'],
  ['ndash', '–'],
  ['mdash', '—'],
  ['hellip', '…'],
]);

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
  texts: { copy: string | null; original: string | null },
  folder: string,
): string | null {
  const { origin, copy, line, quote } = source;
  const file = repoFileOf(source);
  if (texts.copy === null)
    return `sources: ${copy} is not committed under ${folder}: commit the copy there, with git add -f`;
  if (file !== null) {
    if (texts.original === null) return `sources: ${file} is not in the repo: name a file that is in the repo`;
    if (texts.copy !== texts.original)
      return `sources: ${copy} is not the same as ${file} in the repo: undo any change to ${file}, copy it again, whole, and commit the copy`;
    if (lineOfLocation(origin) !== line)
      return `sources: the line in ${copy} and in ${file} must be the same: give the same line in both`;
  }
  // Code is not read as a page: what stands between < and > in it is no tag.
  const readings = file === null && HTML_PAGE.test(texts.copy) ? [asWritten, asShownOnPage] : [asWritten];
  const isThere = startsAtLine(quote, texts.copy, line, readings);
  return isThere
    ? null
    : `sources: the quote "${quote}" is not at ${copy}:${line}: quote the words exactly as they stand at that line`;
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
  return asWritten(html.replace(TAG_OR_COMMENT, '').replace(CHARACTER_CODE, characterFor));
}

function characterFor(written: string, number: string | undefined, name: string): string {
  if (number === undefined) return NAMED_CHARACTERS.get(name) ?? written;
  const code = Number(/^x/i.test(number) ? `0${number}` : number);
  return code > LAST_CHARACTER ? written : String.fromCodePoint(code);
}
