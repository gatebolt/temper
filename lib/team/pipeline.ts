// The next step for a card, read off its committed handoffs. Pure: a lookup, no I/O.
// A step is done only by a handoff with its exact (task, role, round). A handoff with stuck: or
// question: items never completes its step; decide escalates it.
import { engineerTier, reviewerTier, ROLE_TIER } from './models.ts';
import type { CardFacts, Counters, Handoff, PlanTask, Role, TaskRef, Tier } from './types.ts';

export type Step =
  | {
      kind: 'run';
      role: Role;
      task: TaskRef;
      round: number;
      tier: Tier;
      reason: string;
      level?: 1 | 2 | 3;
      mergeBase?: boolean;
    }
  | { kind: 'ops' }
  | { kind: 'spike-answer' }
  | { kind: 'size-question'; points: number }
  | { kind: 'done' };

type Run = Extract<Step, { kind: 'run' }>;

// Card-level fix rounds run as a standard task, stepped up per round.
const CARD_TASK: PlanTask = { n: 0, name: 'card', tier: 'standard', reason: 'card-level fix', files: [] };
const MAX_POINTS = 5;

const finished = (x: Handoff) => x.stuck === null && x.questions.length === 0;

const find = (hs: Handoff[], task: TaskRef, role: Role, round: number) =>
  hs.findLast((x) => finished(x) && x.task === task && x.role === role && x.round === round);

const field = (x: Handoff, key: string) => x.fields[key];
const filled = (v: string | string[] | undefined) => (Array.isArray(v) ? v.length > 0 : Boolean(v?.trim()));
const blocking = (x: Handoff) => field(x, 'verdict') === 'blocking';

const run = (role: Role, task: TaskRef, round: number, tier: Tier, reason: string, extra: Partial<Run> = {}): Run => ({
  kind: 'run',
  role,
  task,
  round,
  tier,
  reason,
  ...extra,
});

const roundReason = (what: string, tier: Tier, round: number) =>
  round > 1 ? `${what} tier ${tier}, round ${round} stepped up` : `${what} tier ${tier}`;

function latestTechLead(hs: Handoff[]): Handoff | undefined {
  return hs
    .filter((x) => finished(x) && x.task === 'card' && x.role === 'tech-lead')
    .reduce<Handoff | undefined>((a, x) => (a && a.round > x.round ? a : x), undefined);
}

// What the tech lead's handoff still lacks for this card, or null when it is complete.
function techLeadGap(facts: CardFacts, tl: Handoff): string | null {
  if (facts.type === 'bug' && !filled(field(tl, 'failing-test'))) return 'a bug needs a failing-test';
  if (facts.type === 'spike' && !(filled(field(tl, 'options')) && filled(field(tl, 'recommendation'))))
    return 'a spike needs options and a recommendation';
  if (facts.type !== 'spike' && (!Array.isArray(facts.plan) || facts.plan.length === 0)) {
    const why = facts.plan && 'error' in facts.plan ? facts.plan.error : 'no plan';
    return `the plan is unusable: ${why}`;
  }
  return null;
}

function pointsOf(facts: CardFacts, tl: Handoff | undefined): number | null {
  if (facts.points !== null) return facts.points;
  const raw = tl ? field(tl, 'points') : undefined;
  const n = typeof raw === 'string' ? Number(raw.trim()) : NaN;
  return Number.isInteger(n) ? n : null;
}

// Planning: the tech lead until its handoff is whole, then the size check. Null means planning is done.
function planning(facts: CardFacts): Step | null {
  const tl = latestTechLead(facts.handoffs);
  const points = pointsOf(facts, tl);
  if (points !== null && points > MAX_POINTS) return { kind: 'size-question', points };
  const lead = (round: number, reason: string) => run('tech-lead', 'card', round, ROLE_TIER['tech-lead'], reason);
  if (!tl) return lead(1, 'the card has no plan yet; the tech lead is always strong');
  if (points === null) return lead(tl.round + 1, 'the tech lead gave no whole-number points');
  const gap = techLeadGap(facts, tl);
  if (gap) return lead(tl.round + 1, gap);
  return facts.type === 'spike' ? { kind: 'spike-answer' } : null;
}

// Engineer then reviewer for one task, a new round while the review blocks. Null means the task is clean.
function fixLoop(hs: Handoff[], task: PlanTask, ref: TaskRef, from = 1): { step: Run | null; round: number } {
  const what = ref === 'card' ? 'card-level fix' : 'plan';
  for (let r = from; ; r++) {
    const eng = engineerTier(task, r);
    if (!find(hs, ref, 'engineer', r))
      return { step: run('engineer', ref, r, eng, roundReason(what, eng, r)), round: r };
    const review = find(hs, ref, 'reviewer', r);
    const rev = reviewerTier(task, r);
    if (!review) return { step: run('reviewer', ref, r, rev, `one tier above the engineer's ${eng}`), round: r };
    if (!blocking(review)) return { step: null, round: r };
  }
}

function taskLoop(facts: CardFacts, plan: PlanTask[]): Run | null {
  for (const task of plan) {
    const { step } = fixLoop(facts.handoffs, task, task.n);
    if (step) return step;
  }
  return null;
}

const docsOnly = (facts: CardFacts, plan: PlanTask[]) =>
  facts.type === 'chore' && plan.every((t) => t.files.length > 0 && t.files.every((f) => f.endsWith('.md')));

// One QA-then-check cycle: the step still to run, ops when both passed, or 'fix' for a card-level round.
function cycleStep(hs: Handoff[], cycle: number, skipQa: boolean): Step | 'fix' {
  if (!skipQa) {
    const qa = find(hs, 'card', 'qa', cycle);
    if (!qa) return run('qa', 'card', cycle, ROLE_TIER.qa, 'QA level 1 after the tasks', { level: 1, mergeBase: true });
    if (field(qa, 'result') === 'fail') return 'fix';
  }
  const check = find(hs, 'card', 'check', cycle);
  if (!check) return run('check', 'card', cycle, ROLE_TIER.check, 'the gates and review panel');
  return blocking(check) ? 'fix' : { kind: 'ops' };
}

// After the tasks: QA L1 (base merged first) and check, each cycle; a QA fail or a blocking check
// starts a card-level fix round, numbered across both causes.
function cardLevel(facts: CardFacts, skipQa: boolean): Step {
  let fixRound = 0;
  for (let cycle = 1; ; cycle++) {
    const step = cycleStep(facts.handoffs, cycle, skipQa);
    if (step !== 'fix') return step;
    const fix = fixLoop(facts.handoffs, CARD_TASK, 'card', fixRound + 1);
    if (fix.step) return fix.step;
    fixRound = fix.round;
  }
}

// Counters are accepted for later use; the pipeline reads only the handoffs.
export const nextStep: (facts: CardFacts, counters: Counters) => Step = (facts) => {
  if (facts.labels.includes('ready-to-land')) return { kind: 'done' };
  const early = planning(facts);
  if (early) return early;
  const plan = facts.plan as PlanTask[];
  return taskLoop(facts, plan) ?? cardLevel(facts, docsOnly(facts, plan));
};
