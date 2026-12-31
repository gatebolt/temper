import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { BranchReports } from '../../lib/team/core/decisions/branch-texts.ts';
import {
  isDecision,
  type CardEvent,
  type CommitRange,
  type LandingFailure,
  type Progress,
  type RoundSoFar,
} from '../../lib/team/core/decisions/history.ts';
import { nextStep, type Step } from '../../lib/team/core/decisions/next-step.ts';
import { piecesOf } from '../../lib/team/core/decisions/pieces.ts';
import { walkTheChain, type Elsewhere } from '../../lib/team/core/decisions/walk-the-chain.ts';
import { DOCS_SECTION, docsCriterionLine } from '../../lib/team/core/docs-criteria.ts';
import { FINDINGS_KEY, findingLine, NO_FINDINGS, PREVIOUS_KEY } from '../../lib/team/core/findings.ts';
import { handoffName } from '../../lib/team/core/handoff-name.ts';
import { readAcceptedReport } from '../../lib/team/core/handoff.ts';
import { listLines, valueOrListLines } from '../../lib/team/core/line-format.ts';
import { aboutText } from '../../lib/team/core/parties.ts';
import { readAcceptedPlan, type PlanTask } from '../../lib/team/core/plan.ts';
import { ROLE_SPECS } from '../../lib/team/core/role-table.ts';
import { progressLines } from '../../lib/team/core/ticket/progress.ts';
import { readProgress, type RecordedPlace } from '../../lib/team/core/ticket/read-progress.ts';
import type { DocsCriterion, DoneHandoff, HandoffName, PrComment, QuestionHandoff } from '../../lib/team/core/types.ts';
import { startLines } from './handoff-text.ts';

type Written = { name: HandoffName; text: string; at: string };
type EndedRound = Extract<CardEvent, { kind: 'round' | 'answered' | 'gate-in-doubt' }>;
export type CardOnBranch = {
  progress: Progress;
  recorded: RecordedPlace;
  reports: BranchReports;
  elsewhere: Elsewhere;
};

const DESIGN = '## Files\n\n- lib/a.ts — new — does it all\n';

const hashOf = (name: string) => createHash('sha1').update(name).digest('hex');
export const commitOf = hashOf;
export const sessionOf = (name: string) =>
  hashOf(name).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5');

export function planText(tasks: readonly PlanTask[], docsCriteria: readonly DocsCriterion[] = []): string {
  const docsSection =
    docsCriteria.length === 0
      ? ''
      : [DOCS_SECTION, ...docsCriteria.map((one) => `- ${docsCriterionLine(one)}`), '', ''].join('\n');
  const taskLines = tasks
    .flatMap(({ n, name, model, reason, files, tests, proof, criteria }) => [
      `### Task ${n}: ${name}`,
      `- Model: ${model} — ${reason}`,
      `- Files: ${files.join(', ')}`,
      `- Tests: ${tests.join(', ') || 'none'}`,
      `- Proof: ${proof ?? 'none'}`,
      `- Criteria: ${criteria.join(', ') || 'C1'}`,
      '',
    ])
    .join('\n');
  return `${docsSection}${taskLines}`;
}

function reportText(handoff: DoneHandoff | QuestionHandoff): string {
  const { role, task, round, summary } = handoff;
  const to = handoff.kind === 'question' ? handoff.to : 'watcher';
  const start = startLines(role, { to, about: aboutText({ role: null, task, round }), summary });
  const lines = handoff.kind === 'question' ? valueOrListLines('question', handoff.questions) : doneLines(handoff);
  return [...start, ...lines, 'done'].join('\n');
}

function doneLines({ role, fields, findings, previous }: DoneHandoff): string[] {
  const others = Object.entries(fields).filter(([key]) => key !== FINDINGS_KEY && key !== PREVIOUS_KEY);
  const lines = others.flatMap(([key, value]) =>
    typeof value === 'string' ? [`${key}: ${value}`] : listLines(key, value),
  );
  if (ROLE_SPECS[role].findingPrefix === null) return lines;
  const found =
    findings.length === 0 ? [`${FINDINGS_KEY}: ${NO_FINDINGS}`] : listLines(FINDINGS_KEY, findings.map(findingLine));
  const answered = previous.map(({ id, status, text }) =>
    status === 'fixed' ? `${id} fixed` : `${id} still — ${text}`,
  );
  return [...lines, ...found, ...(answered.length === 0 ? [] : listLines(PREVIOUS_KEY, answered))];
}

