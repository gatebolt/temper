import assert from 'node:assert/strict';
import { NEW_CARD, type CardFacts, type Counters } from '../../lib/team/core/decisions/types.ts';
import { readDoneHandoff } from '../../lib/team/core/done-handoff.ts';
import { findingLine, FINDINGS_KEY, NO_FINDINGS, PREVIOUS_KEY } from '../../lib/team/core/findings.ts';
import { fileOfLocation } from '../../lib/team/core/line-parts.ts';
import type { PlanTask } from '../../lib/team/core/plan.ts';
import { ROLE_SPECS } from '../../lib/team/core/role-table.ts';
import { TEST_FAILED } from '../../lib/team/core/roles/engineer.ts';
import { blockingIn } from '../../lib/team/core/roles/field-checks.ts';
import type {
  BlockingFinding,
  DoneHandoff,
  Fields,
  Finding,
  HandoffFacts,
  Note,
  NoteHeader,
  PreviousAnswer,
  Role,
  TaskRef,
} from '../../lib/team/core/types.ts';
import { SUMMARY } from './handoff-text.ts';

const GATE = 'pnpm test';
const RANGE = '9b2e0d1..4f1c2ab';
const CODE_FILE = 'lib/export/csv.ts';
const TEST_FILE = 'test/export-csv.test.ts';
const DOC_FILE = 'README.md';
const TEST_COMMAND = `node --test ${TEST_FILE}`;
const CRITERIA = ['C1', 'C2'];
export const BIG_CARD_CRITERIA = [...CRITERIA, 'C3', 'C4'];
const C1_PASSED = 'C1 pass — the file downloads';
const C2_PASSED = 'C2 pass — a comma is quoted';
const DOCS_PASSED = 'pass — the README is right';
export const C2_FAILED = 'C2 fail — a comma splits a field';
export const DOCS_FAILED = 'fail — the README names no flag';

export const TASK_3: PlanTask = { n: 3, name: 'New', model: 'Haiku', reason: 'one file', files: [], criteria: [] };
export const TASKS_STARTED: Counters['taskStarts'] = [
  { task: 1, commit: 'start1' },
  { task: 2, commit: 'start2' },
];
export const COUNTERS: Counters = { ...NEW_CARD, taskStarts: [...TASKS_STARTED, { task: 'card', commit: 'startC' }] };
export const R1: BlockingFinding = { id: 'R1', severity: 'blocking', location: `${CODE_FILE}:12`, text: 'no quotes' };
export const W1: BlockingFinding = {
  id: 'W1',
  severity: 'blocking',
  location: 'lib/cli.ts:40',
  text: 'no flag in help',
};
export const C1: BlockingFinding = { id: 'C1', severity: 'blocking', location: `${CODE_FILE}:4`, text: 'two owners' };

const ROLES_THAT_CHANGE_NO_FILE: readonly Role[] = ['researcher', 'architect', 'tech-lead', 'qa', 'investigator'];

export const CHORE_BUILD: Fields = { commit: '4f1c2ab', 'test-passed-after-code': [`${TEST_COMMAND} — 3 pass`] };

const USUAL_FIELDS: Record<Role, Fields> = {
  researcher: {
    topic: 'Which job queue fits?',
    research: '.scratch/export-csv/research/job-queue.md',
    sources: ['https://example.com/queue — "It needs no new service"'],
    options: ['BullMQ', 'pg-boss'],
    recommendation: 'pg-boss',
  },
  architect: { design: '.scratch/export-csv/design.md', files: '4' },
  'tech-lead': { points: '3', plan: '.scratch/export-csv/plan.md', tasks: '2' },
  engineer: { ...CHORE_BUILD, [TEST_FAILED.key]: [`${TEST_COMMAND} — 1 fail`] },
  reviewer: { diff: RANGE },
  'tech-writer': { commit: 'c07d5e9', docs: [DOC_FILE] },
  qa: {
    level: '1',
    result: 'pass',
    criteria: [C1_PASSED, C2_PASSED],
    docs: DOCS_PASSED,
    screenshots: 'none',
  },
  check: { gates: [`${GATE} — 42 pass`] },
  investigator: {
    cause: 'toCsv never quotes a field',
    reproduce: `${TEST_COMMAND} — 1 fail`,
    evidence: [`${CODE_FILE}:12 — the fields are joined as they are`],
    structure: 'no',
  },
};

export function card(changes: Partial<CardFacts> = {}): CardFacts {
  (changes.handoffs ?? []).forEach(assertAnswersLastFindings);
  return {
    type: 'story',
    labels: [],
    criteria: CRITERIA,
    base: 'main',
    headCommit: 'head999',
    handoffs: [],
    plan: [
      { n: 1, name: 'Write the CSV', model: 'Haiku', reason: 'one file', files: [CODE_FILE], criteria: ['C1'] },
      { n: 2, name: 'Quote the fields', model: 'Sonnet', reason: 'two files', files: [CODE_FILE], criteria: ['C2'] },
    ],
    qaFile: 'present',
    dependsOnBlocked: false,
    isSplitPiece: false,
    costUsd: 0,
    costLimitUsd: null,
    freshSessionId: 's-next',
    ...changes,
  };
}

