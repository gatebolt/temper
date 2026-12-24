import { blockingIn } from '../roles/field-checks.ts';
import { qaFailures } from '../roles/qa.ts';
import type { DoneHandoff, Finding, Note, NoteHeader, QaLevel, Role, TaskRef } from '../types.ts';
import type { FailedWork, LandingFailure } from './history.ts';

const QA_LEVEL: QaLevel = 1;

export function engineerNote(failed: FailedWork, round: number): Note {
  if (failed.kind === 'landing-failed') return landingNote(failed.failure, round);
  const { handoff } = failed;
  if (handoff.role === 'qa') return qaFailedNote('engineer', qaFailures(handoff).product, [], round);
  return findingsNote(handoff, 'engineer', blockingIn(handoff.findings), round);
}

export function ownFindingsNote(last: DoneHandoff, round: number): Note | null {
  return last.findings.length === 0 ? null : findingsNote(last, last.role, last.findings, round);
}

export function docsFailedNote(failures: readonly string[], last: DoneHandoff, round: number): Note {
  return qaFailedNote('tech-writer', failures, last.findings, round);
}

export function qaLevelNote(round: number): Note {
  return { from: 'watcher', to: 'qa', about: workOf('card', round), reason: 'qa-level', level: QA_LEVEL };
}

function findingsNote(judged: DoneHandoff, to: Role, listed: readonly Finding[], round: number): Note {
  const { role, task } = judged;
  const header: NoteHeader = { from: role, to, about: workOf(task, round) };
  const findings = atLeastOne(listed);
  switch (role) {
    case 'reviewer':
      return { ...header, reason: 'review-blocking', task, round: judged.round, findings };
    case 'tech-writer':
      return { ...header, reason: 'docs-blocking', findings };
    case 'check':
      return { ...header, reason: 'check-blocking', findings };
    default:
      throw new Error(`the role ${role} does not judge work, but its report has findings`);
  }
}

function qaFailedNote(to: Role, failures: readonly string[], findings: Finding[], round: number): Note {
  const header: NoteHeader = { from: 'qa', to, about: workOf('card', round) };
  return { ...header, reason: 'qa-failed', level: QA_LEVEL, failures: atLeastOne(failures), findings };
}

function landingNote(failure: LandingFailure, round: number): Note {
  const header: NoteHeader = { from: 'watcher', to: 'engineer', about: workOf('card', round) };
  switch (failure.reason) {
    case 'land-failed':
      return { ...header, reason: failure.reason, detail: failure.detail };
    case 'ci-failed':
      return { ...header, reason: failure.reason, log: failure.log };
    case 'conflict':
      return { ...header, reason: failure.reason, files: failure.files };
  }
}

function workOf(task: TaskRef, round: number): NoteHeader['about'] {
  return { role: null, task, round };
}

function atLeastOne<T>([first, ...rest]: readonly T[]): [T, ...T[]] {
  if (first === undefined) throw new Error('a note about a failure must say what failed');
  return [first, ...rest];
}
