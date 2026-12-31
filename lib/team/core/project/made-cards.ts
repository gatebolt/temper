// The cards that temper makes in a project on its own, and how it finds each again. Every text comes in redacted.
import type { Card } from '../../../board.ts';
import { oneLine } from '../../../watch/text.ts';
import { asPlainText, fencedText, withoutFencedBlocksOrComments } from '../markdown.ts';

export type WhyApart = { kind: 'conflict'; files: readonly string[] } | { kind: 'gate'; gate: string };
type MainCard = { initiative: string; main: string; branch: string; mainCommit: string; why: WhyApart };
type RedChecks = { number: number; url: string; commit: string; checks: readonly [string, ...string[]]; log: string };
type CardText = { title: string; description: string };
type Described = Pick<Card, 'description'>;

const MOST_NAMES = 50;
const LONGEST_CHECK_IN_TITLE = 100;

const shortCommit = (commit: string): string => commit.slice(0, 12);

type Marker = { of: string; commit: string };
// `test`: its id in the run.
export type FoundBy = { qaCard: string; run: number; test: string; attempt: 1 | 2 };

const MAIN_MARKER = /^Main into (\S+), at ([0-9a-f]{12})$/;
const RED_CHECKS_MARKER = /^Red checks on pull request (\d+), at ([0-9a-f]{12})$/;
const FOUND_BY = /^Found by: \[?([A-Z0-9-]+-\d+):.* \(run (\d+), (\S+)\)$/;
const ATTEMPT = /^Try: ([12]) of 2$/;
const JOURNEY_ID = /J\d+$/;

// A whole line of its own, wherever the user has moved it to. Null in a log or another code block, as anything can stand there.
function lineIn(description: string, form: RegExp): string[] | null {
  for (const line of linesOutsideCode(description)) {
    const found = form.exec(line.trim());
    if (found !== null) return found.slice(1);
  }
  return null;
}

function markerIn(description: string, form: RegExp): Marker | null {
  const [of, commit] = lineIn(description, form) ?? [];
  return of === undefined ? null : { of, commit };
}

// A code block that the user never closed ends with the text.
export function linesOutsideCode(description: string): string[] {
  const lines = description.split('\n');
  const closers = ['`', '~'].map((mark) => mark.repeat(description.length + 3));
  for (const end of [[], ...closers.map((closer) => [closer])]) {
    const outside = withoutFencedBlocksOrComments([...lines, ...end]);
    if (!('refused' in outside)) return outside;
  }
  return [];
}

function isMarked(marker: Marker | null, of: string, commit?: string): boolean {
  return marker?.of === of && (commit === undefined || marker.commit === shortCommit(commit));
}

// With a commit, only the card that was made for that commit of main.
export const isMainCardOf = (initiative: string, { description }: Described, mainCommit?: string): boolean =>
  isMarked(markerIn(description, MAIN_MARKER), initiative, mainCommit);

export function mainCardText({ initiative, main, branch, mainCommit, why }: MainCard): CardText {
  const description = [
    `Main into ${initiative}, at ${shortCommit(mainCommit)}`,
    '',
    `\`${main}\` and \`${branch}\` don't go together as they are. temper merges \`${main}\` into this card's branch before the team starts, so git needs no merge from you. ${whatIsLeft(why, main)} What came from \`${main}\` as it is, is not this card's work.`,
    '',
    `Tests that came from \`${main}\` can fail until this card is done. So under \`tests-passed\`, list tests that also pass before the first change, or a command such as the type check.`,
    '',
    ...whatIsApart(why),
    '',
    '## Acceptance criteria',
    '',
    `- [ ] C1: ${firstCriterion(why, main)}`,
    '- [ ] C2: every gate passes',
  ].join('\n');
  return { title: 'Bring main into the project', description };
}

function whatIsLeft({ kind }: WhyApart, main: string): string {
  if (kind === 'gate') return 'The two merge without a conflict, but then the gate below fails. Make it pass.';
  return (
    `Where the two conflict, that merge keeps the project's side, and what \`${main}\` changed there is missing. ` +
    'The message of that merge, the first commit of this branch, names the files in conflict. ' +
    `Bring back what \`${main}\` changed in those files, together with what the project changed there.`
  );
}

function whatIsApart(why: WhyApart): string[] {
  if (why.kind === 'gate') return ['## The gate that fails', '', fencedText(why.gate)];
  return ['## Files in conflict', '', ...listOfNames(why.files)];
}

function listOfNames(names: readonly string[]): string[] {
  const more = names.length - MOST_NAMES;
  const shown = names.slice(0, MOST_NAMES).map((name) => `- ${asCode(name)}`);
  return [...shown, ...(more > 0 ? [`- and ${more} more`] : [])];
}

export const asCode = (name: string): string => (name.includes('`') ? asPlainText(name) : `\`${oneLine(name)}\``);

function firstCriterion({ kind }: WhyApart, main: string): string {
  return kind === 'gate'
    ? `the gate above passes with ${main} and the project together`
    : `what ${main} changed and what the project changed both work, in every file in conflict`;
}

// With a commit, only the card that was made for the checks of that commit.
export const isRedChecksOn = (pullRequest: number, { description }: Described, commit?: string): boolean =>
  isMarked(markerIn(description, RED_CHECKS_MARKER), String(pullRequest), commit);

// `qaCardLink`: the finished link of the QA card.
export const foundByLine = (qaCardLink: string, run: number, test: string): string =>
  `Found by: ${qaCardLink} (run ${run}, ${test})`;

export const attemptLine = (attempt: number): string => `Try: ${attempt} of 2`;

// Null for a card that no run of a QA card led to.
export function bugCardIn(description: string): FoundBy | null {
  const foundBy = lineIn(description, FOUND_BY);
  const attempt = lineIn(description, ATTEMPT);
  if (foundBy === null || attempt === null) return null;
  const [qaCard, run, test] = foundBy;
  return { qaCard, run: Number(run), test, attempt: attempt[0] === '1' ? 1 : 2 };
}

// The last QA card runs the tests of others too, and those have the number of their card in front.
export function cardWithTest(description: string): string | null {
  const foundBy = bugCardIn(description);
  if (foundBy === null) return null;
  const { qaCard, test } = foundBy;
  return test.includes('.') ? test.slice(0, test.lastIndexOf('.')) : qaCard;
}

// Those that the last pull request lists as found and fixed on the way. The docs that QA found wrong are no bug.
export const isBugMadeByTemper = ({ description }: Described): boolean =>
  markerIn(description, RED_CHECKS_MARKER) !== null || JOURNEY_ID.test(bugCardIn(description)?.test ?? '');

export function redChecksText({ number, url, commit, checks, log }: RedChecks): CardText {
  const description = [
    `Red checks on pull request ${number}, at ${shortCommit(commit)}`,
    '',
    '## Steps to reproduce',
    '',
    `Look at the checks of ${url} at commit ${commit}.`,
    '',
    '## Expected',
    '',
    'Every check passes.',
    '',
    '## What happened',
    '',
    'These checks failed:',
    '',
    ...listOfNames(checks),
    '',
    'The end of the first log:',
    '',
    fencedText(log.trimEnd()),
    '',
    '## Acceptance criteria',
    '',
    '- [ ] C1: what the log above shows does not happen any more',
  ].join('\n');
  const firstCheck = [...oneLine(checks[0])].slice(0, LONGEST_CHECK_IN_TITLE).join('');
  return { title: `Red checks on the project's pull request: ${firstCheck}`, description };
}
