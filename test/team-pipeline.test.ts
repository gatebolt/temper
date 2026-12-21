import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewerTier } from '../lib/team/models.ts';
import { nextStep, type Step } from '../lib/team/pipeline.ts';
import type { CardFacts, Handoff, PlanTask, Role, TaskRef } from '../lib/team/types.ts';

const h = (task: TaskRef, role: Role, round: number, fields: Handoff['fields'] = {}): Handoff => ({
  task,
  role,
  round,
  sessionId: `s-${task}-${role}-${round}`,
  fields,
  questions: [],
  stuck: null,
});

const task = (n: number, tier: PlanTask['tier'], files = [`lib/f${n}.ts`]): PlanTask => ({
  n,
  name: `task ${n}`,
  tier,
  reason: 'r',
  files,
});

const PLAN = [task(1, 'standard'), task(2, 'basic')];
const TL = h('card', 'tech-lead', 1, { points: '3', plan: 'plan.md' });

const facts = (over: Partial<CardFacts> = {}): CardFacts => ({
  ticket: 'TEMPER-1',
  type: 'story',
  column: 'In progress',
  labels: [],
  points: null,
  slug: 'thing',
  base: 'main',
  qaFileOnMain: false,
  plan: PLAN,
  handoffs: [],
  dependsOnBlocked: false,
  prChangesRequested: null,
  costUsd: 0,
  costLimitUsd: null,
  openBugs: [],
  ...over,
});

const next = (handoffs: Handoff[], over: Partial<CardFacts> = {}) => nextStep(facts({ handoffs, ...over }));

const run = (s: Step) => {
  assert.equal(s.kind, 'run');
  return s as Extract<Step, { kind: 'run' }>;
};

const pick = (s: Step) => {
  const r = run(s);
  return { role: r.role, task: r.task, round: r.round, tier: r.tier };
};

const TASKS_DONE = [
  TL,
  h(1, 'engineer', 1),
  h(1, 'reviewer', 1, { verdict: 'clean' }),
  h(2, 'engineer', 1),
  h(2, 'reviewer', 1, { verdict: 'clean' }),
];

test('a fresh story starts with the tech lead on the strong tier', () => {
  assert.deepEqual(pick(next([], { plan: null })), { role: 'tech-lead', task: 'card', round: 1, tier: 'strong' });
});

test('after the plan, task 1 engineer runs on the plan tier', () => {
  assert.deepEqual(pick(next([TL])), { role: 'engineer', task: 1, round: 1, tier: 'standard' });
  assert.deepEqual(pick(next([TL, h(1, 'engineer', 1)])), { role: 'reviewer', task: 1, round: 1, tier: 'strong' });
});

test('a blocking review starts round 2 on a stepped-up tier', () => {
  const s = run(next([TL, h(1, 'engineer', 1), h(1, 'reviewer', 1, { verdict: 'blocking' })]));
  assert.deepEqual(
    { role: s.role, task: s.task, round: s.round, tier: s.tier },
    {
      role: 'engineer',
      task: 1,
      round: 2,
      tier: 'strong',
    },
  );
  assert.match(s.reason, /round 2/);
});

test("an engineer's reason is the plan task's own reason for its tier", () => {
  const plan = [{ ...task(1, 'basic'), reason: 'the migration is written out in full' }];
  assert.equal(run(next([TL], { plan })).reason, 'plan tier basic — the migration is written out in full');
  const stepped = run(next([TL, h(1, 'engineer', 1), h(1, 'reviewer', 1, { verdict: 'blocking' })], { plan }));
  assert.match(stepped.reason, /the migration is written out in full, round 2 stepped up/);
});

test('a clean review moves to the next task', () => {
  const s = next([TL, h(1, 'engineer', 1), h(1, 'reviewer', 1, { verdict: 'clean' })]);
  assert.deepEqual(pick(s), { role: 'engineer', task: 2, round: 1, tier: 'basic' });
});

test('after the last task, QA runs with the base merged first', () => {
  const s = run(next(TASKS_DONE));
  assert.equal(s.role, 'qa');
  assert.equal(s.task, 'card');
  assert.equal(s.level, 1);
  assert.equal(s.mergeBase, true);
});

