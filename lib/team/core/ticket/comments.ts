import type { KeyRecord } from '../../../keys.ts';
import type { Usage, Versions } from '../../../relay.ts';
import { sessionFigures } from '../../../time-cost.ts';
import { oneLine } from '../../../watch/text.ts';
import type { ContextSize } from '../context-size.ts';
import { asPlainText } from '../markdown.ts';
import { dateAndTime, timeOf } from './date-and-time.ts';
import { fullMemoryText } from './full-memory.ts';
import { partsThatFit, type Entry, type Passage } from './parts.ts';
import { pieceLines } from './split-story.ts';
import type { CardStory, Link, StepCost } from './story.ts';
import { testRunLines } from './test-runs.ts';

export type TicketComment = { heading: string; text: string };
export type EndedFacts = {
  exit: { code: number | string | null; signal: string | null };
  stoppedByWatcher: boolean;
  stoppedAfterReport?: true;
  reportedError: boolean | null;
  errorText: string;
  usage: Usage | null;
  versions: Versions | null;
  temperVersion: string | null;
  context: ContextSize;
  keys: readonly KeyRecord[];
  startedAt: number;
  endedAt: number;
};

type HeadingFacts = { buildStarted: string; part: number };
type Section = { title: string; explanation: string; entries: Entry[] };

const BLANK_LINE = '\n\n';
const PROGRESS_TITLE = '📍 **PROGRESS**';
const STATUS_TITLE = '▶️ **STATUS**';
const REPORTS_TITLE = '📄 **REPORTS**';
const BUILD_STARTED = ' — build started ';
const LATER_PART = ', part ';
const HIGHEST_PART_NUMBER = 9_999;
const UNKNOWN = 'unknown';
const TIMES = 'Times are UTC; a time without a date is on the day the build started.';

export function ticketComments(story: CardStory, room: number): TicketComment[] {
  const progress = story.progress.length === 0 ? [] : [progressSection(story)];
  const testRuns = story.testRuns.length === 0 ? [] : [testRunsSection(story)];
  const investigations = story.investigations.length === 0 ? [] : [investigationsSection(story)];
  const fullMemory = story.fullMemory.length === 0 ? [] : [fullMemorySection(story)];
  const always = [statusSection(story), notesSection(story), reportsSection(story)];
  return [...progress, ...always, ...testRuns, ...investigations, ...fullMemory].flatMap((section) =>
    sectionComments(section, story.startedAt, room),
  );
}

export function isLaterPartOf(heading: string, line: string): boolean {
  return line.startsWith(`${heading}${LATER_PART}`) && /^\d+$/.test(line.slice(heading.length + LATER_PART.length));
}

export const progressHeading = (line: string): HeadingFacts | null => headingFacts(PROGRESS_TITLE, line);
export const statusHeading = (line: string): HeadingFacts | null => headingFacts(STATUS_TITLE, line);
export const reportsHeading = (line: string): HeadingFacts | null => headingFacts(REPORTS_TITLE, line);

// As in `buildStarted`, which sorts as text in the order of time.
export const buildStartOf = (startedAt: number): string => `${dateAndTime(startedAt)} UTC`;

function headingFacts(title: string, line: string): HeadingFacts | null {
  const start = `${title}${BUILD_STARTED}`;
  if (!line.startsWith(start)) return null;
  const [buildStarted, part] = line.slice(start.length).split(LATER_PART);
  return { buildStarted, part: Number(part ?? 1) };
}

export function attachedLink(line: string): Link | null {
  const [, name, url] = /^Attached: \[(.+)\]\((.+)\)$/.exec(line) ?? [];
  return name === undefined ? null : { name, url };
}

export function sessionEnding(ended: EndedFacts): string[] {
  const { usage, versions, temperVersion, keys, startedAt, endedAt } = ended;
  const { tokens, cost } = sessionFigures(usage);
  return [
    `exit: ${exitText(ended)}`,
    `error: ${errorOf(ended)}`,
    `started: ${dateAndTime(startedAt)} UTC`,
    `ended: ${dateAndTime(endedAt)} UTC`,
    tokens,
    `cost: ${cost}`,
    ...contextLines(ended.context),
    `versions: ${versionsText(versions, temperVersion)}`,
    keysLine(keys),
  ];
}

