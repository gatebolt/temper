import type { Finding, QaLevel, Role } from './types.ts';

export type Note =
  | { reason: 'review-blocking'; task: number; round: number; findings: [Finding, ...Finding[]] }
  | { reason: 'docs-blocking'; findings: [Finding, ...Finding[]] }
  | { reason: 'qa-failed'; level: QaLevel; failures: [string, ...string[]] }
  | { reason: 'check-blocking'; findings: [Finding, ...Finding[]] }
  | { reason: 'land-failed'; detail: string }
  | { reason: 'ci-failed'; log: string }
  | { reason: 'conflict'; files: [string, ...string[]] }
  | { reason: 'answer'; text: string }
  | { reason: 'qa-level'; level: QaLevel }
  | { reason: 'wip-saved'; commit: string }
  | { reason: 'root-cause' }
  | { reason: 'investigate'; about: string }
  | { reason: 'question'; from: Role; question: string };

export function findingIdsOf(note: Note | null): string[] {
  return note !== null && 'findings' in note ? note.findings.map(({ id }) => id) : [];
}
