// What the card shows: labels, the task count, the role comment and the Blocked note. Pure text.
// The model name comes from the shell; this file knows only tiers.
import type { BlockQuestion, Handoff, Role, Tier } from './types.ts';

export const roleLabel = (role: Role) => `role:${role}`;
export const pointsLabel = (n: number) => `points:${n}`;
export const taskCount = (done: number, total: number) => `tasks: ${done}/${total}`;

export const dollars = (n: number) => `$${n.toFixed(2)}`;

// A Bug card's title: the first line of its text, as long as a title may be.
export const bugTitle = (text: string) => text.split('\n')[0].trim().slice(0, 120);

export type EndedHow = 'died' | 'interrupted' | 'no handoff' | 'quiet' | 'usage-limit' | 'outage';

const ENDED: Record<EndedHow, string> = {
  died: 'the session died',
  interrupted: 'the session was interrupted by a restart',
  'no handoff': 'the session finished without writing one',
  quiet: 'stopped after staying quiet',
  'usage-limit': 'the usage limit was reached',
  outage: 'the agent service was down',
};

// The summary line of a session that wrote no handoff.
export const endedSummary = (how: EndedHow) => `Ended with no handoff: ${ENDED[how]}.`;

export function roleComment(o: {
  role: Role;
  tier: Tier;
  model: string;
  reason: string;
  costUsd: number;
  totalUsd: number;
  summary: string;
  notes?: string[];
}): string {
  return [
    `**${o.role}** · ${o.tier} (${o.model}) · ${o.reason}`,
    '',
    o.summary,
    '',
    `Cost ${dollars(o.costUsd)} · card total ${dollars(o.totalUsd)}`,
    ...(o.notes?.length ? ['', ...o.notes] : []),
  ].join('\n');
}

function questionLines(q: BlockQuestion, i: number): string[] {
  const lines = [`${i + 1}. ${q.text}`, ...q.options.map((o) => `   - ${o}`)];
  if (q.recommendation) lines.push(`   Recommendation: ${q.recommendation}`);
  return lines;
}

export function blockedNote(questions: BlockQuestion[]): string {
  return [
    '**Blocked**: the team needs you.',
    '',
    ...questions.flatMap(questionLines),
    '',
    'Reply with a comment starting `Answer:` to unblock the card.',
  ].join('\n');
}

const listOf = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);
const finished = (h: Handoff) => h.stuck === null && h.questions.length === 0;
// Tasks in plan order, then the card-level ones; each by round.
const order = (a: Handoff, b: Handoff) =>
  (a.task === 'card' ? Infinity : a.task) - (b.task === 'card' ? Infinity : b.task) || a.round - b.round;

function recordLines(h: Handoff): string[] {
  const what = h.role === 'check' ? `Check, round ${h.round}` : `Review of task ${h.task}, round ${h.round}`;
  const verdict = listOf(h.fields.verdict).join(' ');
  return [`- ${what}: ${verdict}`, ...listOf(h.fields.findings).map((f) => `  - ${f}`)];
}

// The card's review record, for its PR and squash commit: every finished review's and check's verdict and findings,
// minor ones included. Built from the committed handoffs, so no model writes it.
export function reviewRecord(handoffs: Handoff[]): string {
  const reviews = handoffs.filter((h) => finished(h) && h.role === 'reviewer').sort(order);
  const checks = handoffs.filter((h) => finished(h) && h.role === 'check').sort(order);
  const lines = [...reviews, ...checks].flatMap(recordLines);
  return lines.length ? lines.join('\n') : 'No review or check ran on this card.';
}
