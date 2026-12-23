import type { KeyRecord } from '../../../keys.ts';
import type { Usage, Versions } from '../../../relay.ts';
import { sessionFigures } from '../../../time-cost.ts';
import type { ContextSize } from '../context-size.ts';
import { fencedText } from '../markdown.ts';
import type { CardStory, Link } from './story.ts';

export type TicketComment = { heading: string; text: string };
export type EndedFacts = {
  exit: { code: number | string | null; signal: string | null };
  stoppedByWatcher: boolean;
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

type Section = { title: string; explanation: string; entries: Entry[] };
type Entry = { separator: string; lead: string | null; continued: string; passages: Passage[] };
type Passage = { text: string; isFenced: boolean };

const BLANK_LINE = '\n\n';
const HIGHEST_PART_NUMBER = 9_999;
const LAST_ONE_UNIT_CHARACTER = 0xffff;
const UNKNOWN = 'unknown';
const TIMES = 'Times are UTC; a time without a date is on the day the build started.';

export function ticketComments(story: CardStory, room: number): TicketComment[] {
  return [statusSection(story), notesSection(story), reportsSection(story)].flatMap((section) =>
    sectionComments(section, story.startedAt, room),
  );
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
    `keys: ${keys.map(({ name, id }) => `${name} (id ${id})`).join(', ') || 'none'}`,
  ];
}

