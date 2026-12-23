import { COLUMN } from '../../../workflow.ts';
import { findingLine } from '../findings.ts';
import { itemsOf } from '../handoff-lines.ts';
import { fencedText } from '../markdown.ts';
import { aboutText } from '../parties.ts';
import { blockingIn } from '../roles/field-checks.ts';
import type { NeedsYou } from '../ticket/needs-you.ts';
import { ROLE_NAMES, type DoneHandoff, type Handoff, type SessionResult } from '../types.ts';
import { ONLY_ROUND, type RoleStep } from './next-step.ts';

const MOST_POINTS = 5;
const TREE_TYPES = new Map([
  ['epic', 'an Epic'],
  ['initiative', 'an Initiative'],
]);

export function stopAfter(step: RoleStep, result: SessionResult, errorText: string, branch: string): NeedsYou | null {
  const happened = whatWentWrong(roleAtWork(step), result, errorText);
  return happened === null ? null : stopped(happened, branch);
}

export function stopped(happened: string, branch: string): NeedsYou {
  return { happened, options: finishOrStartAgain(`the branch ${branch}`) };
}

export function whyNotBuildable(card: { type: string | null; isAlone: boolean; column: string }): NeedsYou | null {
  const treeType = TREE_TYPES.get(card.type ?? '');
  if (treeType !== undefined) return partOfTree(`This card is ${treeType}.`);
  if (!card.isAlone) return partOfTree('This card is part of an Epic or an Initiative.');
  if (card.type !== 'story') return notYet('This card is not a Story. temper cannot build other types', 'TEMPER-129');
  if (card.column !== COLUMN.inProgress) return null;
  return {
    happened:
      'This card was already In Progress when temper came to it. temper cannot carry on with a half-built card until TEMPER-126 is done.',
    options: finishOrStartAgain("the card's branch"),
  };
}

function finishOrStartAgain(branch: string): NeedsYou['options'] {
  return [
    `finish it yourself from ${branch}`,
    `start again: close its pull request, delete ${branch} on GitHub and in temper's clone, then move the card to ${COLUMN.ready}`,
  ];
}

function partOfTree(what: string): NeedsYou {
  return notYet(`${what} temper cannot build those`, 'TEMPER-110');
}

function notYet(what: string, ticket: string): NeedsYou {
  return {
    happened: `${what} until ${ticket} is done.`,
    options: [
      'build it yourself with /temper:work',
      `leave it in ${COLUMN.blocked} until ${ticket} is done, then move it to ${COLUMN.ready}`,
    ],
  };
}

function roleAtWork({ role, task }: RoleStep): string {
  const name = role === 'qa' ? ROLE_NAMES.qa : `The ${ROLE_NAMES[role]}`;
  return `${name} (${aboutText({ role: null, task, round: ONLY_ROUND })})`;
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
      return withDetails(`${who} asked a question, and temper cannot get it answered yet`, handoff.questions);
    case 'stuck':
      return withDetails(`${who} got stuck on this command`, [handoff.command, handoff.error]);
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
