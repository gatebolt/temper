import { findingLine } from './findings.ts';
import type { Note } from './types.ts';

type UnlistedNote = Exclude<Note, { findings: unknown } | { failures: unknown } | { files: unknown }>;

export const NOTE_PREFIXES: Record<Note['reason'], string> = {
  'review-blocking': 'Review blocking on task <n>, round <r>:',
  'docs-blocking': 'Docs blocking:',
  'qa-failed': 'QA level <n> failed:',
  'check-blocking': 'Check blocking:',
  'land-failed': 'Land failed:',
  'ci-failed': 'CI failed:',
  conflict: 'Conflict:',
  answer: 'Answer:',
  'qa-level': 'QA level: <n>',
  'wip-saved': 'WIP saved:',
  'root-cause': 'Root cause:',
  investigate: 'Investigate:',
  question: 'Question:',
};

export function noteText(note: Note): string {
  return [noteFirstLine(note), ...bodyLines(note)].join('\n');
}

export function noteFirstLine(note: Note): string {
  const prefix = NOTE_PREFIXES[note.reason];
  if ('round' in note) return prefix.replace('<n>', String(note.task)).replace('<r>', String(note.round));
  return 'level' in note ? prefix.replace('<n>', String(note.level)) : prefix;
}

function bodyLines(note: Note): string[] {
  if ('findings' in note) return listed(note.findings.map(findingLine));
  if ('failures' in note) return listed(note.failures);
  if ('files' in note) return listed(note.files);
  return freeTextLines(note);
}

function listed(items: readonly string[]): string[] {
  return items.map((item) => `- ${item}`);
}

function freeTextLines(note: UnlistedNote): string[] {
  switch (note.reason) {
    case 'land-failed':
      return [note.detail];
    case 'ci-failed':
      return [note.log];
    case 'answer':
      return [note.text];
    case 'wip-saved':
      return [note.commit];
    case 'investigate':
      return [note.about];
    case 'question':
      return [`from: ${note.from}`, note.question];
    case 'qa-level':
    case 'root-cause':
      return [];
  }
}

export function findingIdsOf(note: Note | null): string[] {
  return note !== null && 'findings' in note ? note.findings.map(({ id }) => id) : [];
}
