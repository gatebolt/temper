import assert from 'node:assert/strict';
import type { AcceptedRound, BuiltAsEvent, CardEvent, LandingFailure } from '../../lib/team/core/decisions/history.ts';
import { nextStep, type Step } from '../../lib/team/core/decisions/next-step.ts';
import type { RoleStep } from '../../lib/team/core/decisions/role-step.ts';
import { docsCriterionLine } from '../../lib/team/core/docs-criteria.ts';
import type { Plan, PlanTask } from '../../lib/team/core/plan.ts';
import type {
  Answered,
  CommentAnswer,
  DocsCriterion,
  DoneHandoff,
  Fields,
  Finding,
  Model,
  PrComment,
  Role,
  RootCause,
} from '../../lib/team/core/types.ts';
import { assertGoesOnTheSame } from './going-on.ts';

export type Planned = Plan | readonly PlanTask[];
export type Outcome = Partial<Pick<DoneHandoff, 'fields' | 'findings' | 'previous'>>;
export type Script = {
  rounds?: Record<string, Outcome>;
  landings?: LandingFailure[];
  newPlans?: Record<string, Planned>;
};
export type AskUser = Extract<Step, { kind: 'ask-user' }>;
type ForUser = Extract<Step, { kind: 'ask-user' | 'ask-question' | 'wait-for-sub-ticket' }>;
export type Walk = { order: string[]; roleSteps: RoleStep[]; events: CardEvent[]; asked: AskUser | null };

export function planned(n: number, model: Model): PlanTask {
  const file = `lib/part-${n}.ts`;
  const reason = `why task ${n} gets ${model}`;
  return { n, name: `Part ${n}`, model, reason, files: [file], tests: [], proof: null, criteria: [] };
}

export function planWith(tasks: readonly PlanTask[], docsCriteria: readonly DocsCriterion[] = []): Plan {
  return { tasks, docsCriteria };
}

const asPlan = (planned: Planned): Plan => ('tasks' in planned ? planned : planWith(planned));

export const oneTask = [planned(1, 'Sonnet')];
export const twoTasks = [planned(1, 'Haiku'), planned(2, 'Opus')];

export function blockingFinding(id: string): Finding {
  return { id, severity: 'blocking', location: 'lib/a.ts:3', text: `${id} is wrong` };
}

export function minorFinding(id: string): Finding {
  return { id, severity: 'minor', location: null, text: `${id} could be better` };
}

export const STILL_R1: Outcome = {
  findings: [blockingFinding('R1')],
  previous: [{ id: 'R1', status: 'still', text: 'it is wrong' }],
};
export const asksFor = (ask: Role, id: string): Outcome => ({ fields: { ask }, findings: [blockingFinding(id)] });

export const found = (...findings: Finding[]): Outcome => ({ findings });
export const testedAs = (c2: 'pass' | 'fail', docs: 'pass' | 'fail'): Outcome => ({
  fields: {
    result: 'fail',
    criteria: [
      'C1 pass — ran `bin/export-csv rows.json` — saw a header row',
      `C2 ${c2} — ran \`bin/export-csv commas.json\` — saw a field split at its comma`,
    ],
    docs: `${docs} — the README on the flag`,
  },
});
export const ANSWER = 'Quote the field in csv.ts, not in rows.ts.';
export const NOTHING_TO_FIX: Outcome = { fields: { 'nothing-to-fix': 'the runner had no disk space' } };
export const NEEDS_README: Outcome = {
  fields: { 'outside-design': ['README.md — the merge dropped a line of main'] },
};
export const MAKES_CARD: Outcome = { fields: { answer: ANSWER, 'new-card': 'Tidy the readme — it is out of date' } };
export const CI_FAILED: LandingFailure = {
  reason: 'ci-failed',
  commit: 'c1',
  checks: ['CI / test', 'ci/ext'],
  log: 'no space left',
};
export const GATE_FAILED: LandingFailure = { reason: 'land-failed', detail: 'pnpm test failed' };
export const CONFLICT: LandingFailure = { reason: 'conflict', files: ['lib/a.ts'] };

export const A_BUG: BuiltAsEvent = { kind: 'built-as', type: 'bug', docsOnly: false };
export const DOCS_ONLY: BuiltAsEvent = { kind: 'built-as', type: 'chore', docsOnly: true };
export const SECOND_TRY: readonly CardEvent[] = [A_BUG, { kind: 'fix-did-not-help' }];
// The user took `docs-only` off.
export const LEFT: BuiltAsEvent = { kind: 'built-as', type: 'chore', docsOnly: false };
export const ROOT_CAUSE = {
  cause: 'toCsv never quotes a field',
  reproduce: 'node --test test/a.test.ts — 1 fail',
  evidence: ['lib/a.ts:3 — the fields are joined as they are'],
  structure: 'no',
} satisfies RootCause;
export const LOOK = {
  why: 'lib/a.ts:3 counts only the first click, and the first fix changed how lib/b.ts prints it',
  differently: 'Count each click in lib/a.ts.',
};
export const NEEDS_NEW_STRUCTURE: Outcome = { fields: { ...ROOT_CAUSE, structure: 'yes' } };