function exitText({ exit: { code, signal }, stoppedByWatcher }: EndedFacts): string {
  const how = signal === null ? `code ${code ?? UNKNOWN}` : `signal ${signal}`;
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

function statusSection(story: CardStory): Section {
  const { startedAt, steps } = story;
  const stepEntries = steps.map((step, index): Entry => {
    const time = timeOf(step.at, startedAt);
    const text = [`- ${time} ${step.text}`, ...stepCost(step.costUsd)].join(' ');
    return plainEntry(index === 0 ? BLANK_LINE : '\n', time, text);
  });
  return {
    title: '▶️ **STATUS**',
    explanation: `What is happening now, and what each step came to. ${TIMES}`,
    entries: [
      plainEntry(BLANK_LINE, 'Now', nowText(story)),
      ...stepEntries,
      plainEntry(BLANK_LINE, 'Cost', `**Cost so far:** ${totalCost(steps)}`),
    ],
  };
}

function nowText({ now, next, prUrl }: CardStory): string {
  const nowAndNext = `**Now:** ${now}. **Next:** ${next ?? 'nothing'}.`;
  return prUrl === null ? nowAndNext : `${nowAndNext}\n**Pull request:** ${prUrl}`;
}

// A step that cost nothing, such as a role starting, shows no cost.
function stepCost(costUsd: number | null): string[] {
  if (costUsd === 0) return [];
  return [costUsd === null ? 'cost unknown' : dollars(costUsd)];
}

function totalCost(steps: CardStory['steps']): string {
  const total = dollars(steps.reduce((sum, { costUsd }) => sum + (costUsd ?? 0), 0));
  return steps.some(({ costUsd }) => costUsd === null) ? `at least ${total}` : total;
}

function dollars(amount: number): string {
  return sessionFigures({ cost_usd: amount }).cost;
}

function notesSection({ startedAt, notes }: CardStory): Section {
  return {
    title: '✉️ **NOTES**',
    explanation: `What temper told each role, in full. ${TIMES}`,
    entries: notes.map(({ at, to, text, links }) =>
      messageEntry(`${timeOf(at, startedAt)}, to ${to}`, text, 'no note', linkPassages(links)),
    ),
  };
}

function reportsSection({ startedAt, reports }: CardStory): Section {
  return {
    title: '📄 **REPORTS**',
    explanation: `What each role wrote back, in full, and how its session ended. ${TIMES}`,
    entries: reports.map(({ at, from, text, ending, links }) =>
      messageEntry(`${timeOf(at, startedAt)}, from ${from}`, text, 'no report', [
        ...endingPassages(ending),
        ...linkPassages(links),
      ]),
    ),
  };
}

function messageEntry(name: string, text: string | null, whenMissing: string, details: Passage[]): Entry {
  return {
    separator: BLANK_LINE,
    lead: text === null ? `${name}: ${whenMissing}` : `${name}:`,
    continued: continuedLine(name),
    passages: text === null ? details : [{ text, isFenced: true }, ...details],
  };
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
  return links.map(({ name, url }) => ({ text: `Attached: [${name}](${url})`, isFenced: false }));
}

function sectionComments({ title, explanation, entries }: Section, startedAt: number, room: number): TicketComment[] {
  const headingOf = (part: number) =>
    `${title} — build started ${dateAndTime(startedAt)} UTC${part === 1 ? '' : `, part ${part}`}`;
  const commentOf = (body: string, part: number): TicketComment => {
    const heading = headingOf(part);
    return { heading, text: `${heading}\n${explanation}${BLANK_LINE}${body}` };
  };
  const roomForBody = room - commentOf('', HIGHEST_PART_NUMBER).text.length;
  const bodies = entries.length === 0 ? ['None yet.'] : packedEntries(entries, roomForBody);
  return bodies.map((body, index) => commentOf(body, index + 1));
}

function packedEntries(entries: readonly Entry[], room: number): string[] {
  const bodies: string[] = [];
  for (const entry of entries) {
    const text = [...(entry.lead === null ? [] : [entry.lead]), ...entry.passages.map(passageText)].join('\n');
    const lastBody = bodies.at(-1);
    const joined = `${lastBody}${entry.separator}${text}`;
    if (lastBody !== undefined && joined.length <= room) bodies[bodies.length - 1] = joined;
    else if (text.length <= room) bodies.push(text);
    else bodies.push(...cutEntry(entry, room));
  }
  return bodies;
}

function cutEntry({ lead, continued, passages }: Entry, room: number): string[] {
  const finished: string[] = [];
  let body = lead === null ? '' : `${lead}\n`;
  let hasPiece = false;
  for (const { text, isFenced } of passages) {
    let rest = text;
    while (rest !== '') {
      const separator = hasPiece ? '\n' : '';
      const roomLeft = room - body.length - separator.length;
      const piece = longestPiece({ text: rest, isFenced }, roomLeft, !hasPiece);
      if (piece !== '') {
        body += `${separator}${passageText({ text: piece, isFenced })}`;
        rest = rest.slice(piece.length);
        hasPiece = true;
      } else if (hasPiece) {
        finished.push(body);
        body = `${continued}\n`;
        hasPiece = false;
      } else {
        throw new Error('the room for a comment is too small to hold any of its entries');
      }
    }
  }
  return [...finished, body];
}

function longestPiece({ text, isFenced }: Passage, room: number, mayCutLines: boolean): string {
  let piece = startOfText(text, room, mayCutLines);
  while (piece !== '' && passageText({ text: piece, isFenced }).length > room) {
    piece = startOfText(text, piece.length - 1, mayCutLines);
  }
  return piece;
}

function startOfText(text: string, most: number, mayCutLines: boolean): string {
  if (most <= 0) return '';
  if (text.length <= most) return text;
  const lineEnd = text.lastIndexOf('\n', most - 1) + 1;
  if (lineEnd > 0 || !mayCutLines) return text.slice(0, lineEnd);
  const cutsCharacterInHalf = (text.codePointAt(most - 1) ?? 0) > LAST_ONE_UNIT_CHARACTER;
  return text.slice(0, cutsCharacterInHalf ? most - 1 : most);
}

function passageText({ text, isFenced }: Passage): string {
  return isFenced ? fencedText(text) : text;
}

function timeOf(at: number, startedAt: number): string {
  const [startDay] = dateAndTime(startedAt).split(' ');
  const [day, time] = dateAndTime(at).split(' ');
  return day === startDay ? time : `${day} ${time}`;
}

function dateAndTime(at: number): string {
  return new Date(at).toISOString().slice(0, 'YYYY-MM-DDTHH:MM'.length).replace('T', ' ');
}
