import { findingLine, FINDINGS_KEY } from './findings.ts';
import { QUESTION } from './handoff-lines.ts';
import { headerLines, taskText } from './header.ts';
import { listLines, valueOrListLines } from './line-parts.ts';
import { restartText } from './restart.ts';
import type { Note, Restart } from './types.ts';

type QuietNote = Extract<Note, { reason: 'quiet-session' }>;
type NoteWithoutFixList = Exclude<
  Note,
  { findings: unknown } | { failures: unknown } | { changes: unknown } | { files: unknown }
>;

const NOTHING = 'none';

export const NOTE_PREFIXES: Record<Note['reason'], string> = {
  'root-cause': 'Root cause:',
  investigate: 'Investigate:',
  'quiet-session': 'Quiet session:',
  'fault-found': 'Fault found:',
  question: 'Question:',
  'decision-needed': 'Decision needed:',
  'review-blocking': 'Review blocking on task <n>, round <r>:',
  'docs-blocking': 'Docs blocking:',
  'check-blocking': 'Check blocking:',
  'qa-failed': 'QA level <n> failed:',
  'qa-level': 'QA level: <n>',
  'changes-requested': 'Changes requested:',
  'land-failed': 'Land failed:',
  'ci-failed': 'CI failed:',
  conflict: 'Conflict:',
};

export function noteText(note: Note | null, restarts: readonly Restart[] = []): string {
  const job = note === null ? [] : [jobText(note)];
  return [...restarts.map(restartText), ...job].join('\n\n');
}

export function noteFirstLine(note: Note | null, restarts: readonly Restart[] = []): string {
  return noteText(note, restarts).split('\n')[0];
}

function jobText(note: Note): string {
  return [prefixOf(note), ...headerLines(note), ...bodyLines(note)].join('\n');
}

function prefixOf(note: Note): string {
  const prefix = NOTE_PREFIXES[note.reason];
  if ('round' in note) return prefix.replace('task <n>', taskText(note.task)).replace('<r>', String(note.round));
  return 'level' in note ? prefix.replace('<n>', String(note.level)) : prefix;
}

function bodyLines(note: Note): string[] {
  if ('findings' in note) {
    const why = 'why' in note ? [`why: ${note.why}`] : [];
    return [...why, ...listLines(FINDINGS_KEY, note.findings.map(findingLine))];
  }
  if ('failures' in note) return listLines('failures', note.failures);
  if ('changes' in note) return listLines('changes', note.changes);
  if ('files' in note) return listLines('files', note.files);
  return linesWithoutFixList(note);
}

function linesWithoutFixList(note: NoteWithoutFixList): string[] {
  switch (note.reason) {
    case 'investigate':
      return [`problem: ${note.problem}`];
    case 'quiet-session':
      return quietLines(note);
    case 'fault-found':
      return [`cause: ${note.cause}`, ...listLines('evidence', note.evidence)];
    case 'question':
      return valueOrListLines(QUESTION, note.questions);
    case 'land-failed':
      return [`detail: ${note.detail}`];
    case 'ci-failed':
      return [`log: ${note.log}`];
    case 'qa-level':
    case 'root-cause':
      return [];
  }
}

function quietLines({ quietMinutes, runningNow, log, lastLook }: QuietNote): string[] {
  return [
    `quiet for: ${quietMinutes} minutes`,
    `running now: ${runningNow ?? NOTHING}`,
    `log: ${log}`,
    `last look: ${lastLook ?? NOTHING}`,
  ];
}

export function findingIdsOf(note: Note | null): string[] {
  return note !== null && 'findings' in note ? note.findings.map(({ id }) => id) : [];
}
