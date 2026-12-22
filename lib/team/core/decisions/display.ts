import { LABEL } from '../../../workflow.ts';
import { findingLine } from '../findings.ts';
import { itemsOf } from '../handoff-lines.ts';
import { aboutText, headerLine, taskText } from '../header.ts';
import { valueOrListLines } from '../line-parts.ts';
import { ROLE_SPECS } from '../role-table.ts';
import { BLOCKING_VERDICT, CLEAN_VERDICT } from '../roles/field-checks.ts';
import { ROLE_NAMES, type About, type DoneHandoff, type HandoffName, type Party, type Role } from '../types.ts';
import { finishedTasks, isBlocking, lastCompletedStep } from './card-history.ts';
import type { Action, Blocked, CardFacts, Session } from './types.ts';

const LEAVE_FOR_LATER = 'move the card to Backlog to leave it for later';

const FIRST_LETTER = 'A'.charCodeAt(0);
const PARTY_NAMES: Record<Party, string> = { ...ROLE_NAMES, watcher: 'watcher', user: 'user' };

// The first option is the one to recommend.
export function blockedFrom(from: Party, about: About | null, why: string[], options: readonly string[]): Blocked {
  return { from, about, why, options: [...options, LEAVE_FOR_LATER], recommended: 0 };
}

export function fromWatcher(about: About | null, why: string[], options: readonly string[]): Blocked {
  return blockedFrom('watcher', about, why, options);
}

export function blockedText(blocked: Blocked): string {
  const { from, about, why, openResults = [] } = blocked;
  return [
    headerLine('from', from),
    headerLine('to', 'user'),
    headerLine('about', about === null ? taskText('card') : aboutText(about)),
    ...why,
    ...openResults,
    'What you can do:',
    ...letteredOptions(blocked).map((option) => `  ${option}`),
  ].join('\n');
}

export function questionOf(blocked: Blocked): string[] {
  return [...blocked.why, ...letteredOptions(blocked)];
}

function letteredOptions({ options, recommended }: Blocked): string[] {
  return options.map((option, at) => {
    const letter = String.fromCharCode(FIRST_LETTER + at);
    return `${letter}: ${option}${at === recommended ? ' (recommended)' : ''}`;
  });
}

export function roleComment(
  session: Session,
  { costUsd, summary, how }: { costUsd: number; summary: string | null; how: string },
  totalUsd: number,
): string {
  return [
    `${roleAtWork(session)} ${how}${summary === null ? '.' : `: ${summary}`}`,
    ...costLines(session, costUsd, totalUsd),
  ].join('\n');
}

export function costLines({ model, reason }: Session, costUsd: number, totalUsd: number): string[] {
  return [`Model: ${model}. Reason: ${reason}`, `Cost: ${dollars(costUsd)}. Card total: ${dollars(totalUsd)}.`];
}

export function redirectedToUser(expert: Role, obstacle: string): string {
  return `This was for the ${ROLE_NAMES[expert]}, but ${obstacle}, so it comes to you.`;
}

export function askedComment(asker: Role, asked: Role, questions: readonly string[]): Action {
  const who = `${ROLE_NAMES[asker]} asked the ${ROLE_NAMES[asked]}`;
  return { kind: 'comment', text: valueOrListLines(who, questions).join('\n') };
}

export function answeredComment(from: Party, asker: Party, answer: string): Action {
  return { kind: 'comment', text: `${firstUpper(PARTY_NAMES[from])} answered the ${PARTY_NAMES[asker]}: ${answer}` };
}

export function firstUpper(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

export function reviewRecord(handoffs: readonly DoneHandoff[]): string {
  return handoffs
    .filter(({ role }) => ROLE_SPECS[role].findingPrefix !== null)
    .flatMap((judged) => [
      `- ${roleAtWork(judged)}: ${isBlocking(judged) ? BLOCKING_VERDICT : CLEAN_VERDICT}. ${judged.summary}`,
      ...judged.findings.map((finding) => `  - ${findingLine(finding)}`),
    ])
    .join('\n');
}

export function roleLabelChanges({ labels }: CardFacts, role: Role | null): Action[] {
  return labelChanges(labels, 'role', role);
}

export function progressLabels(facts: CardFacts): Action[] {
  const { labels, plan, handoffs } = facts;
  return [
    ...(plan === null ? [] : labelChanges(labels, 'tasks', `${finishedTasks(facts).length}/${plan.length}`)),
    ...pointsLabels(facts, lastCompletedStep(handoffs, 'tech-lead')),
  ];
}

export function pointsLabels({ labels }: CardFacts, techLead: DoneHandoff | undefined): Action[] {
  return itemsOf(techLead?.fields.points).flatMap((count) => labelChanges(labels, 'points', count));
}

export function readyToLandOff({ labels }: CardFacts): Action[] {
  return labels.includes(LABEL.readyToLand) ? [{ kind: 'unlabel', name: LABEL.readyToLand }] : [];
}

export function labelChanges(labels: readonly string[], prefix: string, name: string | null): Action[] {
  const wanted = name === null ? null : `${prefix}:${name}`;
  const outdated = labels.filter((label) => label.startsWith(`${prefix}:`) && label !== wanted);
  const removals = outdated.map((label): Action => ({ kind: 'unlabel', name: label }));
  return wanted === null || labels.includes(wanted) ? removals : [...removals, { kind: 'label', name: wanted }];
}

export function roleAtWork({ role, task, round }: Pick<HandoffName, 'role' | 'task' | 'round'>): string {
  return `${ROLE_NAMES[role]} (${aboutText({ role: null, task, round })})`;
}

export function dollars(amount: number): string {
  return `$${amount.toFixed(2)}`;
}
