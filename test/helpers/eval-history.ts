import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { eventsAtStart } from '../../lib/team/core/decisions/built-as.ts';
import type { CardEvent, Progress, RoundSoFar } from '../../lib/team/core/decisions/history.ts';
import { nextStep } from '../../lib/team/core/decisions/next-step.ts';
import { splitToMake } from '../../lib/team/core/decisions/pieces.ts';
import type { RoleStep } from '../../lib/team/core/decisions/role-step.ts';
import { readHandoff } from '../../lib/team/core/handoff.ts';
import { parseHandoffName } from '../../lib/team/core/handoff-name.ts';
import { readPlan, type PlanTask } from '../../lib/team/core/plan.ts';
import type { CardSplitNote, HandoffFacts, NoTestsPlannedNote, RetryNote, Role } from '../../lib/team/core/types.ts';
import { LABEL } from '../../lib/workflow.ts';
import { handoffFacts, readEvalCase, type EvalCase } from '../../scripts/eval-case.ts';
import { tempDir } from './temp-dir.ts';

export type CaseStart = { workspace: string; progress: Progress; step: RoleStep };

const WHAT_IS_UNCLEAR: Record<string, string> = {
  'architect-unclear-place': 'The Engineer (task 1, round 1): its report is not in the branch',
  'architect-cannot-tell': 'QA (the whole card, round 1): its report is not in the branch',
};

export function outputOf(workspace: string, command: string, args: string[]): string {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd: workspace, encoding: 'utf8' });
  assert.equal(status, 0, stderr);
  return stdout;
}

const EVENT_OF_OWN_STEP = { 'merge-base': 'base-merged', 'clear-scratch': 'scratch-cleared' } as const;

// Adds the steps that temper itself takes before the role's.
function runStep(plan: Progress['plan'], events: CardEvent[]): RoleStep {
  let step = nextStep({ plan, events });
  while (step.kind === 'merge-base' || step.kind === 'clear-scratch') {
    events.push({ kind: EVENT_OF_OWN_STEP[step.kind] });
    step = nextStep({ plan, events });
  }
  assert.ok(step.kind === 'run', step.kind);
  return step;
}

// The comments of a note, as they came from the pull request.
function commentsOf({ invocation }: EvalCase): CardEvent[] {
  const { note } = invocation;
  if (note?.reason !== 'changes-requested') return [];
  const [first, ...others] = note.comments.map(({ n, author, text, place }) => ({
    id: `comment-${n}`,
    author,
    text,
    place,
  }));
  return [{ kind: 'ready-to-merge' }, { kind: 'commented', comments: [first, ...others] }];
}

// The full memory that the case starts after, with the commits that its note names.
function fullMemoryOf({ invocation }: EvalCase, atWork: RoleStep): CardEvent[] {
  const { note } = invocation;
  const retryNotes: readonly RetryNote[] = invocation.retryNotes;
  const own = retryNotes.find((each) => each.reason === 'memory-full');
  const full = note?.reason === 'memory-full' ? note : own;
  if (full === undefined) return [];
  const { role, task, round, model, reason } = atWork;
  const [from, to] = full.commits?.split('..') ?? ['tip', 'tip'];
  const soFar: RoundSoFar = { startCommit: from, sessions: ['s1'], failedTries: [], model, reason };
  const next = full === own ? 'fresh' : 'split';
  return [{ kind: 'memory-full', worker: { role, task, round }, soFar, tip: to, tokens: full.tokens, next }];
}

function splitNoteOf({ invocation }: EvalCase): CardSplitNote | undefined {
  const retryNotes: readonly RetryNote[] = invocation.retryNotes;
  return retryNotes.find((note) => note.reason === 'card-split');
}

function subTicketsOf(evalCase: EvalCase): string[] {
  return (splitNoteOf(evalCase)?.pieces ?? []).flatMap(({ ticket }) => ticket ?? []);
}