test('a QA file still to come from another card skips QA, saying so on the check, until that card is Done', () => {
  const pending = run(next(TASKS_DONE, { qaFileFrom: { ticket: 'KAN-3', done: false } }));
  assert.equal(pending.role, 'check');
  assert.match(pending.reason, /QA skipped: no QA file yet — comes from KAN-3/);
  assert.equal(run(next(TASKS_DONE, { qaFileFrom: { ticket: 'KAN-3', done: true } })).role, 'qa');
  assert.equal(run(next(TASKS_DONE, { qaFileOnMain: true, qaFileFrom: { ticket: 'KAN-3', done: false } })).role, 'qa');
});

test('QA then check then ops', () => {
  const afterQa = [...TASKS_DONE, h('card', 'qa', 1, { level: '1', result: 'pass' })];
  assert.deepEqual(pick(next(afterQa)), { role: 'check', task: 'card', round: 1, tier: 'standard' });
  assert.deepEqual(next([...afterQa, h('card', 'check', 1, { verdict: 'clean' })]), { kind: 'ops' });
});

test('a blocking check sends a card-level fix round through reviewer and QA again', () => {
  const blocked = [
    ...TASKS_DONE,
    h('card', 'qa', 1, { level: '1', result: 'pass' }),
    h('card', 'check', 1, { verdict: 'blocking' }),
  ];
  assert.deepEqual(pick(next(blocked)), { role: 'engineer', task: 'card', round: 1, tier: 'standard' });
  const fixed = [...blocked, h('card', 'engineer', 1)];
  assert.deepEqual(pick(next(fixed)), { role: 'reviewer', task: 'card', round: 1, tier: 'strong' });
  const reviewed = [...fixed, h('card', 'reviewer', 1, { verdict: 'clean' })];
  const qa = run(next(reviewed));
  assert.deepEqual([qa.role, qa.round, qa.level], ['qa', 2, 1]);
  const qa2 = [...reviewed, h('card', 'qa', 2, { level: '1', result: 'pass' })];
  assert.deepEqual(pick(next(qa2)), { role: 'check', task: 'card', round: 2, tier: 'standard' });
});

test('a failing QA sends a card-level fix round, then QA again and check', () => {
  const failed = [...TASKS_DONE, h('card', 'qa', 1, { level: '1', result: 'fail' })];
  assert.deepEqual(pick(next(failed)), { role: 'engineer', task: 'card', round: 1, tier: 'standard' });
  const reviewed = [...failed, h('card', 'engineer', 1), h('card', 'reviewer', 1, { verdict: 'clean' })];
  assert.deepEqual(pick(next(reviewed)), { role: 'qa', task: 'card', round: 2, tier: 'standard' });
  const passed = [...reviewed, h('card', 'qa', 2, { level: '1', result: 'pass' })];
  const checked = [...passed, h('card', 'check', 2, { verdict: 'blocking' })];
  assert.deepEqual(pick(next(checked)), { role: 'engineer', task: 'card', round: 2, tier: 'strong' });
});

test('a bug tech-lead handoff without failing-test runs the tech lead again', () => {
  assert.deepEqual(pick(next([TL], { type: 'bug' })), { role: 'tech-lead', task: 'card', round: 2, tier: 'strong' });
  const withTest = h('card', 'tech-lead', 1, { points: '2', plan: 'p', 'failing-test': 'test/x.test.ts' });
  assert.equal(run(next([withTest], { type: 'bug' })).role, 'engineer');
});

test('a spike tech-lead handoff without options and recommendation runs the tech lead again', () => {
  const partial = h('card', 'tech-lead', 1, { points: '1', plan: 'p', options: ['a', 'b'] });
  assert.deepEqual(pick(next([partial], { type: 'spike' })), {
    role: 'tech-lead',
    task: 'card',
    round: 2,
    tier: 'strong',
  });
});

test('a malformed plan runs the tech lead again', () => {
  const s = run(next([TL], { plan: { error: 'Task 1 has no "- Files:" line' } }));
  assert.deepEqual([s.role, s.round], ['tech-lead', 2]);
});

test('a docs-only chore skips QA', () => {
  const plan = [task(1, 'basic', ['README.md', 'docs/a.md']), task(2, 'basic', ['CHANGELOG.md'])];
  assert.deepEqual(pick(next(TASKS_DONE, { type: 'chore', plan })), {
    role: 'check',
    task: 'card',
    round: 1,
    tier: 'standard',
  });
});

test('a spike goes to spike-answer after the tech lead', () => {
  const tl = h('card', 'tech-lead', 1, { points: '1', plan: 'p', options: ['a', 'b'], recommendation: 'a' });
  assert.deepEqual(next([tl], { type: 'spike', plan: null }), { kind: 'spike-answer' });
});

