import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../lib/team/decide.ts';
import type {
  Action,
  CardFacts,
  Counters,
  Event,
  Handoff,
  PlanTask,
  Role,
  RunEnd,
  TaskRef,
  TeamSettings,
} from '../lib/team/types.ts';

const SETTINGS: TeamSettings = { questionsPerTask: 3, questionsPerCard: 3, quietMinutes: 15, maxLooks: 3 };

const h = (task: TaskRef, role: Role, round: number, fields: Handoff['fields'] = {}, over: Partial<Handoff> = {}) => ({
  task,
  role,
  round,
  sessionId: `s-${task}-${role}-${round}`,
  fields,
  questions: [],
  stuck: null,
  ...over,
});

const task = (n: number, tier: PlanTask['tier']): PlanTask => ({ n, name: `task ${n}`, tier, reason: 'r', files: [] });
const PLAN = [task(1, 'standard'), task(2, 'basic')];
const TL = h('card', 'tech-lead', 1, { points: '3', plan: 'plan.md' });
const TASKS_DONE = [
  TL,
  h(1, 'engineer', 1),
  h(1, 'reviewer', 1, { verdict: 'clean' }),
  h(2, 'engineer', 1),
  h(2, 'reviewer', 1, { verdict: 'clean' }),
];

function facts(over: Partial<CardFacts> = {}): CardFacts {
  return {
    ticket: 'TEMPER-1',
    type: 'story',
    column: 'In progress',
    labels: [],
    points: null,
    slug: 'thing',
    base: 'main',
    qaFileOnMain: true,
    plan: PLAN,
    handoffs: [],
    dependsOnBlocked: false,
    prChangesRequested: null,
    costUsd: 1,
    costLimitUsd: null,
    ...over,
  };
}

function counters(over: Partial<Counters> = {}): Counters {
  return {
    trail: [],
    questions: { perTask: {}, card: 0 },
    fixHistory: {},
    retries: 0,
    looks: [],
    checkFailures: 0,
    qaFailures: { '1': 0, '2': 0, '3': 0 },
    ...over,
  };
}

const RAN = { tier: 'strong' as const, model: 'model-x', reason: 'why', summary: 'did it' };
const ended = (sessionId: string, end: RunEnd = { kind: 'ok' }): Event => ({
  kind: 'session-ended',
  sessionId,
  end,
  costUsd: 0.5,
  ran: RAN,
});

const run = (f: CardFacts, e: Event, c: Counters = counters()) => decide(f, c, e, SETTINGS);
const kinds = (actions: Action[]) => actions.map((a) => a.kind);
const only = <K extends Action['kind']>(actions: Action[], kind: K) => {
  const found = actions.filter((a): a is Extract<Action, { kind: K }> => a.kind === kind);
  assert.equal(found.length, 1, `expected one ${kind} in ${JSON.stringify(actions)}`);
  return found[0];
};
const started = (actions: Action[]) => {
  const s = only(actions, 'start');
  return { role: s.role, task: s.task, round: s.round, tier: s.tier };
};
const blockText = (actions: Action[]) =>
  only(actions, 'block')
    .questions.map((q) => q.text)
    .join('\n');

// The brief's scenarios.

test('claim without the QA file on main is path A', () => {
  const d = run(facts({ qaFileOnMain: false }), { kind: 'claimed' });
  assert.deepEqual(kinds(d.actions), ['block']);
  const q = only(d.actions, 'block').questions[0];
  assert.match(q.text, /\.claude\/skills\/qa\/SKILL\.md/);
  assert.equal(q.options.length, 2);
  assert.ok(q.recommendation);
});

test('claim of an 8-point card is a size question to the user', () => {
  const d = run(facts({ points: 8, plan: null }), { kind: 'claimed' });
  assert.deepEqual(kinds(d.actions), ['block']);
  assert.match(blockText(d.actions), /8 points/);
});

