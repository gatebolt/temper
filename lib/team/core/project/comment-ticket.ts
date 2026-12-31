// The ticket that temper makes of what the user wrote on a pull request of a project. Every text comes in redacted.
import type { Card } from '../../../board.ts';
import { hasCriteriaSection } from '../criteria.ts';
import { asPlainText, fencedText, fromPlainText, QUOTE_MARKER } from '../markdown.ts';
import { cutTo } from '../ticket/needs-you.ts';
import type { PrComment } from '../types.ts';
import { asCode, linesOutsideCode } from './made-cards.ts';

export type AskedOn = { pullRequest: number; ids: readonly string[] };
type Pull = { number: number; url: string };
// `source`: `<file>:<line>`, or the user's words in quotes.
export type Sourced = { text: string; source: string };
export type Understanding =
  | { asksFor: 'nothing'; understood: string }
  | {
      asksFor: 'change';
      kind: 'improvement' | 'bug' | 'docs';
      title: string;
      understood: string;
      where: Sourced;
      now: Sourced;
      after: Sourced;
      test: Sourced;
    };

const ASKED_ON = /^Asked on: pull request (\d+) \(((?:comment|review|line)-\d+(?:, (?:comment|review|line)-\d+)*)\)$/;
const UNDERSTOOD = 'We understood: ';
const NOTHING = 'nothing has to change. ';
const MOST_COMMENTS = 20;
const LONGEST_COMMENT = 10_000;
const LONGEST_TOGETHER = 60_000;
const FEWEST_QUOTED_WORDS = 2;
const STARTS_WORD = /^[\p{L}\p{N}]/u;
const WORD_OR_SIGN = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’][\p{L}\p{N}\p{M}]+)*|\S/gu;
const FENCE_LINE = /^[ \t]*`{3,}\w*[ \t]*$/gm;

// Null for a card that was not made of a comment.
export function askedOn(description: string): AskedOn | null {
  for (const line of linesOutsideCode(description)) {
    const [, pullRequest, ids] = ASKED_ON.exec(line.trim()) ?? [];
    if (ids !== undefined) return { pullRequest: Number(pullRequest), ids: ids.split(', ') };
  }
  return null;
}

// The Tech lead has not said yet what the comment asks for, and the user has written no criteria either.
export function awaitsUnderstanding({ description }: Pick<Card, 'description'>): boolean {
  return askedOn(description) !== null && !hasCriteriaSection(description);
}

// The newest one, as a ticket that asked for nothing can get its turn again.
export function understoodIn(description: string): string | null {
  const line = linesOutsideCode(description).findLast((one) => one.startsWith(UNDERSTOOD));
  return line === undefined ? null : line.slice(UNDERSTOOD.length).trim();
}

export function whatWasUnderstood(description: string): Pick<Understanding, 'asksFor' | 'understood'> | null {
  const understood = understoodIn(description);
  if (understood === null) return null;
  return understood.startsWith(NOTHING)
    ? { asksFor: 'nothing', understood: fromPlainText(understood.slice(NOTHING.length)) }
    : { asksFor: 'change', understood: fromPlainText(understood) };
}

// As many as fit on one ticket, oldest first. The rest is for the next one.
export function forOneTicket(fresh: readonly PrComment[]): readonly [PrComment, ...PrComment[]] | null {
  const [first, ...others] = fresh.slice(0, MOST_COMMENTS);
  if (first === undefined) return null;
  const taken: [PrComment, ...PrComment[]] = [first];
  let together = sizeOf(first);
  for (const comment of others) {
    together += sizeOf(comment);
    if (together > LONGEST_TOGETHER) break;
    taken.push(comment);
  }
  return taken;
}

export function commentTicketText(
  { number, url }: Pull,
  comments: readonly PrComment[],
): { title: string; description: string } {
  const ids = comments.map(({ id }) => id);
  const description = inParagraphs([
    `Asked on: pull request ${number} (${ids.join(', ')})`,
    url,
    'You asked:',
    ...comments.flatMap((comment) => [...placeOf(comment), quoted(shortened(comment))]),
  ]);
  return { title: titleFor({ pullRequest: number, ids }), description };
}

// The title that temper gave the ticket when it made it.
export function firstTitleOf(description: string): string | null {
  const asked = askedOn(description);
  return asked === null ? null : titleFor(asked);
}

function titleFor({ pullRequest, ids }: AskedOn): string {
  const comments = ids.length === 1 ? 'comment' : `${ids.length} comments`;
  return `Your ${comments} on pull request #${pullRequest}`;
}