test('points over 5 from the tech lead is a size question', () => {
  const tl = h('card', 'tech-lead', 1, { points: '8', plan: 'p' });
  assert.deepEqual(next([tl]), { kind: 'size-question', points: 8 });
});

test("the tech lead's re-estimate beats the card's points label, and over 5 is a size question", () => {
  const over = h('card', 'tech-lead', 1, { points: '8', plan: 'none — over 5 points' });
  assert.deepEqual(next([over], { points: 3, plan: null }), { kind: 'size-question', points: 8 });
  const under = h('card', 'tech-lead', 1, { points: '2', plan: 'p' });
  assert.equal(pick(next([under], { points: 8 })).role, 'engineer');
});

test('an answering tech lead with no points keeps the earlier estimate', () => {
  const first = h('card', 'tech-lead', 1, { points: '8', plan: 'none — over 5 points' });
  const answer = h('card', 'tech-lead', 2, { answer: 'split it' });
  assert.deepEqual(next([first, answer], { points: 3, plan: null }), { kind: 'size-question', points: 8 });
});

test('a card with no handoffs resumes at the tech lead', () => {
  assert.deepEqual(pick(next([])), { role: 'tech-lead', task: 'card', round: 1, tier: 'strong' });
});

test('a stale r1 handoff never stands in for r2', () => {
  const s = next([TL, h(1, 'engineer', 1), h(1, 'reviewer', 1, { verdict: 'blocking' }), h(1, 'reviewer', 2)]);
  assert.deepEqual(pick(s), { role: 'engineer', task: 1, round: 2, tier: 'strong' });
});

test('a card labelled ready-to-land is done', () => {
  assert.deepEqual(next(TASKS_DONE, { labels: ['ready-to-land'] }), { kind: 'done' });
});

test('an engineer handoff with stuck does not move on to the reviewer', () => {
  const stuck = { ...h(1, 'engineer', 1, { commit: 'abc', tests: 'pass' }), stuck: 'npm ERR! missing script' };
  assert.deepEqual(pick(next([TL, stuck])), { role: 'engineer', task: 1, round: 1, tier: 'standard' });
});

test('a tech lead handoff with a question is not a finished plan', () => {
  const asking = { ...TL, questions: ['Which API version?'] };
  assert.deepEqual(pick(next([asking])), { role: 'tech-lead', task: 'card', round: 1, tier: 'strong' });
});

test('an engineer round 2 is reviewed at the round 2 reviewer tier', () => {
  const hs = [TL, h(1, 'engineer', 1), h(1, 'reviewer', 1, { verdict: 'blocking' }), h(1, 'engineer', 2)];
  assert.deepEqual(pick(next(hs)), { role: 'reviewer', task: 1, round: 2, tier: reviewerTier(PLAN[0], 2) });
});

test('an investigated engineer fix round 3 on task 1 is reviewed at round 3, not r1 again', () => {
  const stuck = { ...h(1, 'engineer', 1), stuck: 'boom' };
  const hs = [TL, stuck, h(1, 'engineer', 3)];
  assert.deepEqual(pick(next(hs)), { role: 'reviewer', task: 1, round: 3, tier: reviewerTier(PLAN[0], 3) });
  const clean = [...hs, h(1, 'reviewer', 3, { verdict: 'clean' })];
  assert.deepEqual(pick(next(clean)), { role: 'engineer', task: 2, round: 1, tier: 'basic' });
});

test('a card-level engineer round, whatever caused it, is reviewed then goes through QA and check', () => {
  const fixed = [...TASKS_DONE, h('card', 'engineer', 1)];
  assert.deepEqual(pick(next(fixed)), { role: 'reviewer', task: 'card', round: 1, tier: 'strong' });
  const qa = run(next([...fixed, h('card', 'reviewer', 1, { verdict: 'clean' })]));
  assert.deepEqual([qa.role, qa.round, qa.level, qa.mergeBase], ['qa', 2, 1, true]);
});

test('a blocking card-level review starts the next card round', () => {
  const hs = [...TASKS_DONE, h('card', 'engineer', 1), h('card', 'reviewer', 1, { verdict: 'blocking' })];
  assert.deepEqual(pick(next(hs)), { role: 'engineer', task: 'card', round: 2, tier: 'strong' });
});
