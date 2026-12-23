import { COLUMN } from '../../../workflow.ts';
import { findingLine } from '../findings.ts';
import { itemsOf } from '../handoff-lines.ts';
import { fencedText } from '../markdown.ts';
import { aboutText } from '../parties.ts';
import { blockingIn } from '../roles/field-checks.ts';
import type { NeedsYou } from '../ticket/needs-you.ts';
import { ROLE_NAMES, type DoneHandoff, type Handoff, type Party, type SessionResult } from '../types.ts';
import { ONLY_ROUND, type RoleStep } from './next-step.ts';

const MOST_POINTS = 5;
const TREE_TYPES = new Map([
  ['epic', 'an Epic'],
  ['initiative', 'an Initiative'],
]);
const LATER_TYPES = new Map([
  ['bug', 'a Bug'],
  ['chore', 'a Chore'],
  ['improvement', 'an Improvement'],
  ['spike', 'a Spike'],
]);
const BUILD_IT_YOURSELF = 'build it yourself with /temper:work';
const ALREADY_IN_PROGRESS: NeedsYou = {
  happened:
    'This card was already In Progress when temper came to it. temper cannot carry on with a half-built card until TEMPER-126 is done.',
  options: finishOrStartAgain("the card's branch"),
};

type BoardCard = { type: string | null; isAlone: boolean; column: string };

export function stopAfter(step: RoleStep, result: SessionResult, errorText: string, branch: string): NeedsYou | null {
  const happened = whatWentWrong(roleAtWork(step), result, errorText);
  return happened === null ? null : stopped(happened, branch);
}

export function stopped(happened: string, branch: string): NeedsYou {
  return { happened, options: finishOrStartAgain(`the branch ${branch}`) };
}

export function whyNotBuildable(card: BoardCard): NeedsYou | null {
  return typeProblem(card) ?? columnProblem(card.column);
}

function typeProblem({ type, isAlone }: BoardCard): NeedsYou | null {
  const treeType = TREE_TYPES.get(type ?? '');
  if (treeType !== undefined) return notYet(treeType, 'TEMPER-110');
  if (!isAlone) return notYet('part of an Epic or an Initiative', 'TEMPER-110');
  if (type === 'story') return null;
  const laterType = LATER_TYPES.get(type ?? '');
  if (laterType !== undefined) return notYet(laterType, 'TEMPER-129');
  return {
    happened: type === null ? 'This card has no type label.' : `temper does not know the type label type:${type}.`,
    options: [
      `give the card the label type:story, if it is a Story, then move it to ${COLUMN.ready}`,
      BUILD_IT_YOURSELF,
    ],
  };
}

function columnProblem(column: string): NeedsYou | null {
  if (column === COLUMN.ready) return null;
  if (column === COLUMN.inProgress) return ALREADY_IN_PROGRESS;
  return {
    happened: `This card is in ${column}, and temper builds only cards in ${COLUMN.ready}.`,
    options: [`move the card to ${COLUMN.ready}`, BUILD_IT_YOURSELF],
  };
}

function finishOrStartAgain(branch: string): NeedsYou['options'] {
  return [
    `finish it yourself from ${branch}`,
    `start again: close its pull request, delete ${branch} on GitHub and in temper's clone, then move the card to ${COLUMN.ready}`,
  ];
}

function notYet(what: string, ticket: string): NeedsYou {
  return {
    happened: `This card is ${what}, and temper cannot build that until ${ticket} is done.`,
    options: [
      BUILD_IT_YOURSELF,
      `leave it in ${COLUMN.blocked} until ${ticket} is done, then move it to ${COLUMN.ready}`,
    ],
  };
}

function roleAtWork({ role, task }: RoleStep): string {
  const name = partyInWords(role);
  const about = aboutText({ role: null, task, round: ONLY_ROUND });
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} (${about})`;
}

function partyInWords(party: Party): string {
  switch (party) {
    case 'user':
      return 'you';
    case 'watcher':
      return 'temper';
    case 'qa':
      return ROLE_NAMES.qa;
    default:
      return `the ${ROLE_NAMES[party]}`;
  }
}

function whatWentWrong(who: string, result: SessionResult, errorText: string): string | null {
  switch (result.kind) {
    case 'accepted':
      return problemReported(who, result.handoff);
    case 'refused':
      return withDetails(`${who} wrote a report that temper cannot accept`, [result.refused]);
    case 'no-handoff':
      return `${who} ended without writing a report.`;
    case 'broken-tool':
      return withDetails(`${who} ended, but temper could not check its report`, [result.reason]);
    case 'died':
      return errorText === ''
        ? `${who} stopped before it was done, and gave no error.`
        : withDetails(`${who} stopped before it was done`, [errorText]);
  }
}

function problemReported(who: string, handoff: Handoff): string | null {
  switch (handoff.kind) {
    case 'question':
      return withDetails(
        `${who} asked ${partyInWords(handoff.to)} a question, and temper cannot get it answered yet`,
        handoff.questions,
      );
    case 'stuck':
      return withDetails(`${who} got stuck. This is the command that failed, and its error`, [
        `command: ${handoff.command}`,
        'error:',
        handoff.error,
      ]);
    case 'done':
      return tooManyPoints(who, handoff) ?? failedQa(who, handoff) ?? blockingFindings(who, handoff);
  }
}

function tooManyPoints(who: string, { role, fields }: DoneHandoff): string | null {
  if (role !== 'tech-lead' || Number(fields.points) <= MOST_POINTS) return null;
  const sized = `sized the card at ${String(fields.points)} points, and temper builds ${MOST_POINTS} at most`;
  return withDetails(`${who} ${sized}. It could be split like this`, itemsOf(fields.split));
}

function failedQa(who: string, { role, fields }: DoneHandoff): string | null {
  if (role !== 'qa' || fields.result === 'pass') return null;
  const tried = [...itemsOf(fields.criteria), `docs: ${String(fields.docs)}`];
  return withDetails(`${who} tried the product, and it failed`, tried);
}

function blockingFindings(who: string, { findings }: DoneHandoff): string | null {
  const blocking = blockingIn(findings);
  return blocking.length === 0
    ? null
    : withDetails(`${who} found something that must be fixed`, blocking.map(findingLine));
}

function withDetails(what: string, details: readonly string[]): string {
  return `${what}:\n${fencedText(details.join('\n'))}`;
}
