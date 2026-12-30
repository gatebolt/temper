// The cards that temper makes in a project on its own, and how it finds each again. Every text comes in redacted.
import type { Card } from '../../../board.ts';
import { oneLine } from '../../../watch/text.ts';
import { asPlainText, fencedText } from '../markdown.ts';

export type WhyApart = { kind: 'conflict'; files: readonly string[] } | { kind: 'gate'; gate: string };
type MainCard = { initiative: string; main: string; branch: string; mainCommit: string; why: WhyApart };
type RedChecks = { number: number; url: string; commit: string; checks: readonly [string, ...string[]]; log: string };
type CardText = { title: string; description: string };
type Described = Pick<Card, 'description'>;

const MOST_NAMES = 50;
const LONGEST_CHECK_IN_TITLE = 100;
// Landing puts it above everything else.
const PR_LINE = 'PR: ';

const shortCommit = (commit: string): string => commit.slice(0, 12);

export function markerIn(description: string): string {
  const lines = description.split('\n').map((line) => line.trim());
  return lines.find((line) => line !== '' && !line.startsWith(PR_LINE)) ?? '';
}

const startOfMainMarker = (initiative: string): string => `Main into ${initiative}, at `;

export const mainMarker = (initiative: string, mainCommit: string): string =>
  `${startOfMainMarker(initiative)}${shortCommit(mainCommit)}`;

export const isMainCardOf = (initiative: string, { description }: Described): boolean =>
  markerIn(description).startsWith(startOfMainMarker(initiative));

export function mainCardText({ initiative, main, branch, mainCommit, why }: MainCard): CardText {
  const description = [
    mainMarker(initiative, mainCommit),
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

const asCode = (name: string): string => (name.includes('`') ? asPlainText(name) : `\`${oneLine(name)}\``);

function firstCriterion({ kind }: WhyApart, main: string): string {
  return kind === 'gate'
    ? `the gate above passes with ${main} and the project together`
    : `what ${main} changed and what the project changed both work, in every file in conflict`;
}

const startOfRedChecksMarker = (pullRequest: number): string => `Red checks on pull request ${pullRequest}, at `;

export const redChecksMarker = (pullRequest: number, commit: string): string =>
  `${startOfRedChecksMarker(pullRequest)}${shortCommit(commit)}`;

export const isRedChecksOn = (pullRequest: number, { description }: Described): boolean =>
  markerIn(description).startsWith(startOfRedChecksMarker(pullRequest));

const RED_CHECKS_MARKER = /^Red checks on pull request \d+, at [0-9a-f]+$/;

// Those that the last pull request lists as found and fixed on the way.
export const isBugMadeByTemper = ({ description }: Described): boolean => RED_CHECKS_MARKER.test(markerIn(description));

export function redChecksText({ number, url, commit, checks, log }: RedChecks): CardText {
  const description = [
    redChecksMarker(number, commit),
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