// A real Architect and Tech lead say where the design and the plan are.
function withPlanningKey(handoff: DoneHandoff): DoneHandoff {
  const { role, fields } = handoff;
  if (isDecision(handoff) || fields.comments !== undefined || fields.differently !== undefined) return handoff;
  if (role === 'architect') return { ...handoff, fields: { ...fields, design: 'design.md', files: '1' } };
  return role === 'tech-lead' ? { ...handoff, fields: { ...fields, plan: 'plan.md' } } : handoff;
}

function asWritten<T extends DoneHandoff | QuestionHandoff>(handoff: T, at: string, written: Written[]): T {
  const { role, task, round, sessionId } = handoff;
  const name = { role, task, round, sessionId };
  const text = reportText(handoff);
  written.push({ name, text, at });
  const read = readAcceptedReport(name, text);
  assert.ok(
    !('refused' in read) && read.kind === handoff.kind,
    `${handoffName(name)}: ${JSON.stringify(read)}\n${text}`,
  );
  return read as T;
}

function realSoFar(soFar: RoundSoFar): RoundSoFar {
  return {
    ...soFar,
    startCommit: commitOf(soFar.startCommit),
    sessions: soFar.sessions.map(sessionOf),
    failedTries: soFar.failedTries.map((one) => ({ ...one, sessionId: sessionOf(one.sessionId) })),
  };
}

function realRound({ kind, handoff, startCommit, endCommit }: EndedRound, written: Written[]): CardEvent {
  const end = commitOf(endCommit);
  const named = withPlanningKey({ ...handoff, sessionId: sessionOf(handoff.sessionId) });
  return { kind, handoff: asWritten(named, end, written), startCommit: commitOf(startCommit), endCommit: end };
}

function realRange({ from, to }: CommitRange): CommitRange {
  return { from: commitOf(from), to: commitOf(to) };
}

function realFailure(failure: LandingFailure): LandingFailure {
  return failure.reason === 'ci-failed' ? { ...failure, commit: commitOf(failure.commit) } : failure;
}

// In the tests all questions end at the same commit and all answers are the same comment, so the place in the list makes
// them differ.
function realEvent(event: CardEvent, index: number, written: Written[]): CardEvent {
  switch (event.kind) {
    case 'round':
    case 'answered':
    case 'gate-in-doubt':
      return realRound(event, written);
    case 'asked': {
      const endCommit = commitOf(`${event.endCommit}, event ${index}`);
      const soFar = realSoFar(event.soFar);
      const handoff = { ...event.handoff, sessionId: soFar.sessions.at(-1) ?? '' };
      return { kind: 'asked', handoff: asWritten(handoff, endCommit, written), soFar, endCommit };
    }
    case 'stopped':
      return { kind: 'stopped', soFar: event.soFar === null ? null : realSoFar(event.soFar) };
    case 'memory-full':
      return { ...event, soFar: realSoFar(event.soFar), tip: commitOf(event.tip) };
    case 'user-answered':
      return { ...event, comments: event.comments.map((id) => `${id}-${index}`) };
    case 'base-merged':
      return event.intoRound === undefined ? event : { ...event, intoRound: realRange(event.intoRound) };
    case 'others-committed':
      return { kind: 'others-committed', ...realRange(event) };
    case 'piece-dropped':
      return { ...event, undone: event.undone === null ? null : realRange(event.undone) };
    case 'landing-failed':
      return { kind: 'landing-failed', failure: realFailure(event.failure) };
    default:
      return event;
  }
}