test('session ended ok → start the next step with its label and comment', () => {
  const d = run(facts({ handoffs: [TL] }), ended(TL.sessionId), counters({ retries: 1, looks: ['working'] }));
  assert.deepEqual(started(d.actions), { role: 'engineer', task: 1, round: 1, tier: 'standard' });
  const comment = only(d.actions, 'comment').text;
  for (const part of ['tech-lead', 'strong', 'model-x', 'why', 'did it', '$0.50', '$1.00'])
    assert.ok(comment.includes(part), part);
  const labels = d.actions.filter((a) => a.kind === 'label').map((a) => (a as { name: string }).name);
  assert.deepEqual(labels.sort(), ['points:3', 'role:engineer', 'tasks: 0/2']);
  assert.equal(d.counters.retries, 0);
  assert.deepEqual(d.counters.looks, []);
});

test('cost over the per-card limit blocks before starting', () => {
  const d = run(facts({ costUsd: 10, costLimitUsd: 10 }), { kind: 'claimed' });
  assert.deepEqual(kinds(d.actions), ['block']);
  assert.match(blockText(d.actions), /cost limit reached/);
});

test('usage limit → pause until reset, no retry counted', () => {
  const c = counters({ retries: 0 });
  const d = run(facts({ handoffs: [TL] }), ended('s-x', { kind: 'usage-limit', resetAt: '2026-12-21T18:00:00Z' }), c);
  assert.deepEqual(d.actions, [{ kind: 'pause', until: '2026-12-21T18:00:00Z' }]);
  assert.deepEqual(d.counters, c);
  const outage = run(facts({ handoffs: [TL] }), ended('s-x', { kind: 'outage' }), c);
  assert.deepEqual(outage.actions, [{ kind: 'pause' }]);
});

test('dead session → wip-commit then the same role again; second death → block', () => {
  const f = facts({ handoffs: [TL] });
  const first = run(f, ended('s-dead', { kind: 'died' }));
  assert.deepEqual(kinds(first.actions).slice(0, 2), ['wip-commit', 'start']);
  assert.deepEqual(started(first.actions), { role: 'engineer', task: 1, round: 1, tier: 'standard' });
  assert.equal(first.counters.retries, 1);
  const second = run(f, ended('s-dead-2', { kind: 'died' }), first.counters);
  assert.deepEqual(kinds(second.actions), ['block']);
  assert.match(blockText(second.actions), /died twice/);
});

test('restart mid-session: a session-ended died event retries once', () => {
  const f = facts({ handoffs: [TL, h(1, 'engineer', 1)] });
  const d = run(f, ended('s-before-restart', { kind: 'died' }));
  assert.deepEqual(kinds(d.actions), ['wip-commit', 'start', 'label']);
  assert.deepEqual(started(d.actions), { role: 'reviewer', task: 1, round: 1, tier: 'strong' });
});

test('quiet 15 minutes → investigate; flag → investigate', () => {
  assert.deepEqual(kinds(run(facts(), { kind: 'quiet', minutes: 15 }).actions), ['investigate']);
  assert.deepEqual(kinds(run(facts(), { kind: 'quiet', minutes: 14 }).actions), ['wait']);
  assert.deepEqual(kinds(run(facts(), { kind: 'flag' }).actions), ['investigate']);
});

test('answer → the top role in the trail runs again and the caps reset', () => {
  const c = counters({ trail: ['engineer', 'tech-lead'], questions: { perTask: { '1': 2 }, card: 2 } });
  const d = run(facts({ handoffs: [TL] }), { kind: 'answer', text: 'use REST' }, c);
  const s = only(d.actions, 'start');
  assert.deepEqual(started(d.actions), { role: 'tech-lead', task: 'card', round: 2, tier: 'strong' });
  assert.equal(s.note, 'use REST');
  assert.deepEqual(d.counters.trail, []);
  assert.deepEqual(d.counters.questions, { perTask: {}, card: 0 });

  const plain = run(facts({ handoffs: [TL] }), { kind: 'answer', text: 'yes' });
  assert.deepEqual(started(plain.actions), { role: 'engineer', task: 1, round: 1, tier: 'standard' });
  assert.equal(only(plain.actions, 'start').note, 'yes');
});

test('moved to Ready with no answer → retry the stuck role once', () => {
  const stuck = h(1, 'engineer', 1, {}, { stuck: 'ENOENT', sessionId: 's-stuck' });
  const d = run(facts({ handoffs: [TL, stuck] }), { kind: 'moved', to: 'ready' });
  assert.deepEqual(started(d.actions), { role: 'engineer', task: 1, round: 1, tier: 'standard' });
});

