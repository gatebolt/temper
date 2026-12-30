import { asPlainText, FENCE_PLACEHOLDER, LIST_MARKER, sectionsUnder } from '../markdown.ts';
import { inertOnGithub } from '../ticket/review-record.ts';

// `card`: its finished link.
export type ProjectTicket = { card: string; pullRequest: number | null; isTested: boolean };
// Every text is redacted already: a secret would not be recognised once it is cut or escaped.
export type ProjectFacts = {
  whatYouGet: readonly string[] | null;
  tickets: readonly ProjectTicket[];
  wholeApp: string;
  bugsFixed: readonly string[];
  leftOpen: readonly string[];
};

export const WHAT_YOU_GET = '## What you get';
const NO_SECTION = 'The Initiative has no "What you get" section';
const STARTS_A_BLOCK = /^[#>~|+=-]/;
const LONGEST_REMARK = 500;
// GitHub takes 65,536 characters for the whole text.
const LONGEST_REMARKS = 40_000;

export function whatYouGetIn(description: string): string[] | null {
  const sections = sectionsUnder(WHAT_YOU_GET, description);
  if ('refused' in sections) return null;
  const lines = sections
    .flat()
    .map((line) => line.replace(LIST_MARKER, '').trim())
    .filter((line) => line !== '' && line !== FENCE_PLACEHOLDER);
  return lines.length === 0 ? null : lines;
}

export function lastPullRequestText({ whatYouGet, tickets, wholeApp, bugsFixed, leftOpen }: ProjectFacts): string {
  const bugs = bugsFixed.length === 0 ? '0' : `${bugsFixed.length} (${bugsFixed.map(inertOnGithub).join(', ')})`;
  return [
    'What you get',
    ...(whatYouGet ?? [NO_SECTION]).map(listItem),
    '',
    'Tickets',
    '',
    '| Ticket | Pull request | Tested |',
    '|---|---|---|',
    ...tickets.map(ticketRow),
    '',
    `Whole app tested: ${inertOnGithub(wholeApp)}`,
    `Bugs found and fixed on the way: ${bugs}`,
    ...(leftOpen.length === 0 ? ['Left open: none'] : ['Left open:', ...remarkItems(leftOpen)]),
  ].join('\n');
}

function ticketRow({ card, pullRequest, isTested }: ProjectTicket): string {
  const cells = [
    inertOnGithub(card).replaceAll('|', '\\|'),
    pullRequest === null ? 'none' : `#${pullRequest}`,
    isTested ? 'pass' : 'none',
  ];
  return `| ${cells.join(' | ')} |`;
}

function listItem(text: string): string {
  return `- ${inertOnGithub(asPlainText(text).replace(STARTS_A_BLOCK, '\\$&'))}`;
}

function remarkItems(remarks: readonly string[]): string[] {
  const shown: string[] = [];
  let length = 0;
  for (const item of remarks.map((remark) => listItem(shortened(remark)))) {
    length += item.length;
    if (length > LONGEST_REMARKS) return [...shown, `- and ${remarks.length - shown.length} more, on their tickets`];
    shown.push(item);
  }
  return shown;
}

function shortened(remark: string): string {
  const characters = [...remark];
  return characters.length <= LONGEST_REMARK ? remark : `${characters.slice(0, LONGEST_REMARK).join('')}…`;
}