export function commented(first: PrComment, ...others: PrComment[]): CardEvent {
  return { kind: 'commented', comments: [first, ...others] };
}

const wordsAbout = (n: number) => `what comes of comment ${n}`;
export const answersComments = (...kinds: CommentAnswer['kind'][]): Outcome => ({
  fields: { comments: kinds.map((kind, index) => `P${index + 1} — ${kind} — ${wordsAbout(index + 1)}`) },
});

// Without what temper itself told the role.
export function answersTo({ answers }: RoleStep): Answered[] {
  return answers.filter((told) => told.reason === 'answered');
}

export const nameOf = (step: Step) => (step.kind === 'run' ? `${step.role} ${step.task} r${step.round}` : step.kind);

function fieldsOf({ role, note, docsCriteria }: RoleStep): Fields {
  if (docsCriteria.length > 0) return { criteria: docsCriteria.map(docsCriterionLine) };
  if (note?.reason === 'decision-needed') return { answer: ANSWER };
  if (note?.reason === 'plan-piece') return { plan: 'plan.md' };
  if (note?.reason === 'root-cause') return ROOT_CAUSE;
  if (note?.reason === 'fix-did-not-help') return LOOK;
  if (role === 'engineer' || note?.reason !== 'changes-requested') return {};
  return { ...answersComments(...note.comments.map(() => 'change' as const)).fields };
}

export const isPlanned = (events: readonly CardEvent[]): boolean =>
  events.some(
    (event) =>
      event.kind === 'round' && event.handoff.role === 'tech-lead' && event.handoff.fields.differently === undefined,
  );

export function accepted(step: RoleStep, outcome: Outcome = {}): AcceptedRound {
  const { role, task, round } = step;
  return {
    handoff: {
      kind: 'done',
      role,
      task,
      round,
      sessionId: nameOf(step),
      summary: 'Did the job.',
      fields: fieldsOf(step),
      proof: [],
      findings: [],
      previous: [],
      ...outcome,
    },
    startCommit: `before ${nameOf(step)}`,
    endCommit: `after ${nameOf(step)}`,
  };
}

function dropped({ piece, tasks }: Extract<Step, { kind: 'drop-piece' }>): CardEvent {
  const ticket = piece.ticket ?? '';
  const undone =
    tasks.length === 0 ? null : { from: `before engineer ${tasks[0]} r1`, to: `after the drop of ${ticket}` };
  return { kind: 'piece-dropped', ticket, tasks, undone };
}

export function eventAfter(
  step: Exclude<Step, ForUser>,
  { rounds = {} }: Script,
  failure: LandingFailure | undefined,
): CardEvent {
  switch (step.kind) {
    case 'run':
      return { kind: 'round', ...accepted(step, rounds[nameOf(step)]) };
    case 'merge-base':
      return { kind: 'base-merged' };
    case 'clear-scratch':
      return { kind: 'scratch-cleared' };
    case 'end-run':
      throw new Error('nothing comes after the end of a run');
    case 'drop-piece':
      return dropped(step);
    case 'land':
      return failure === undefined ? { kind: 'ready-to-merge' } : { kind: 'landing-failed', failure };
  }
}

// The script says what a round or a landing came to, if it did not pass, and which decision changed the plan.
// `before` is what the card has been through already, which is not in the order.
export function follow(plan: Planned, script: Script = {}, before: readonly CardEvent[] = []): Walk {
  const landings = [...(script.landings ?? [])];
  let newestPlan = asPlan(plan);
  const walk: Walk = { order: [], roleSteps: [], events: [...before], asked: null };
  while (walk.events.at(-1)?.kind !== 'ready-to-merge') {
    assert.ok(walk.order.length < 50, `the card never lands: ${walk.order.join(', ')}`);
    const progress = { plan: isPlanned(walk.events) ? newestPlan : null, events: walk.events };
    const step = nextStep(progress);
    assertGoesOnTheSame(progress);
    walk.order.push(nameOf(step));
    if (step.kind === 'ask-user') return { ...walk, asked: step };
    if (step.kind === 'wait-for-sub-ticket') return walk;
    assert.ok(step.kind !== 'ask-question', 'no role of a script asks a question');
    if (step.kind === 'run') walk.roleSteps.push(step);
    walk.events.push(eventAfter(step, script, step.kind === 'land' ? landings.shift() : undefined));
    newestPlan = asPlan(script.newPlans?.[nameOf(step)] ?? newestPlan);
  }
  return walk;
}

export function orderAfter(name: string, { order }: Walk): string[] {
  assert.ok(order.includes(name), `${name} is not in ${order.join(', ')}`);
  return order.slice(order.indexOf(name) + 1);
}

export function stepNamed(name: string, { roleSteps, order }: Walk): RoleStep {
  const step = roleSteps.find((candidate) => nameOf(candidate) === name);
  assert.ok(step, `${name} is not in ${order.join(', ')}`);
  return step;
}