export function keysLine(keys: readonly KeyRecord[]): string {
  return `keys: ${keys.map(({ name, id }) => `${name} (id ${id})`).join(', ') || 'none'}`;
}

export function notAcceptedLine(why: string): string {
  return `report not accepted: ${oneLine(why)}`;
}

function exitText({ exit: { code, signal }, stoppedByWatcher, stoppedAfterReport }: EndedFacts): string {
  const how = signal === null ? `code ${code ?? UNKNOWN}` : `signal ${signal}`;
  if (stoppedAfterReport) return `${how}, stopped by temper after its report, as its memory was full`;
  return stoppedByWatcher ? `${how}, stopped by temper` : how;
}

function errorOf({ reportedError, errorText }: EndedFacts): string {
  if (errorText !== '') return errorText;
  if (reportedError === null) return 'none given, but the session ended without its final result';
  return reportedError ? 'the session reported an error, but gave no text' : 'none';
}

function contextLines({ peakTokens, windowTokens, compactions }: ContextSize): string[] {
  const peak = peakTokens === 0 ? UNKNOWN : `${peakTokens} of ${windowTokens ?? UNKNOWN} tokens`;
  const sizes = compactions.map(({ tokensBefore }) =>
    tokensBefore === null ? 'at an unknown size' : `at ${tokensBefore} tokens`,
  );
  return [
    `peak context: ${peak}`,
    `compactions: ${sizes.length === 0 ? 'none' : `${sizes.length} (${sizes.join(', ')})`}`,
  ];
}

function versionsText(versions: Versions | null, temperVersion: string | null): string {
  return [
    `temper ${temperVersion ?? UNKNOWN}`,
    `Claude Code ${versions?.claude ?? UNKNOWN}`,
    `superpowers ${versions?.superpowers ?? UNKNOWN}`,
    `mattpocock-skills ${versions?.skills ?? UNKNOWN}`,
  ].join(', ');
}

function progressSection({ progress }: CardStory): Section {
  return {
    title: PROGRESS_TITLE,
    explanation: 'Where this card is. temper goes on from here.',
    entries: progress.map((line) => plainEntry('\n', 'The place of the card', line)),
  };
}

function statusSection(story: CardStory): Section {
  const { startedAt, steps } = story;
  const stepEntries = steps.map((step, index): Entry => {
    const time = timeOf(step.at, startedAt);
    const text = [`- ${time} ${step.text}`, ...stepCost(step.cost)].join(' ');
    return plainEntry(index === 0 ? BLANK_LINE : '\n', time, text);
  });
  return {
    title: STATUS_TITLE,
    explanation: `What is happening now, and what each step came to. ${TIMES}`,
    entries: [
      ...pieceEntries(story),
      plainEntry(BLANK_LINE, 'Now', nowText(story)),
      ...stepEntries,
      plainEntry(BLANK_LINE, 'Cost', `**Cost so far:** ${totalCost(steps)}`),
    ],
  };
}

function pieceEntries(story: CardStory): Entry[] {
  return pieceLines(story).map(({ text, steps }) =>
    plainEntry('\n', 'The sub-tickets', `${text}, ${totalCost(steps)} so far`),
  );
}

function nowText({ now, next, prUrl, isTooEarlyToMerge }: CardStory): string {
  const nowAndNext = `**Now:** ${now}. **Next:** ${next ?? 'nothing'}.`;
  if (prUrl === null) return nowAndNext;
  return `${nowAndNext}\n**Pull request:** ${prUrl}${isTooEarlyToMerge ? " — don't merge yet" : ''}`;
}

function stepCost(cost: StepCost): string[] {
  if (cost === 'none') return [];
  return [cost === 'unknown' ? '(cost unknown)' : dollars(cost)];
}

function totalCost(steps: CardStory['steps']): string {
  const total = dollars(steps.reduce((sum, { cost }) => sum + (typeof cost === 'number' ? cost : 0), 0));
  return steps.some(({ cost }) => cost === 'unknown') ? `at least ${total}` : total;
}

function dollars(amount: number): string {
  return sessionFigures({ cost_usd: amount }).cost;
}