// The plan of a split card covers only the pieces that are planned.
function planIn(workspace: string, evalCase: EvalCase): PlanTask[] | null {
  const { invocation, facts } = evalCase;
  const file = join(workspace, '.scratch', invocation.slug, 'plan.md');
  if (!existsSync(file)) return null;
  const plan = readPlan(readFileSync(file, 'utf8'), {
    cardType: invocation.cardType,
    ...facts,
    mustCover: splitNoteOf(evalCase) === undefined ? facts.criteria : [],
  });
  assert.ok(!('refused' in plan), JSON.stringify(plan));
  return plan;
}

// The note that temper gives a role on a task that the plan gives no tests.
export function noTestsNotes({ role, task, round, isWithoutTests, builtAs }: RoleStep): NoTestsPlannedNote[] {
  if (!isWithoutTests || builtAs.type === 'chore') return [];
  return [{ reason: 'no-tests-planned', to: role, about: { role, task, round } }];
}

// Plays the reports a scaffold wrote through the code that decides the next step, so the case starts where a real card
// would.
export function startAfterScaffold(dir: string): CaseStart {
  const evalCase = readEvalCase(join(dir, 'invocation.json'));
  const { invocation, facts } = evalCase;
  const workspace = tempDir('history-');
  outputOf(workspace, 'bash', [join(dir, 'scaffold.sh')]);
  const scratch = `.scratch/${invocation.slug}`;
  const oldestFirst = ['log', '--reverse', '--format=', '--name-only', '--', `${scratch}/handoffs`];
  const plan = planIn(workspace, evalCase);
  const filesChangedBy: Partial<Record<Role, string[]>> = {
    engineer: facts.designFiles!,
    'tech-writer': ['README.md'],
  };
  let known: PlanTask[] | null = null;
  const labels = invocation.docsOnly ? [LABEL.docsOnly] : [];
  const events: CardEvent[] = eventsAtStart({ type: invocation.cardType, labels });
  for (const file of outputOf(workspace, 'git', oldestFirst).split('\n').filter(Boolean)) {
    const step = runStep(known, events);
    const { role, task, round, note, answers, model, reason } = step;
    const name = parseHandoffName(file);
    assert.ok(!('refused' in name), file);
    assert.deepEqual([name.role, name.task, name.round], [role, task, round], file);
    const text = readFileSync(join(workspace, file), 'utf8');
    const reviewRange = (/^diff: (.*)$/m.exec(text)?.[1] ?? null) as HandoffFacts['reviewRange'];
    const changedFiles =
      reviewRange === null
        ? (filesChangedBy[role] ?? [])
        : outputOf(workspace, 'git', ['diff', '--name-only', reviewRange]).split('\n').filter(Boolean);
    const committedFiles = filesChangedBy[role] ?? [];
    const ofReport = {
      invocation: { ...invocation, note, retryNotes: [...noTestsNotes(step), ...answers], reviewRange },
      facts,
    } as EvalCase;
    const handoff = readHandoff(file, text, handoffFacts(ofReport, { changedFiles, committedFiles }));
    assert.ok(!('refused' in handoff) && handoff.kind !== 'stuck', `${file}: ${JSON.stringify(handoff)}`);
    if (handoff.kind === 'question') {
      const soFar: RoundSoFar = { startCommit: '', sessions: ['s1'], failedTries: [], model, reason };
      events.push({ kind: 'asked', handoff, soFar, endCommit: '' });
    } else {
      events.push({ kind: 'round', handoff, startCommit: '', endCommit: '' });
    }
    if (role === 'tech-lead') known = plan;
    if (splitToMake(events) !== null) events.push({ kind: 'split-made', tickets: subTicketsOf(evalCase) });
  }
  if (nextStep({ plan: known, events }).kind === 'ask-question') {
    const [answered] = invocation.retryNotes;
    assert.ok(answered.reason === 'answered' && answered.answer !== null, JSON.stringify(answered));
    events.push({ kind: 'user-answered', answer: answered.answer, comments: ['m1'] });
  }
  events.push(...commentsOf(evalCase));
  const what = WHAT_IS_UNCLEAR[basename(dir)];
  if (what !== undefined) events.push({ kind: 'place-unclear', what });
  events.push(...fullMemoryOf(evalCase, runStep(known, events)));
  const step = runStep(known, events);
  return { workspace, progress: { plan: known, events }, step };
}
