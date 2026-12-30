import { oneLine } from '../../watch/text.ts';
import { findingLine, FINDINGS_KEY } from './findings.ts';
import { QUESTION } from './handoff-lines.ts';
import { listLines, minutesInWords, valueOrListLines } from './line-format.ts';
import { headerLines, taskText } from './parties.ts';
import { fullMemoryLines, isOnSplitTask, pieceInWords, retryNoteText } from './retry-note.ts';
import type { Finding, Note, Questions, RequestedChange, RetryNote, RoleContext, RoleSpec } from './types.ts';

type UnlistedNote = Exclude<
  Note,
  { findings: unknown } | { failures: unknown } | { files: unknown } | { open: unknown } | { comments: unknown }
>;

export const NOTE_PREFIXES: Record<Note['reason'], string> = {
  'review-blocking': 'Review blocking on task <n>, round <r>:',
  'docs-blocking': 'Docs blocking:',
  'qa-failed': 'QA level <n> failed:',
  'check-blocking': 'Check blocking:',
  'land-failed': 'Land failed:',
  'ci-failed': 'CI failed:',
  conflict: 'Conflict:',
  'qa-level': 'QA level: <n>',
  'wip-saved': 'WIP saved:',
  'root-cause': 'Root cause:',
  investigate: 'Investigate:',
  'quiet-session': 'Quiet session:',
  question: 'Question:',
  'decision-needed': 'Decision needed:',
  'changes-requested': 'Changes requested:',
  'memory-full': 'Memory full:',
  'plan-piece': 'Plan the next piece:',
};

const FIX_ROUND_REASONS: readonly Note['reason'][] = [
  'review-blocking',
  'docs-blocking',
  'qa-failed',
  'check-blocking',
  'land-failed',
  'ci-failed',
  'conflict',
  'changes-requested',
];

export function isFixRound(note: Note | null): boolean {
  return note !== null && FIX_ROUND_REASONS.includes(note.reason);
}

// The Engineer's test or code can be on the branch from before the round.
export function mayHaveOldTests({ note, retryNotes }: Pick<RoleContext, 'note' | 'retryNotes'>): boolean {
  return isFixRound(note) || isOnSplitTask(retryNotes);
}

export function isOnSplitCard({ note, retryNotes }: Pick<RoleContext, 'note' | 'retryNotes'>): boolean {
  return note?.reason === 'plan-piece' || retryNotes.some(({ reason }) => reason === 'card-split');
}

export function noteText(note: Note): string {
  return [noteFirstLine(note), ...headerLines(note), ...bodyLines(note)].join('\n');
}

export function noteFileText(note: Note | null, retryNotes: readonly RetryNote[]): string | null {
  const reasons = retryNotes.toReversed().map(retryNoteText);
  const parts = note === null ? reasons : [...reasons, noteText(note)];
  return parts.length === 0 ? null : parts.join('\n\n');
}

function noteFirstLine(note: Note): string {
  const prefix = NOTE_PREFIXES[note.reason];
  if ('round' in note) return prefix.replace('task <n>', taskText(note.task)).replace('<r>', String(note.round));
  return 'level' in note ? prefix.replace('<n>', String(note.level)) : prefix;
}

function bodyLines(note: Note): string[] {
  if ('failures' in note) return [...listLines('failures', note.failures), ...findingsLines(note.findings)];
  if ('findings' in note) return findingsLines(note.findings);
  if ('files' in note) return listLines('files', note.files);
  if ('open' in note) return [`why: ${oneLine(note.why)}`, ...listLines('open', note.open)];
  if ('comments' in note) return listLines('comments', note.comments.map(requestedChangeText));
  return namedValueLines(note);
}

function findingsLines(findings: readonly Finding[]): string[] {
  return findings.length === 0 ? [] : listLines(FINDINGS_KEY, findings.map(findingLine));
}

function requestedChangeText({ n, author, text, place, decided }: RequestedChange): string {
  const where = place === null ? '' : ` on ${place.file}${place.line === null ? '' : `:${place.line}`}`;
  const decidedLines = decided === null ? [] : [`decided: ${decided}`];
  return [`P${n} by ${author}${where}`, `comment: ${text}`, ...decidedLines].join('\n');
}

function namedValueLines(note: UnlistedNote): string[] {
  switch (note.reason) {
    case 'land-failed':
      return [`detail: ${note.detail}`];
    case 'ci-failed':
      return [...listLines('checks', note.checks), `log: ${note.log}`];
    case 'wip-saved':
      return [`commit: ${note.commit}`];
    case 'investigate':
      return [`problem: ${note.problem}`];
    case 'quiet-session':
      return quietSessionLines(note);
    case 'question':
      return questionLines(note.questions);
    case 'memory-full':
      return fullMemoryLines(note);
    case 'plan-piece':
      return [`piece: ${pieceInWords(note)}`];
    case 'qa-level':
    case 'root-cause':
      return [];
  }
}

function quietSessionLines(note: Extract<Note, { reason: 'quiet-session' }>): string[] {
  return [
    `quiet for: ${minutesInWords(note.quietMinutes)}`,
    `running now: ${note.runningNow ?? 'none'}`,
    `log: ${note.log}`,
    `worktree: ${note.worktree}`,
    `last look: ${note.lastLook ?? 'none'}`,
  ];
}

function questionLines(questions: Questions): string[] {
  return valueOrListLines(QUESTION, questions);
}

export function findingIdsOf(note: Note | null): string[] {
  return note !== null && 'findings' in note ? note.findings.map(({ id }) => id) : [];
}

// A role answers only its own findings: a Tech writer who fixes what the Check found answers none.
export function idsToAnswer(note: Note | null, prefix: RoleSpec['findingPrefix']): string[] {
  return prefix === null ? [] : findingIdsOf(note).filter((id) => id.startsWith(prefix));
}