test('moved to Backlog → wait; Done → wait and nothing more is started', () => {
  assert.deepEqual(run(facts({ handoffs: [TL] }), { kind: 'moved', to: 'backlog' }).actions, [{ kind: 'wait' }]);
  assert.deepEqual(run(facts({ handoffs: [TL] }), { kind: 'moved', to: 'done' }).actions, [{ kind: 'wait' }]);
});

test('PR changes requested → card-level engineer round', () => {
  const f = facts({ handoffs: TASKS_DONE, prChangesRequested: ['rename foo', 'add a test'] });
  const d = run(f, { kind: 'tick' });
  assert.deepEqual(started(d.actions), { role: 'engineer', task: 'card', round: 1, tier: 'standard' });
  assert.match(only(d.actions, 'start').note ?? '', /rename foo[\s\S]*add a test/);
  assert.deepEqual(run(facts({ handoffs: TASKS_DONE }), { kind: 'tick' }).actions, [{ kind: 'wait' }]);
});

test('landing conflict → path B', () => {
  const d = run(facts({ handoffs: TASKS_DONE }), { kind: 'landing-conflict' });
  assert.deepEqual(started(d.actions), { role: 'engineer', task: 'card', round: 1, tier: 'standard' });
  assert.deepEqual(d.counters.trail, ['engineer']);
  const again = run(facts({ handoffs: TASKS_DONE }), { kind: 'landing-conflict' }, d.counters);
  assert.deepEqual(started(again.actions), { role: 'tech-lead', task: 'card', round: 2, tier: 'strong' });
});

test('spike answered → dependents unblocked by unblocking the spike', () => {
  const spikeTl = h('card', 'tech-lead', 1, {
    points: '2',
    plan: '-',
    options: ['A', 'B'],
    recommendation: 'A',
  });
  const spike = facts({ type: 'spike', plan: null, handoffs: [spikeTl] });
  const asked = run(spike, ended(spikeTl.sessionId));
  const q = only(asked.actions, 'block').questions[0];
  assert.deepEqual(q.options, ['A', 'B']);
  assert.equal(q.recommendation, 'A');

  const answered = run(spike, { kind: 'answer', text: 'A' });
  assert.ok(!kinds(answered.actions).includes('block'));
  assert.ok(kinds(answered.actions).includes('ready-to-land'));

  assert.deepEqual(run(facts({ dependsOnBlocked: true }), { kind: 'claimed' }).actions, [{ kind: 'wait' }]);
  assert.equal(only(run(facts({ dependsOnBlocked: false }), { kind: 'claimed' }).actions, 'start').role, 'tech-lead');
});