function assertAnswersLastFindings(handoff: DoneHandoff, at: number, handoffs: readonly DoneHandoff[]): void {
  const last = handoffs.slice(0, at).findLast(({ role, task }) => role === handoff.role && task === handoff.task);
  if (last === undefined || blockingIn(last.findings).length === 0) return;
  assert.deepEqual(idsOf(handoff.previous), idsOf(last.findings), `${handoff.sessionId} answers its last findings`);
}

function idsOf(items: readonly { id: string }[]): string[] {
  return items.map(({ id }) => id);
}

export function fixed({ id }: Finding): PreviousAnswer {
  return { id, status: 'fixed', text: '' };
}

export function still({ id, text }: Finding): PreviousAnswer {
  return { id, status: 'still', text };
}

export function failedQa(round: number, { product, docs }: { product: boolean; docs: boolean }): DoneHandoff {
  return done('qa', 'card', round, {
    level: '1',
    result: 'fail',
    criteria: [C1_PASSED, product ? C2_FAILED : C2_PASSED],
    docs: docs ? DOCS_FAILED : DOCS_PASSED,
    screenshots: product ? ['c2-split.png'] : 'none',
  });
}

// The role's own rules read the fields, so a test cannot rest on a handoff no role could write.
export function done(
  role: Role,
  task: TaskRef,
  round: number,
  fields: Fields = USUAL_FIELDS[role],
  findings: readonly Finding[] = [],
  previous: readonly PreviousAnswer[] = [],
): DoneHandoff {
  const written = { ...fields, ...judgementFields(role, findings, previous) };
  const start = { role, task, round, sessionId: `${role}-${task}-r${round}`, summary: SUMMARY };
  const handoff = readDoneHandoff(ROLE_SPECS[role], start, written, factsBehind(role, written, findings, previous));
  if ('refused' in handoff) throw new Error(`no ${role} could write this handoff: ${handoff.refused}`);
  return handoff;
}

export const PLANNED: readonly DoneHandoff[] = [done('architect', 'card', 1), done('tech-lead', 'card', 1)];
export const BUILT: readonly DoneHandoff[] = [
  ...PLANNED,
  done('engineer', 1, 1),
  done('reviewer', 1, 1),
  done('engineer', 2, 1),
  done('reviewer', 2, 1),
];
export const DOCUMENTED: readonly DoneHandoff[] = [...BUILT, done('tech-writer', 'card', 1)];
export const TESTED: readonly DoneHandoff[] = [...DOCUMENTED, done('qa', 'card', 1)];

export const TASK_3_BUILT: readonly DoneHandoff[] = [done('engineer', 3, 1), done('reviewer', 3, 1)];

function judgementFields(role: Role, findings: readonly Finding[], previous: readonly PreviousAnswer[]): Fields {
  const isBlocking = blockingIn(findings).length > 0;
  return {
    ...(role === 'reviewer' || role === 'check' ? { verdict: isBlocking ? 'blocking' : 'clean' } : {}),
    ...(role === 'check' && isBlocking ? { ask: 'architect' } : {}),
    ...(ROLE_SPECS[role].findingPrefix === null
      ? {}
      : { [FINDINGS_KEY]: findings.length === 0 ? NO_FINDINGS : findings.map(findingLine) }),
    ...(previous.length === 0 ? {} : { [PREVIOUS_KEY]: previous.map(answerLine) }),
  };
}

function answerLine({ id, status, text }: PreviousAnswer): string {
  return status === 'fixed' ? `${id} fixed` : `${id} still — ${text}`;
}

function factsBehind(
  role: Role,
  fields: Fields,
  findings: readonly Finding[],
  previous: readonly PreviousAnswer[],
): HandoffFacts {
  return {
    cardType: role === 'engineer' && fields[TEST_FAILED.key] === undefined ? 'chore' : 'story',
    criteria: role === 'tech-lead' ? BIG_CARD_CRITERIA : CRITERIA,
    note: noteBehind(role, fields, previous),
    designFiles: null,
    changedFiles: changedFilesBehind(role, findings),
    reviewRange: role === 'reviewer' ? RANGE : null,
    gates: [GATE],
  };
}

function changedFilesBehind(role: Role, findings: readonly Finding[]): string[] {
  if (ROLES_THAT_CHANGE_NO_FILE.includes(role)) return [];
  if (role === 'tech-writer') return [DOC_FILE];
  return [CODE_FILE, TEST_FILE, ...blockingIn(findings).map(({ location }) => fileOfLocation(location))];
}

function noteBehind(role: Role, fields: Fields, previous: readonly PreviousAnswer[]): Note | null {
  const header: NoteHeader = { from: 'watcher', to: role, about: { role: null, task: 'card', round: 1 } };
  if (fields.answer !== undefined) return { ...header, from: 'engineer', reason: 'question', questions: ['Why?'] };
  if (fields.look !== undefined)
    return { ...header, reason: 'quiet-session', quietMinutes: 15, runningNow: null, log: 'a.jsonl', lastLook: null };
  if (fields.reproduce !== undefined) return { ...header, reason: 'root-cause' };
  const [first, ...rest] = previous.map(({ id, text }): Finding => ({ id, severity: 'minor', location: null, text }));
  return previous.length === 0 ? null : { ...header, reason: 'check-blocking', findings: [first, ...rest] };
}
