import type { HandoffFacts, Invocation, Note, NoteFile, NoteHeader, Restart, Role } from '../../lib/team/core/types.ts';

type Changes = Partial<Pick<HandoffFacts, 'cardType'>> & (NoteFile | Record<never, never>);

const RANGE = '9b2e0d1..4f1c2ab';

export function invocation(role: Role, changes: Changes = {}): Invocation {
  return {
    ...(role === 'reviewer' ? { role, reviewRange: RANGE } : { role, reviewRange: null }),
    ticket: 'KAN-12',
    slug: 'export-csv',
    task: 2,
    round: 1,
    sessionId: 's7',
    base: 'main',
    cardType: 'story',
    note: null,
    restarts: [],
    notePath: null,
    gates: ['pnpm typecheck', 'pnpm test'],
    ...changes,
  };
}

export function noteFile(note: Note | null, restarts: readonly Restart[] = []): NoteFile {
  return { note, restarts, notePath: '.scratch/export-csv/note.md' };
}

const toInvestigator: NoteHeader = {
  from: 'watcher',
  to: 'investigator',
  about: { role: null, task: 'card', round: 1 },
};
export const rootCauseNote: Note = { ...toInvestigator, reason: 'root-cause' };
export const investigateNote: Note = { ...toInvestigator, reason: 'investigate', problem: 'x' };

export const reviewNote: Note = {
  from: 'reviewer',
  to: 'reviewer',
  about: { role: 'engineer', task: 2, round: 2 },
  reason: 'review-blocking',
  task: 2,
  round: 1,
  findings: [
    { id: 'R1', severity: 'blocking', location: 'lib/export/csv.ts:12', text: 'a comma splits a field' },
    { id: 'R2', severity: 'minor', location: null, text: 'the test name is vague' },
  ],
};

export const retry: Restart = {
  from: 'watcher',
  to: 'reviewer',
  about: { role: 'reviewer', task: 2, round: 2 },
  reason: 'retry',
  attempt: 2,
  why: 'the session crashed',
  savedCommit: null,
};

export function questionTo(role: 'architect' | 'tech-lead'): Note {
  return {
    from: 'engineer',
    to: role,
    about: { role: null, task: 2, round: 1 },
    reason: 'question',
    questions: ['Its own file?'],
  };
}

export function decisionFor(role: 'architect' | 'tech-lead'): Note {
  return {
    from: 'watcher',
    to: role,
    about: { role: 'engineer', task: 2, round: 3 },
    reason: 'decision-needed',
    why: 'the same finding is still open after 2 rounds',
    findings: [],
  };
}

export const quietNote: Note = {
  ...toInvestigator,
  reason: 'quiet-session',
  quietMinutes: 15,
  runningNow: null,
  log: 'a.jsonl',
  lastLook: null,
};