function notesSection({ startedAt, notes }: CardStory): Section {
  return {
    title: '✉️ **NOTES**',
    explanation: `What temper told each role, in full. ${TIMES}`,
    entries: notes.map(({ at, to, text, links }) =>
      messageEntry(`${timeOf(at, startedAt)}, to ${to}`, text, 'note', linkPassages(links)),
    ),
  };
}

function reportsSection({ startedAt, reports }: CardStory): Section {
  return {
    title: REPORTS_TITLE,
    explanation: `What each role wrote back, in full, and how its session ended. ${TIMES}`,
    entries: reports.map(({ at, from, text, ending, links }) =>
      messageEntry(`${timeOf(at, startedAt)}, from ${from}`, text, 'report', [
        ...endingPassages(ending),
        ...linkPassages(links),
      ]),
    ),
  };
}

function testRunsSection({ startedAt, testRuns }: CardStory): Section {
  return {
    title: '🧪 **TEST RUNS**',
    explanation: `Every test and gate that a role ran, from the log of its session. ${TIMES}`,
    entries: testRuns.map((one) => {
      const name = `${timeOf(one.at, startedAt)}, ${one.from}`;
      return { ...blockEntry(name, testRunLines(one, startedAt).join('\n')), lead: `${name}:` };
    }),
  };
}

function investigationsSection({ investigations: [cardLine, ...looks] }: CardStory): Section {
  return {
    title: '🔎 **INVESTIGATIONS**',
    explanation: 'What the Investigator found at each look at a quiet role, and what temper did next. Times are UTC.',
    entries: [
      plainEntry(BLANK_LINE, 'The card', cardLine),
      ...looks.map((look, index) => blockEntry(`Investigation ${index + 1}`, look)),
    ],
  };
}

function fullMemorySection({ fullMemory }: CardStory): Section {
  return {
    title: '🧠 **FULL MEMORY**',
    explanation: "What happened each time a role's memory filled up, and what temper did next.",
    entries: fullMemory.map((one, index) => {
      const number = index + 1;
      return blockEntry(`Full memory ${number}`, fullMemoryText(one, number, `${dateAndTime(one.at)} UTC`));
    }),
  };
}

function blockEntry(name: string, text: string): Entry {
  return { separator: BLANK_LINE, lead: null, continued: continuedLine(name), passages: [{ text, isFenced: true }] };
}

function messageEntry(name: string, text: string | null, kind: 'note' | 'report', details: Passage[]): Entry {
  const entry = { separator: BLANK_LINE, continued: continuedLine(name) };
  if (text === null) return { ...entry, lead: `${name}: no ${kind}`, passages: details };
  if (text.trim() === '') return { ...entry, lead: `${name}: empty ${kind}`, passages: details };
  return { ...entry, lead: `${name}:`, passages: [{ text, isFenced: true }, ...details] };
}

function plainEntry(separator: string, name: string, text: string): Entry {
  return { separator, lead: null, continued: continuedLine(name), passages: [{ text, isFenced: false }] };
}

function continuedLine(name: string): string {
  return `${name}, continued:`;
}

function endingPassages(ending: readonly string[]): Passage[] {
  if (ending.length === 0) return [];
  return [
    { text: 'How the session ended:', isFenced: false },
    { text: ending.join('\n'), isFenced: true },
  ];
}

function linkPassages(links: readonly Link[]): Passage[] {
  return links.map(({ name, url }) => ({ text: `Attached: [${asPlainText(name)}](${url})`, isFenced: false }));
}

function sectionComments({ title, explanation, entries }: Section, startedAt: number, room: number): TicketComment[] {
  const headingOf = (part: number) =>
    `${title}${BUILD_STARTED}${buildStartOf(startedAt)}${part === 1 ? '' : `${LATER_PART}${part}`}`;
  const commentOf = (body: string, part: number): TicketComment => {
    const heading = headingOf(part);
    return { heading, text: `${heading}\n${explanation}${BLANK_LINE}${body}` };
  };
  const roomForBody = room - commentOf('', HIGHEST_PART_NUMBER).text.length;
  const bodies = entries.length === 0 ? ['None yet.'] : partsThatFit(entries, roomForBody);
  return bodies.map((body, index) => commentOf(body, index + 1));
}