test('a malformed plan → tech lead again (path C), then the user', () => {
  const bad = { error: 'no Task lines' };
  const once = run(facts({ plan: bad, handoffs: [TL] }), ended(TL.sessionId));
  assert.deepEqual(started(once.actions), { role: 'tech-lead', task: 'card', round: 2, tier: 'strong' });
  const tl2 = h('card', 'tech-lead', 2, { points: '3', plan: 'plan.md' });
  const twice = run(facts({ plan: bad, handoffs: [TL, tl2] }), ended(tl2.sessionId));
  assert.ok(!kinds(twice.actions).includes('start'));
  assert.match(blockText(twice.actions), /isn't usable after 2 tries/);
});

test('only one block note per block, holding every open question', () => {
  const asking = h(1, 'engineer', 1, {}, { questions: ['Which API?', 'Keep the flag?'] });
  const d = run(facts({ handoffs: [TL, asking] }), ended(asking.sessionId), counters({ trail: ['tech-lead'] }));
  const blocks = d.actions.filter((a) => a.kind === 'block');
  assert.equal(blocks.length, 1);
  assert.deepEqual(
    only(d.actions, 'block').questions.map((q) => q.text),
    ['Which API?', 'Keep the flag?'],
  );
  assert.deepEqual(only(d.actions, 'block').questions[0].options, ['answer on the card']);
});

test('unknown state → block with a reason, never a silent wait', () => {
  const d = run(facts(), { kind: 'moved', to: 'review' });
  assert.match(blockText(d.actions), /decide has no rule for moved/);
  const odd = run(facts(), { kind: 'teleported' } as unknown as Event);
  assert.match(blockText(odd.actions), /decide has no rule for teleported in In progress/);
});

// The rulings the scenario list doesn't cover.

test('a session that ends without a handoff is investigated', () => {
  assert.deepEqual(kinds(run(facts({ handoffs: [TL] }), ended('s-none')).actions), ['investigate']);
});

test('a stuck handoff is investigated, never rerun', () => {
  const stuck = h(1, 'engineer', 1, {}, { stuck: 'tsc: command not found' });
  const d = run(facts({ handoffs: [TL, stuck] }), ended(stuck.sessionId));
  assert.ok(!kinds(d.actions).includes('start'));
  assert.match(only(d.actions, 'investigate').about, /tsc: command not found/);
});

test('a first question goes to the tech lead with the question as its note', () => {
  const asking = h(1, 'engineer', 1, {}, { questions: ['Which API?'] });
  const d = run(facts({ handoffs: [TL, asking] }), ended(asking.sessionId));
  assert.deepEqual(started(d.actions), { role: 'tech-lead', task: 'card', round: 2, tier: 'strong' });
  assert.match(only(d.actions, 'start').note ?? '', /Which API\?/);
  assert.equal(d.counters.questions.card, 1);
});

test('the investigator routes: path B to an engineer fix round stepped up, path A every card pauses', () => {
  const stuck = h(1, 'engineer', 1, {}, { stuck: 'boom' });
  const inv = (fields: Handoff['fields']) => h(1, 'investigator', 1, fields);
  const b = inv({ path: 'B', affects: 'this card', cause: 'a bad import', evidence: 'log' });
  const d = run(facts({ handoffs: [TL, stuck, b] }), ended(b.sessionId));
  assert.deepEqual(started(d.actions), { role: 'engineer', task: 1, round: 2, tier: 'strong' });
  assert.equal(only(d.actions, 'start').note, 'a bad import');
  assert.deepEqual(d.counters.trail, ['engineer']);

  const a = inv({ path: 'A', affects: 'every card', cause: 'gh is logged out', evidence: 'log' });
  const p = run(facts({ handoffs: [TL, stuck, a] }), ended(a.sessionId));
  assert.ok(kinds(p.actions).includes('pause'));
  assert.ok(!kinds(p.actions).includes('start'));
});

test('a blocking review records its findings; a repeated finding escalates to the tech lead', () => {
  const r1 = h(1, 'reviewer', 1, { verdict: 'blocking', findings: ['blocking: F1 null check', 'minor: N1 name'] });
  const f1 = facts({ handoffs: [TL, h(1, 'engineer', 1), r1] });
  const d1 = run(f1, ended(r1.sessionId));
  assert.deepEqual(d1.counters.fixHistory['1'], [{ round: 1, findingIds: ['F1'] }]);
  assert.deepEqual(started(d1.actions), { role: 'engineer', task: 1, round: 2, tier: 'strong' });

  const r2 = h(1, 'reviewer', 2, { verdict: 'blocking', findings: 'blocking: F1 still no null check' });
  const f2 = facts({ handoffs: [TL, h(1, 'engineer', 1), r1, h(1, 'engineer', 2), r2] });
  const d2 = run(f2, ended(r2.sessionId), d1.counters);
  assert.equal(started(d2.actions).role, 'tech-lead');
  assert.deepEqual(d2.counters.trail, ['engineer', 'tech-lead']);
});

test('a QA L1 fail is a fix round the first time and escalates the second', () => {
  const qa = h('card', 'qa', 1, { level: '1', result: 'fail', criteria: 'x', screenshots: 'y' });
  const f = facts({ handoffs: [...TASKS_DONE, qa] });
  const d = run(f, ended(qa.sessionId));
  assert.deepEqual(started(d.actions), { role: 'engineer', task: 'card', round: 1, tier: 'standard' });
  assert.equal(d.counters.qaFailures['1'], 1);
  const again = run(f, ended(qa.sessionId), d.counters);
  assert.equal(started(again.actions).role, 'tech-lead');
});

test('a blocking check is counted; the second escalates', () => {
  const qa = h('card', 'qa', 1, { level: '1', result: 'pass', criteria: 'x', screenshots: 'y' });
  const check = h('card', 'check', 1, { verdict: 'blocking', findings: 'blocking: G1 lint' });
  const f = facts({ handoffs: [...TASKS_DONE, qa, check] });
  const d = run(f, ended(check.sessionId));
  assert.equal(d.counters.checkFailures, 1);
  assert.equal(started(d.actions).role, 'engineer');
  assert.equal(started(run(f, ended(check.sessionId), d.counters).actions).role, 'tech-lead');
});

test('QA L1 starts with the base merged first, and a clean check readies the card to land', () => {
  const d = run(facts({ handoffs: TASKS_DONE }), { kind: 'resumed' });
  assert.deepEqual(kinds(d.actions).slice(0, 2), ['merge-base', 'start']);
  assert.equal(only(d.actions, 'start').level, 1);
  const qa = h('card', 'qa', 1, { level: '1', result: 'pass', criteria: 'x', screenshots: 'y' });
  const check = h('card', 'check', 1, { verdict: 'clean', findings: '-' });
  const done = run(facts({ handoffs: [...TASKS_DONE, qa, check] }), ended(check.sessionId));
  assert.ok(kinds(done.actions).includes('ready-to-land'));
});

test('a stuck look stops the session and treats it as died; working looks look again', () => {
  const f = facts({ handoffs: [TL] });
  const stuck = run(f, { kind: 'look', verdict: 'stuck' });
  assert.deepEqual(kinds(stuck.actions).slice(0, 3), ['stop', 'wip-commit', 'start']);
  const working = run(f, { kind: 'look', verdict: 'working' });
  assert.deepEqual(working.actions, [{ kind: 'wait' }]);
  assert.deepEqual(working.counters.looks, ['working']);
  const third = run(f, { kind: 'look', verdict: 'working' }, counters({ looks: ['working', 'working'] }));
  assert.equal(third.actions[0].kind, 'stop');
});

test('epics only act on a landing: QA L2 or L3 on the landed work', () => {
  const epic = facts({ type: 'epic', plan: null });
  assert.deepEqual(run(epic, { kind: 'tick' }).actions, [{ kind: 'wait' }]);
  assert.deepEqual(run(epic, { kind: 'claimed' }).actions, [{ kind: 'wait' }]);
  const l2 = run(epic, { kind: 'landed', epicDone: true, initiativeDone: false });
  assert.deepEqual(started(l2.actions), { role: 'qa', task: 'card', round: 1, tier: 'standard' });
  assert.equal(only(l2.actions, 'start').level, 2);
  const l3 = run(epic, { kind: 'landed', epicDone: true, initiativeDone: true });
  assert.equal(only(l3.actions, 'start').level, 3);
  assert.deepEqual(run(epic, { kind: 'landed', epicDone: false, initiativeDone: false }).actions, [{ kind: 'wait' }]);
});

test('a landed QA L2 fail files a bug card, the second escalates to the user', () => {
  const qa = h('card', 'qa', 1, { level: '2', result: 'fail', criteria: 'journey 2 broke', screenshots: 'y' });
  const epic = facts({ type: 'epic', plan: null, handoffs: [qa] });
  const d = run(epic, ended(qa.sessionId));
  assert.equal(only(d.actions, 'bug-card').blocks, 'TEMPER-1');
  assert.equal(d.counters.qaFailures['2'], 1);
  assert.deepEqual(kinds(run(epic, ended(qa.sessionId), d.counters).actions).includes('block'), true);
});

test('decide never mutates its inputs', () => {
  const f = facts({ handoffs: [TL, h(1, 'reviewer', 1, { verdict: 'blocking', findings: 'blocking: F1 x' })] });
  const c = counters({ looks: ['working'] });
  const fCopy = structuredClone(f);
  const cCopy = structuredClone(c);
  run(f, ended('s-1-reviewer-1'), c);
  run(f, { kind: 'look', verdict: 'working' }, c);
  run(f, { kind: 'answer', text: 'x' }, c);
  assert.deepEqual(f, fCopy);
  assert.deepEqual(c, cCopy);
});