function commitsIn(event: CardEvent): string[] {
  switch (event.kind) {
    case 'round':
    case 'answered':
    case 'gate-in-doubt':
      return [event.startCommit, event.endCommit];
    case 'asked':
      return [event.soFar.startCommit, event.endCommit];
    case 'stopped':
      return event.soFar === null ? [] : [event.soFar.startCommit];
    case 'memory-full':
      return [event.soFar.startCommit, event.tip];
    case 'base-merged':
      return event.intoRound === undefined ? [] : [event.intoRound.from, event.intoRound.to];
    case 'others-committed':
      return [event.from, event.to];
    case 'piece-dropped':
      return event.undone === null ? [] : [event.undone.from, event.undone.to];
    case 'landing-failed':
      return event.failure.reason === 'ci-failed' ? [event.failure.commit] : [];
    default:
      return [];
  }
}

function branchWith(events: readonly CardEvent[], written: readonly Written[], plan: string | null): BranchReports {
  const [base, tip] = [commitOf('base'), commitOf('tip')];
  const commits = [...new Set([base, ...events.flatMap(commitsIn), tip])];
  const isUpTo = (at: string) => (one: Written) => commits.indexOf(one.at) <= commits.indexOf(at);
  return {
    base,
    tip,
    fullCommit: (short) => commits.find((commit) => commit.startsWith(short)) ?? null,
    report: (name, at) =>
      written.filter(isUpTo(at)).findLast((one) => handoffName(one.name) === handoffName(name))?.text ?? null,
    plan: () => plan,
    design: () => DESIGN,
    all: () => written.map(({ name, at }) => ({ name, commit: at })),
    filesSince: () => [],
  };
}

function writtenAndRead(events: readonly CardEvent[]): RecordedPlace {
  const place = { ticket: 'KAN-12', branch: 'feat/KAN-12-export', because: 'it was built', next: 'nothing' };
  const read = readProgress(progressLines({ ...place, events, now: { kind: 'temper' } }));
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  return read;
}

// The names in the events become commits and session ids, the same for the same name, and each report is one that was
// written and read.
export function cardOnBranch({ plan, events }: Progress): CardOnBranch {
  const written: Written[] = [];
  const real = events.map((event, index) => realEvent(event, index, written));
  const text = plan === null ? null : planText(plan.tasks, plan.docsCriteria);
  const readPlan = text === null ? null : readAcceptedPlan(text);
  assert.ok(readPlan === null || !('refused' in readPlan), JSON.stringify(readPlan));
  const answers = real.flatMap((event): [string, string][] =>
    event.kind === 'user-answered' ? event.comments.map((id) => [id, event.answer]) : [],
  );
  const prComments = real.flatMap((event): [string, PrComment][] =>
    event.kind === 'commented' ? event.comments.map((comment) => [comment.id, comment]) : [],
  );
  return {
    progress: { plan: readPlan, events: real },
    recorded: writtenAndRead(real),
    reports: branchWith(real, written, text),
    elsewhere: { answers: new Map(answers), prComments: new Map(prComments) },
  };
}

// Two things are not on the card: the CI log, and why a model was chosen.
function withoutCiLogs({ plan, events }: Progress): Progress {
  const withoutLog = (event: CardEvent): CardEvent =>
    event.kind === 'landing-failed' && event.failure.reason === 'ci-failed'
      ? { ...event, failure: { ...event.failure, log: '' } }
      : event;
  return { plan, events: events.map(withoutLog) };
}

function withoutReasons(step: Step): Step {
  if (step.kind !== 'run') return step;
  const { soFar } = step;
  return {
    ...step,
    reason: '',
    soFar: soFar === null ? null : { ...soFar, reason: '' },
  };
}

export function assertGoesOnTheSame(progress: Progress): void {
  assertGoesOnFrom(cardOnBranch(progress));
}

export function assertGoesOnFrom({ progress, recorded, reports, elsewhere }: CardOnBranch): void {
  const walk = walkTheChain(recorded, reports, elsewhere);
  assert.ok(!('refused' in walk), 'refused' in walk ? walk.refused : '');
  assert.equal(walk.unclear, null);
  const [before, after] = [progress, walk.progress].map(withoutCiLogs).map(nextStep).map(withoutReasons);
  assert.deepEqual(after, before);
  assert.deepEqual(piecesOf(walk.progress), piecesOf(progress));
}
