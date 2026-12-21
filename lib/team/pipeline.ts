// The next step for a card, read off its committed handoffs. Pure: a lookup, no I/O.
// A step is done only by a handoff with its exact (task, role, round). A handoff with stuck: or
// question: items never completes its step; decide escalates it.
import { engineerTier, reviewerTier, ROLE_TIER } from './models.ts';
import type { CardFacts, Handoff, PlanTask, Role, TaskRef, Tier } from './types.ts';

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
  | { kind: 'split'; drafts: string[] }
  | { kind: 'done' };

type Run = Extract<Step, { kind: 'run' }>;

// Card-level fix rounds run as a standard task, stepped up per round.
export const CARD_TASK: PlanTask = { n: 0, name: 'card', tier: 'standard', reason: 'card-level fix', files: [] };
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

// why: the plan task's own reason for its tier, posted with the Engineer's comment.
const roundReason = (what: string, tier: Tier, round: number, why = '') =>
  `${what} tier ${tier}${why ? ` — ${why}` : ''}${round > 1 ? `, round ${round} stepped up` : ''}`;

function latestTechLead(hs: Handoff[]): Handoff | undefined {
  return hs
    .filter((x) => finished(x) && x.task === 'card' && x.role === 'tech-lead')
    .reduce<Handoff | undefined>((a, x) => (a && a.round > x.round ? a : x), undefined);
}

// What the tech lead's handoff still lacks for this card, or null when it is complete.
// Points over 5 are not a gap: that is the size question.
export function planningGap(facts: CardFacts, tl: Handoff): string | null {
  if (pointsOf(facts) === null) return 'the tech lead gave no whole-number points';
  if (facts.type === 'bug' && !filled(field(tl, 'failing-test'))) return 'a bug needs a failing-test';
  if (facts.type === 'spike' && !(filled(field(tl, 'options')) && filled(field(tl, 'recommendation'))))
    return 'a spike needs options and a recommendation';
  if (facts.type !== 'spike' && (!Array.isArray(facts.plan) || facts.plan.length === 0)) {
    const why = facts.plan && 'error' in facts.plan ? facts.plan.error : 'no plan';
    return `the plan is unusable: ${why}`;
  }
  return null;
}

// The latest finished tech lead's estimate wins over the card's points label, which stands in until there is one.
function pointsOf(facts: CardFacts): number | null {
  const estimates = facts.handoffs
    .filter((x) => finished(x) && x.task === 'card' && x.role === 'tech-lead')
    .sort((a, b) => a.round - b.round)
    .map((x) => Number(String(field(x, 'points') ?? '').trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  return estimates.at(-1) ?? facts.points;
}

// Planning: the tech lead until its handoff is whole, then the size check. Null means planning is done.
function planning(facts: CardFacts): Step | null {
  const tl = latestTechLead(facts.handoffs);
  const drafts = tl ? field(tl, 'drafts') : undefined;
  if (Array.isArray(drafts) && drafts.length) return { kind: 'split', drafts };
  const points = pointsOf(facts);
  if (points !== null && points > MAX_POINTS) return { kind: 'size-question', points };
  const lead = (round: number, reason: string) => run('tech-lead', 'card', round, ROLE_TIER['tech-lead'], reason);
  if (!tl) return lead(1, 'the card has no plan yet; the tech lead is always strong');
  const gap = planningGap(facts, tl);
  if (gap) return lead(tl.round + 1, gap);
  return facts.type === 'spike' ? { kind: 'spike-answer' } : null;
}

// Engineer then reviewer for one task at its current round: the highest finished engineer round,
// whatever started it. A blocking review there starts the next round; a lower round never stands in.
function fixLoop(hs: Handoff[], task: PlanTask, ref: TaskRef): { step: Run | null; round: number } {
  const what = ref === 'card' ? 'card-level fix' : 'plan';
  const r = Math.max(
    0,
    ...hs.filter((x) => finished(x) && x.task === ref && x.role === 'engineer').map((x) => x.round),
  );
  const engineer = (n: number) => {
    const eng = engineerTier(task, n);
    return run('engineer', ref, n, eng, roundReason(what, eng, n, ref === 'card' ? '' : task.reason));
  };
  if (r === 0) return { step: engineer(1), round: 0 };
  const review = find(hs, ref, 'reviewer', r);
  if (!review) {
    const why = `one tier above the engineer's ${engineerTier(task, r)}`;
    return { step: run('reviewer', ref, r, reviewerTier(task, r), why), round: r };
  }
  return { step: blocking(review) ? engineer(r + 1) : null, round: r };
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

// Why QA is skipped, or null: a docs-only Chore, or a QA file another card of the project is still to write.
function qaSkipped(facts: CardFacts, plan: PlanTask[]): string | null {
  if (docsOnly(facts, plan)) return 'docs only';
  const from = facts.qaFileFrom;
  return from && !from.done && !facts.qaFileOnMain ? `no QA file yet — comes from ${from.ticket}` : null;
}

// One QA-then-check cycle: the step still to run, ops when both passed, or 'fix' for a card-level round.
function cycleStep(hs: Handoff[], cycle: number, skipQa: string | null): Step | 'fix' {
  if (skipQa === null) {
    const qa = find(hs, 'card', 'qa', cycle);
    if (!qa) return run('qa', 'card', cycle, ROLE_TIER.qa, 'QA level 1 after the tasks', { level: 1, mergeBase: true });
    if (field(qa, 'result') === 'fail') return 'fix';
  }
  const check = find(hs, 'card', 'check', cycle);
  const why = skipQa === null ? '' : `; QA skipped: ${skipQa}`;
  if (!check) return run('check', 'card', cycle, ROLE_TIER.check, `the gates and review panel${why}`);
  return blocking(check) ? 'fix' : { kind: 'ops' };
}

// After the tasks: a card-level engineer round, whatever started it, is reviewed first. Then QA L1
// (base merged first) and check, one cycle per clean card-level round; a QA fail or a blocking
// check starts the next card-level round.
function cardLevel(facts: CardFacts, skipQa: string | null): Step {
  const hs = facts.handoffs;
  const fix = fixLoop(hs, CARD_TASK, 'card');
  if (fix.round > 0 && fix.step) return fix.step;
  const clean = hs.filter(
    (x) => finished(x) && x.task === 'card' && x.role === 'reviewer' && x.round <= fix.round && !blocking(x),
  );
  const step = cycleStep(hs, new Set(clean.map((x) => x.round)).size + 1, skipQa);
  if (step !== 'fix') return step;
  const r = fix.round + 1;
  const eng = engineerTier(CARD_TASK, r);
  return run('engineer', 'card', r, eng, roundReason('card-level fix', eng, r));
}

export function nextStep(facts: CardFacts): Step {
  if (facts.labels.includes('ready-to-land')) return { kind: 'done' };
  const early = planning(facts);
  if (early) return early;
  const plan = facts.plan as PlanTask[];
  return taskLoop(facts, plan) ?? cardLevel(facts, qaSkipped(facts, plan));
}
