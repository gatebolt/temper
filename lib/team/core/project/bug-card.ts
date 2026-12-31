// The card that temper makes for what failed in a run of a QA card. Every text comes in redacted.
import { sectionText, withSection } from '../../../description.ts';
import { oneLine } from '../../../watch/text.ts';
import { LABEL } from '../../../workflow.ts';
import { asPlainLine, asPlainText, fencedText, quotedBlock } from '../markdown.ts';
import { screenshotStarts } from '../roles/qa.ts';
import { testText } from './e2e-tests.ts';
import type { Journey } from './journeys.ts';
import { asCode, attemptLine, foundByLine } from './made-cards.ts';
import { didFail, DOCS_ROW, type Run, type TestResult } from './run-table.ts';
import type { Tries, TriedRun } from './tries.ts';

export type FailedTest = {
  foundOn: string; // the finished link of the QA card
  ticketOfQaCard: string;
  run: Pick<Run, 'n' | 'commit' | 'at' | 'screenshots'>;
  test: TestResult;
  journey: Journey | null; // null: no longer on the card
  tries: Tries;
  linkTo: (ticket: string) => string;
  said: readonly string[]; // the user's answers since temper asked
  printed: readonly PrintedFile[]; // of `screenshotsOfStep`, those with text in them
};
export type PrintedFile = { name: string; text: string };
export type TicketText = { type: 'bug' | 'chore'; labels: readonly string[]; title: string; description: string };

export type LookAtFix = { why: string; differently: string };

const EARLIER_TRIES = 'Earlier tries';
const WHY_NO_HELP = '### Why the first fix did not help';
const LONGEST_TITLE = 100;
const LONGEST_SAW = 4_000;
const LONGEST_ANSWER = 1_000;
const LONGEST_PRINTED = 8_000;
const MOST_PRINTED = 3;
const MOST_EARLIER_RUNS = 6;

export function ticketFor(failed: FailedTest): TicketText {
  return failed.test.id === DOCS_ROW ? choreForDocs(failed) : bugOf(failed);
}

function bugOf(failed: FailedTest): TicketText {
  const { test, run } = failed;
  return {
    type: 'bug',
    labels: [],
    title: `Bug: ${shortened(oneLine(test.title), LONGEST_TITLE)} fails at ${test.failedAt}`,
    description: inParagraphs([
      ...markerOf(failed),
      '## Steps to reproduce',
      stepsOf(failed),
      '## Expected',
      fencedText(test.expected),
      '## What happened',
      fencedText(shortened(test.saw, LONGEST_SAW)),
      '## Evidence',
      `Tested: commit ${run.commit}, ${run.at}`,
      `Screenshots: ${screenshotsOfStep(failed).map(asCode).join(', ') || 'none'}`,
      ...failed.printed.slice(0, MOST_PRINTED).flatMap(printedText),
      "QA's whole report of this run is in the REPORTS comment of the card above.",
      ...earlierTries(failed),
      '## Acceptance criteria',
      `- [ ] C1: ${test.id} passes from step 1 to the last step`,
    ]),
  };
}

function choreForDocs(failed: FailedTest): TicketText {
  return {
    type: 'chore',
    labels: [LABEL.docsOnly],
    title: `Put the docs right that QA found wrong on ${failed.ticketOfQaCard}`,
    description: inParagraphs([
      ...markerOf(failed),
      '## What is wrong',
      fencedText(shortened(failed.test.saw, LONGEST_SAW)),
      ...earlierTries(failed),
      '## Acceptance criteria',
      '- [ ] C1: the docs say what is true about what stands above',
    ]),
  };
}

// Kaneo's editor joins two lines that have no empty line between them.
const inParagraphs = (paragraphs: readonly string[]): string => paragraphs.join('\n\n');

const markerOf = ({ foundOn, run, test, tries }: FailedTest): string[] => [
  foundByLine(foundOn, run.n, test.id),
  attemptLine(tries.tickets.length + 1),
];

function stepsOf({ journey, test }: FailedTest): string {
  return journey === null ? `${test.id} is no longer on that card as this run had it.` : testText(journey);
}

export function screenshotsOfStep({ run, test }: Pick<FailedTest, 'run' | 'test'>): string[] {
  const step = /\d+$/.exec(test.failedAt ?? '')?.[0];
  const starts = screenshotStarts(`${test.id}.${step}`);
  return run.screenshots.filter((name) => starts.some((start) => name.startsWith(start)));
}

// What went wrong mostly stands at the end.
function printedText({ name, text }: PrintedFile): string[] {
  const characters = [...text];
  if (characters.length <= LONGEST_PRINTED) return [`${asCode(name)}:`, quotedBlock(text)];
  return [`The end of ${asCode(name)}:`, quotedBlock(`…${characters.slice(-LONGEST_PRINTED).join('')}`)];
}

function earlierTries({ tries, linkTo, said }: FailedTest): string[] {
  const items = [
    ...tries.runs.slice(-MOST_EARLIER_RUNS).map((tried) => `- ${runInWords(tried, linkTo)}`),
    ...said.map((answer) => `- The user said: ${asPlainText(shortened(answer, LONGEST_ANSWER))}`),
  ];
  return [`## ${EARLIER_TRIES}`, items.length === 0 ? 'none' : items.join('\n')];
}

function runInWords({ n, row }: TriedRun, linkTo: FailedTest['linkTo']): string {
  if (!didFail(row)) return `Run ${n}: passed.`;
  const where = row.failedAt === null ? '' : ` at ${row.failedAt}`;
  const what = `Run ${n}: failed${where}, and QA saw: ${asPlainText(row.saw)}.`;
  return row.ticket === null ? `${what} temper asked the user.` : `${what} ${linkTo(row.ticket)} was to fix it.`;
}

// What stands there already stays, so that it can be written again.
export function withLook(description: string, { why, differently }: LookAtFix): string {
  if (description.split('\n').some((line) => line.trim() === WHY_NO_HELP)) return description;
  const written = sectionText(description, EARLIER_TRIES);
  const look = [WHY_NO_HELP, asPlainLine(why), '### What to do differently', asPlainLine(differently)];
  return withSection(description, EARLIER_TRIES, inParagraphs([...(written === '' ? [] : [written]), ...look]));
}

function shortened(text: string, longest: number): string {
  const characters = [...text];
  return characters.length <= longest ? text : `${characters.slice(0, longest).join('')}…`;
}