function placeOf({ place }: PrComment): string[] {
  if (place === null) return [];
  return [`On ${asCode(place.file)}${place.line === null ? '' : `, line ${place.line}`}:`];
}

const sizeOf = ({ text }: PrComment): number => Math.min(text.length, LONGEST_COMMENT);
const shortened = ({ text }: PrComment): string => cutTo(LONGEST_COMMENT, text.replace(/\r\n?/g, '\n'));

// Behind `> ` too, as some readers of a card go by the start of a line and don't know code blocks.
const quoted = (text: string): string => fencedText(text).replace(/^/gm, '> ');

// The user's own words alone: temper and the Tech lead never start a line with `> `.
export function commentsIn(description: string): string[] {
  const comments: string[][] = [];
  let isInComment = false;
  for (const line of description.split('\n')) {
    const isQuoted = QUOTE_MARKER.test(line);
    if (isQuoted && !isInComment) comments.push([]);
    if (isQuoted) comments.at(-1)?.push(line);
    isInComment = isQuoted;
  }
  return comments.map((lines) => lines.join('\n'));
}

// Can be written again without a change. What the user wrote as criteria stays.
export function withUnderstanding(description: string, it: Understanding): string {
  if (hasCriteriaSection(description)) return description;
  if (it.asksFor === 'nothing') {
    const understood = `${NOTHING}${asPlainText(it.understood)}`;
    return understoodIn(description) === understood
      ? description
      : inParagraphs([description.trimEnd(), `${UNDERSTOOD}${understood}`]);
  }
  return inParagraphs([
    description.trimEnd(),
    `${UNDERSTOOD}${asPlainText(it.understood)}`,
    `Where: ${withSource(it.where)}`,
    `Now: ${withSource(it.now)}`,
    `After: ${withSource(it.after)}`,
    '## Acceptance criteria',
    `- [ ] C1: ${asPlainText(it.test.text)}`,
  ]);
}

const withSource = ({ text, source }: Sourced): string => `${asPlainText(text)} (${asPlainText(source)})`;

// Kaneo's editor joins two lines that have no empty line between them.
const inParagraphs = (paragraphs: readonly string[]): string => paragraphs.join('\n\n');

// `said`: what the user wrote, where each line can stand behind `> ` and in a code block.
export function isQuoteOf(said: readonly string[], source: string): boolean {
  const quote = wordsAndSigns(source.trim().replace(/^"|"$/g, ''));
  return quote.length > 0 && said.some((text) => isEnoughOf(wordsAndSigns(text), quote));
}

// One word shows nothing, as it can come from any sentence, unless the user wrote no more.
function isEnoughOf(whole: readonly string[], quote: readonly string[]): boolean {
  const words = countWords(quote);
  const isInOneRun = ` ${whole.join(' ')} `.includes(` ${quote.join(' ')} `);
  return isInOneRun && (words >= FEWEST_QUOTED_WORDS || words === countWords(whole));
}

const countWords = (parts: readonly string[]): number => parts.filter((part) => STARTS_WORD.test(part)).length;

const wordsAndSigns = (text: string): string[] =>
  text
    .replace(/^(?:> ?)+/gm, '')
    .replace(FENCE_LINE, '')
    .match(WORD_OR_SIGN) ?? [];
