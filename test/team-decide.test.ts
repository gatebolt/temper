import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../lib/team/decide.ts';
import type {
  Action,
  CardFacts,
  Counters,
  Current,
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
    openBugs: [],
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
    current: null,
    investigations: 0,
    handledReviews: [],
    ...over,
  };
}

const ENG1: Current = { role: 'engineer', task: 1, round: 1, tier: 'standard' };
const REV1: Current = { role: 'reviewer', task: 1, round: 1, tier: 'strong' };
const investigating = (subject: Current['subject'] = { role: 'engineer', task: 1, round: 1 }): Current => ({
  role: 'investigator',
  task: 1,
  round: 1,
  tier: 'standard',
  subject,
});

const RAN = { role: 'engineer' as const, tier: 'strong' as const, model: 'model-x', reason: 'why', summary: 'did it' };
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
  assert.deepEqual(d.actions.slice(1), [{ kind: 'pause', until: '2026-12-21T18:00:00Z' }]);
  assert.deepEqual(d.counters, { ...c, limited: true });
  const outage = run(facts({ handoffs: [TL] }), ended('s-x', { kind: 'outage' }), c);
  assert.deepEqual(kinds(outage.actions), ['comment', 'pause']);
});

test('dead session → wip-commit then the same role again; second death → block', () => {
  const f = facts({ handoffs: [TL] });
  const first = run(f, ended('s-dead', { kind: 'died' }), counters({ current: ENG1 }));
  assert.deepEqual(kinds(first.actions).slice(0, 3), ['comment', 'wip-commit', 'start']);
  assert.deepEqual(started(first.actions), { role: 'engineer', task: 1, round: 1, tier: 'standard' });
  assert.equal(first.counters.retries, 1);
  const second = run(f, ended('s-dead-2', { kind: 'died' }), first.counters);
  assert.deepEqual(kinds(second.actions), ['comment', 'block']);
  assert.match(blockText(second.actions), /died twice/);
});

test('restart mid-session: a session-ended died event retries once', () => {
  const f = facts({ handoffs: [TL, h(1, 'engineer', 1)] });
  const d = run(f, ended('s-before-restart', { kind: 'died' }), counters({ current: REV1 }));
  assert.deepEqual(kinds(d.actions), ['comment', 'wip-commit', 'start', 'label']);
  assert.deepEqual(started(d.actions), { role: 'reviewer', task: 1, round: 1, tier: 'strong' });
});

test('a session a restart interrupted: wip-commit, the retry counted, and the rerun told why', () => {
  const f = facts({ handoffs: [TL] });
  const d = run(f, ended('s-gone', { kind: 'died', interrupted: 'crashed' }), counters({ current: ENG1 }));
  assert.deepEqual(kinds(d.actions).slice(0, 3), ['comment', 'wip-commit', 'start']);
  assert.deepEqual(started(d.actions), { role: 'engineer', task: 1, round: 1, tier: 'standard' });
  assert.match(only(d.actions, 'start').note ?? '', /interrupted by a restart/);
  assert.match(only(d.actions, 'start').note ?? '', /wip commit/);
  assert.match(only(d.actions, 'comment').text, /interrupted by a restart/);
  assert.equal(d.counters.retries, 1);
});

test('two graceful restarts of the same step never block the card', () => {
  const f = facts({ handoffs: [TL] });
  const stopped = { kind: 'died', interrupted: 'stopped' } as const;
  const first = run(f, ended('s-a', stopped), counters({ current: ENG1, retries: 1 }));
  assert.deepEqual(kinds(first.actions).slice(0, 3), ['comment', 'wip-commit', 'start']);
  assert.match(only(first.actions, 'start').note ?? '', /interrupted by a restart/);
  assert.equal(first.counters.retries, 1, 'no retry counted');
  const second = run(f, ended('s-b', stopped), first.counters);
  assert.ok(!kinds(second.actions).includes('block'));
  assert.deepEqual(started(second.actions), { role: 'engineer', task: 1, round: 1, tier: 'standard' });
  assert.equal(second.counters.retries, 1);
});

test('quiet 15 minutes → investigate; flag → investigate', () => {
  const c = counters({ current: ENG1 });
  const quiet = run(facts(), { kind: 'quiet', minutes: 15 }, c);
  assert.deepEqual(only(quiet.actions, 'investigate').subject, { role: 'engineer', task: 1, round: 1 });
  assert.equal(quiet.counters.investigations, 1);
  assert.equal(only(quiet.actions, 'investigate').look, true);
  assert.deepEqual(quiet.counters.current, { ...investigating(), watching: ENG1 });
  assert.deepEqual(kinds(run(facts(), { kind: 'quiet', minutes: 14 }, c).actions), ['wait']);
  assert.deepEqual(kinds(run(facts(), { kind: 'flag' }, c).actions), ['investigate']);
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

test('PR changes requested → card-level engineer round', () => {
  const changes = [
    { id: 'rv1', text: 'rename foo' },
    { id: 'rv1', text: 'add a test' },
  ];
  const f = facts({ handoffs: TASKS_DONE, prChangesRequested: changes });
  const d = run(f, { kind: 'tick' });
  assert.deepEqual(started(d.actions), { role: 'engineer', task: 'card', round: 1, tier: 'standard' });
  assert.match(only(d.actions, 'start').note ?? '', /rename foo[\s\S]*add a test/);
  assert.deepEqual(run(facts({ handoffs: TASKS_DONE }), { kind: 'tick' }).actions, [{ kind: 'wait' }]);
});

test('landing conflict → path B', () => {
  const d = run(facts({ handoffs: TASKS_DONE }), { kind: 'landing-conflict' });
  assert.deepEqual(started(d.actions), { role: 'engineer', task: 'card', round: 1, tier: 'standard' });
  assert.deepEqual(d.counters.trail, ['engineer']);
  assert.match(only(d.actions, 'start').note ?? '', /^Conflict: merging main into the branch conflicts/);
  const ready = run(facts({ handoffs: TASKS_DONE, labels: ['ready-to-land'] }), { kind: 'landing-conflict' });
  assert.deepEqual(ready.actions[0], { kind: 'unlabel', name: 'ready-to-land' });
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
  assert.deepEqual(only(d.actions, 'block').questions[0].options, ['reply `Answer:` with what the team should do']);
});

test('unknown state → block with a reason, never a silent wait', () => {
  const odd = run(facts(), { kind: 'teleported' } as unknown as Event);
  assert.match(blockText(odd.actions), /decide has no rule for teleported in In progress/);
});

test('a session that ends without a handoff is investigated', () => {
  const d = run(facts({ handoffs: [TL] }), ended('s-none'), counters({ current: ENG1 }));
  assert.deepEqual(kinds(d.actions), ['comment', 'investigate']);
});

test('a stuck handoff is investigated, never rerun', () => {
  const stuck = h(1, 'engineer', 1, {}, { stuck: 'tsc: command not found' });
  const d = run(facts({ handoffs: [TL, stuck] }), ended(stuck.sessionId));
  assert.ok(!kinds(d.actions).includes('start'));
  assert.match(only(d.actions, 'investigate').about, /tsc: command not found/);
  assert.deepEqual(only(d.actions, 'investigate').subject, { role: 'engineer', task: 1, round: 1 });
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
  const c = counters({ current: investigating(), investigations: 1 });
  const d = run(facts({ handoffs: [TL, stuck, b] }), ended(b.sessionId), c);
  assert.deepEqual(started(d.actions), { role: 'engineer', task: 1, round: 2, tier: 'strong' });
  assert.equal(only(d.actions, 'start').note, 'a bad import');
  assert.deepEqual(d.counters.trail, ['engineer']);

  const a = inv({ path: 'A', affects: 'every card', cause: 'gh is logged out', evidence: 'log' });
  const p = run(facts({ handoffs: [TL, stuck, a] }), ended(a.sessionId), c);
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

test('a stuck look only stops the session; working looks look again', () => {
  const f = facts({ handoffs: [TL] });
  const stuck = run(f, { kind: 'look', verdict: 'stuck' });
  assert.deepEqual(stuck.actions, [{ kind: 'stop' }]);
  assert.deepEqual(stuck.counters.looks, ['stuck']);
  const working = run(f, { kind: 'look', verdict: 'working' });
  assert.deepEqual(working.actions, [{ kind: 'wait' }]);
  assert.deepEqual(working.counters.looks, ['working']);
  const third = run(f, { kind: 'look', verdict: 'working' }, counters({ looks: ['working', 'working'] }));
  assert.deepEqual(third.actions, [{ kind: 'wait' }]);
  const fourth = run(f, { kind: 'look', verdict: 'working' }, counters({ looks: ['working', 'working', 'working'] }));
  assert.equal(fourth.actions[0].kind, 'stop');
});

// An Investigator started on a quiet session, which is still running beside it.
const looking = (): Current => ({ ...investigating(), watching: ENG1 });
const lookReport = (look: string) =>
  h(1, 'investigator', 1, { path: 'C', affects: 'this card', cause: 'a long test run', evidence: 'ps', look });

test("an investigator's look: working leaves the quiet session running", () => {
  const inv = lookReport('working');
  const f = facts({ handoffs: [TL, inv] });
  const d = run(f, ended(inv.sessionId), counters({ current: looking(), investigations: 1 }));
  assert.deepEqual(kinds(d.actions), ['comment', 'wait']);
  assert.deepEqual(d.counters.looks, ['working']);
  assert.deepEqual(d.counters.current, ENG1);
  assert.equal(d.counters.investigations, 0);
  const again = run(f, { kind: 'quiet', minutes: 15 }, d.counters);
  assert.deepEqual(kinds(again.actions), ['investigate']);
  assert.deepEqual(again.counters.current, { ...looking(), round: 2 });
});

test('a fourth working look in a row is treated as stuck', () => {
  const inv = lookReport('working');
  const f = facts({ handoffs: [TL, inv] });
  const fourth = run(
    f,
    ended(inv.sessionId),
    counters({ current: looking(), looks: ['working', 'working', 'working'] }),
  );
  assert.deepEqual(kinds(fourth.actions), ['comment', 'stop']);
  assert.deepEqual(fourth.counters.current, ENG1);
  const died = run(f, ended('s-stopped', { kind: 'died' }), fourth.counters);
  assert.deepEqual(started(died.actions), { role: 'engineer', task: 1, round: 1, tier: 'standard' });
  assert.match(only(died.actions, 'comment').text, /stopped after staying quiet/);
});

test("an investigator's look: stuck stops the quiet session at once", () => {
  const inv = lookReport('stuck');
  const d = run(facts({ handoffs: [TL, inv] }), ended(inv.sessionId), counters({ current: looking() }));
  assert.deepEqual(kinds(d.actions), ['comment', 'stop']);
  assert.deepEqual(d.counters.looks, ['stuck']);
});

test('a died quiet-session investigator is retried still watching the session', () => {
  const e = { ...ended('s-inv', { kind: 'died' }), ran: { ...RAN, role: 'investigator' as const } } as Event;
  const d = run(facts({ handoffs: [TL] }), e, counters({ current: looking(), investigations: 1 }));
  assert.equal(only(d.actions, 'investigate').look, true);
  assert.deepEqual(d.counters.current, looking());
});

test('a quiet session that ends before its investigator is decided as itself; the late report is moot', () => {
  const eng = h(1, 'engineer', 1, { commit: 'abc', tests: 'pass' });
  const f = facts({ handoffs: [TL, eng] });
  const d = run(f, ended(eng.sessionId), counters({ current: looking(), investigations: 1 }));
  assert.deepEqual(started(d.actions), { role: 'reviewer', task: 1, round: 1, tier: 'strong' });
  const inv = lookReport('working');
  const late = { ...ended(inv.sessionId), ran: { ...RAN, role: 'investigator' as const } } as Event;
  const after = run(facts({ handoffs: [TL, eng, inv] }), late, d.counters);
  assert.deepEqual(kinds(after.actions), ['comment', 'wait']);
  assert.deepEqual(after.counters.current, d.counters.current);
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

test('a landed QA L2 fail files a bug card; the second goes to the tech lead, then the user', () => {
  const qa = h('card', 'qa', 1, { level: '2', result: 'fail', criteria: 'journey 2 broke', screenshots: 'y' });
  const epic = facts({ type: 'epic', plan: null, handoffs: [qa] });
  const d = run(epic, ended(qa.sessionId));
  assert.equal(only(d.actions, 'bug-card').blocks, 'TEMPER-1');
  assert.equal(d.counters.qaFailures['2'], 1);
  const second = run(epic, ended(qa.sessionId), d.counters);
  assert.ok(!kinds(second.actions).includes('bug-card'), 'no new Bug card');
  const lead = only(second.actions, 'start');
  assert.deepEqual([lead.role, lead.task, lead.level], ['tech-lead', 'card', 2]);
  assert.match(lead.note ?? '', /journey 2 broke/);
  // The tech lead settles it: QA L2 runs again with its answer.
  const tl = h('card', 'tech-lead', 1, { points: '3', plan: 'none', answer: 'the journey needs a seeded user' });
  const settled = run(facts({ type: 'epic', plan: null, handoffs: [qa, tl] }), ended(tl.sessionId), second.counters);
  const rerun = only(settled.actions, 'start');
  assert.deepEqual([rerun.role, rerun.level], ['qa', 2]);
  assert.match(rerun.note ?? '', /seeded user/);
  // A third fail, the tech lead having seen it, goes to the user.
  const third = run(epic, ended(qa.sessionId), settled.counters);
  assert.deepEqual(kinds(third.actions).includes('block'), true);
  assert.ok(!kinds(third.actions).includes('start'));
});

test("a tech lead that can't settle a landed QA failure sends it to the user", () => {
  const qa = h('card', 'qa', 1, { level: '2', result: 'fail', criteria: 'journey 2 broke', screenshots: 'y' });
  const epic = facts({ type: 'epic', plan: null, handoffs: [qa] });
  const second = run(epic, ended(qa.sessionId), counters({ qaFailures: { '1': 0, '2': 1, '3': 0 } }));
  const tl = h('card', 'tech-lead', 1, { points: '3', plan: 'none' }, { questions: ['Is journey 2 still wanted?'] });
  const d = run(facts({ type: 'epic', plan: null, handoffs: [qa, tl] }), ended(tl.sessionId), second.counters);
  assert.match(blockText(d.actions), /Is journey 2 still wanted\?/);
  const answered = run(epic, { kind: 'answer', text: 'drop journey 2' }, d.counters);
  assert.deepEqual([only(answered.actions, 'start').role, only(answered.actions, 'start').level], ['qa', 2]);
});

test('a QA L2 pass on the landed work moves its epic to Done', () => {
  const qa = h('card', 'qa', 1, { level: '2', result: 'pass', criteria: 'journeys work', screenshots: 'y' });
  const d = run(facts({ type: 'epic', plan: null, handoffs: [qa] }), ended(qa.sessionId));
  assert.deepEqual(only(d.actions, 'move'), { kind: 'move', column: 'Done' });
});

const QA_L2: Current = { role: 'qa', task: 'card', round: 1, tier: 'standard', level: 2 };
const QA_L3: Current = { ...QA_L2, level: 3 };

test("an epic's QA L2 stopped at shutdown resumes without a retry", () => {
  const epic = facts({ type: 'epic', plan: null });
  const stopped = { kind: 'died', interrupted: 'stopped' } as const;
  const d = run(epic, ended('s-qa', stopped), counters({ current: QA_L2, retries: 1 }));
  assert.deepEqual(kinds(d.actions).slice(0, 3), ['comment', 'wip-commit', 'start']);
  const s = only(d.actions, 'start');
  assert.deepEqual([s.role, s.task, s.level], ['qa', 'card', 2]);
  assert.match(s.note ?? '', /interrupted by a restart/);
  assert.equal(d.counters.retries, 1, 'no retry counted');
  assert.ok(!kinds(run(epic, ended('s-qa2', stopped), d.counters).actions).includes('block'));
});

test('a crashed initiative QA L3 is retried once', () => {
  const init = facts({ type: 'initiative', plan: null });
  const crashed = { kind: 'died', interrupted: 'crashed' } as const;
  const first = run(init, ended('s-qa', crashed), counters({ current: QA_L3 }));
  assert.deepEqual([only(first.actions, 'start').role, only(first.actions, 'start').level], ['qa', 3]);
  assert.equal(first.counters.retries, 1);
  const second = run(init, ended('s-qa2', crashed), first.counters);
  assert.match(blockText(second.actions), /died twice/);
  assert.ok(!kinds(second.actions).includes('start'));
});

test('a QA L3 pass labels the initiative wrapped, so Ops opens its project PR', () => {
  const qa = h('card', 'qa', 1, { level: '3', result: 'pass', criteria: 'regressions pass', screenshots: 'y' });
  const d = run(facts({ type: 'initiative', plan: null, handoffs: [qa] }), ended(qa.sessionId));
  assert.deepEqual(only(d.actions, 'label'), { kind: 'label', name: 'wrapped' });
  assert.equal(
    d.actions.some((a) => a.kind === 'move'),
    false,
  );
});

// Every role session gets a role comment, whatever it left.
test('a session that died, went quiet or left no handoff still gets its role comment with its cost', () => {
  const f = facts({ handoffs: [TL], costUsd: 4 });
  const comment = (d: { actions: Action[] }) => only(d.actions, 'comment').text;
  const died = comment(run(f, ended('s-x', { kind: 'died' }), counters({ current: ENG1 })));
  assert.match(died, /^\*\*engineer\*\* · strong \(model-x\) · why/);
  assert.match(died, /the session died/);
  assert.match(died, /Cost \$0\.50 · card total \$4\.00/);
  const quiet = comment(run(f, ended('s-x', { kind: 'died' }), counters({ current: ENG1, looks: ['stuck'] })));
  assert.match(quiet, /stopped after staying quiet/);
  const none = comment(run(f, ended('s-x'), counters({ current: ENG1 })));
  assert.match(none, /finished without writing one/);
  const limit = run(f, ended('s-x', { kind: 'usage-limit', resetAt: 'later' }), counters({ current: ENG1 }));
  assert.match(comment(limit), /usage limit was reached/);
  const epic = facts({ type: 'epic', plan: null });
  assert.match(comment(run(epic, ended('s-x', { kind: 'died' }))), /the session died/);
});

// A failed land is Path B trouble on its card.
test('a failed land starts an engineer fix round with the reason', () => {
  const d = run(facts({ handoffs: TASKS_DONE }), { kind: 'land-failed', reason: 'gate failed: npm test' });
  const s = only(d.actions, 'start');
  assert.deepEqual([s.role, s.task, s.round], ['engineer', 'card', 1]);
  assert.match(s.note ?? '', /the land failed: gate failed: npm test/);
  assert.deepEqual(d.counters.trail, ['engineer']);
});

test('a failed land past the fix-round cap blocks the card', () => {
  const d = run(
    facts({ handoffs: TASKS_DONE }),
    { kind: 'land-failed', reason: 'gate failed: npm test' },
    counters({ trail: ['engineer', 'tech-lead'] }),
  );
  assert.deepEqual(kinds(d.actions), ['block']);
  assert.match(blockText(d.actions), /the land failed: gate failed: npm test/);
});

// A red CI on the card's own PR is Path B too: the fix round gets the failed log, and the card lands again after it.
test("a red CI on the card's PR starts an engineer fix round with the failed log", () => {
  const landed = facts({ handoffs: TASKS_DONE, labels: ['ready-to-land'] });
  const d = run(landed, { kind: 'ci-red', log: 'FAIL test/a.test.ts' } as Event);
  const s = only(d.actions, 'start');
  assert.deepEqual([s.role, s.task, s.round], ['engineer', 'card', 1]);
  assert.match(s.note ?? '', /the PR's CI is red/);
  assert.match(s.note ?? '', /FAIL test\/a\.test\.ts/);
  assert.deepEqual(only(d.actions, 'unlabel'), { kind: 'unlabel', name: 'ready-to-land' });
});

// A failure on the project branch after cards have landed is a new Bug card blocking the Initiative.
const initiative = (over: Partial<CardFacts> = {}) =>
  facts({ type: 'initiative', plan: null, ticket: 'TEMPER-9', ...over });

test('a main-merge conflict after a landing opens one Bug card blocking the Initiative', () => {
  const e: Event = { kind: 'main-conflict', files: ['README.md', 'lib/a.ts'] };
  const bug = only(run(initiative(), e).actions, 'bug-card');
  assert.equal(bug.blocks, 'TEMPER-9');
  assert.equal(bug.text.split('\n')[0], 'merge main into the project branch');
  assert.match(bug.text, /conflicting files: README\.md, lib\/a\.ts/);
  const open = initiative({ openBugs: ['merge main into the project branch'] });
  assert.deepEqual(run(open, e).actions, [{ kind: 'wait' }]);
});

test('a main conflict in other files while its Bug is open opens no second Bug', () => {
  const open = initiative({ openBugs: ['merge main into the project branch'] });
  assert.deepEqual(run(open, { kind: 'main-conflict', files: ['lib/b.ts'] }).actions, [{ kind: 'wait' }]);
});

test("a review that comes while the project PR's Bug is open is kept for later, not marked handled", () => {
  const asked = initiative({
    openBugs: ['changes requested on the project PR'],
    prChangesRequested: [{ id: 'r2', text: 'and the docs' }],
  });
  const d = run(asked, { kind: 'tick' });
  assert.deepEqual(d.actions, [{ kind: 'wait' }]);
  assert.deepEqual(d.counters.handledReviews, []);
  const closed = run({ ...asked, openBugs: [] }, { kind: 'tick' }, d.counters);
  assert.match(only(closed.actions, 'bug-card').text, /and the docs/);
  assert.deepEqual(closed.counters.handledReviews, ['r2']);
});

test('a red project PR opens one Bug card', () => {
  const bug = only(run(initiative(), { kind: 'project-ci-red', log: 'FAIL test/a.test.ts' }).actions, 'bug-card');
  assert.equal(bug.blocks, 'TEMPER-9');
  assert.equal(bug.text.split('\n')[0], "the project PR's CI is red");
  assert.match(bug.text, /FAIL test\/a\.test\.ts/);
});

test('a second red poll does not open another', () => {
  const open = initiative({ openBugs: ["the project PR's CI is red"] });
  assert.deepEqual(run(open, { kind: 'project-ci-red', log: 'FAIL again' }).actions, [{ kind: 'wait' }]);
});

test('changes requested on the project PR open one Bug card per review', () => {
  const asked = initiative({ prChangesRequested: [{ id: 'r1', text: 'rename the flag' }] });
  const d = run(asked, { kind: 'tick' });
  assert.match(only(d.actions, 'bug-card').text, /^changes requested on the project PR\n\nrename the flag/);
  assert.deepEqual(d.counters.handledReviews, ['r1']);
  assert.deepEqual(run(asked, { kind: 'tick' }, d.counters).actions, [{ kind: 'wait' }]);
});

test('decide never mutates its inputs', () => {
  const asking = h(1, 'engineer', 2, {}, { questions: ['Which?'], sessionId: 's-ask' });
  const qa = h('card', 'qa', 1, { level: '1', result: 'fail', criteria: 'x', screenshots: 'y' });
  const reviewer = h(1, 'reviewer', 1, { verdict: 'blocking', findings: 'blocking: F1 x' });
  const f = facts({ handoffs: [TL, h(1, 'engineer', 1), reviewer, asking, qa] });
  const c = counters({
    looks: ['working'],
    questions: { perTask: { '1': 1 }, card: 1 },
    fixHistory: { '1': [{ round: 1, findingIds: ['F0'] }] },
    current: ENG1,
  });
  const fCopy = structuredClone(f);
  const cCopy = structuredClone(c);
  run(f, ended('s-1-reviewer-1'), c);
  run(f, ended('s-ask'), c);
  run(f, ended(qa.sessionId), c);
  run(f, ended('s-gone', { kind: 'died' }), c);
  run(f, { kind: 'look', verdict: 'working' }, c);
  run(f, { kind: 'answer', text: 'x' }, c);
  assert.deepEqual(f, fCopy);
  assert.deepEqual(c, cCopy);
});

test('a died investigator is retried as the investigator, then goes to the user', () => {
  const f = facts({ handoffs: [TL] });
  const d = run(f, ended('s-inv', { kind: 'died' }), counters({ current: investigating(), investigations: 1 }));
  assert.deepEqual(kinds(d.actions), ['comment', 'wip-commit', 'investigate']);
  assert.deepEqual(only(d.actions, 'investigate').subject, { role: 'engineer', task: 1, round: 1 });
  assert.equal(d.counters.retries, 1);
  const again = run(f, ended('s-inv-2', { kind: 'died' }), d.counters);
  assert.deepEqual(kinds(again.actions), ['comment', 'block']);
});

test('a stuck investigator goes to the user', () => {
  const inv = h(1, 'investigator', 1, {}, { stuck: 'no network' });
  const c = counters({ current: investigating(), investigations: 1 });
  const d = run(facts({ handoffs: [TL, inv] }), ended(inv.sessionId), c);
  assert.ok(!kinds(d.actions).includes('investigate'));
  assert.match(blockText(d.actions), /the investigation could not finish/);
  const bad = h(1, 'investigator', 1, { path: 'D', affects: 'this card', cause: 'x', evidence: 'y' });
  const b = run(facts({ handoffs: [TL, bad] }), ended(bad.sessionId), c);
  assert.match(blockText(b.actions), /has no valid path/);
});

test('a second investigation for the same trouble goes to the user', () => {
  const d = run(facts(), { kind: 'flag' }, counters({ current: ENG1, investigations: 1 }));
  assert.deepEqual(kinds(d.actions), ['block']);
});

test('an investigation is blocked by the cost limit', () => {
  const d = run(facts({ costUsd: 5, costLimitUsd: 5 }), { kind: 'flag' }, counters({ current: ENG1 }));
  assert.deepEqual(kinds(d.actions), ['block']);
  assert.match(blockText(d.actions), /cost limit reached/);
});

test("a stuck look then the stopped session's died event retries once, not twice", () => {
  const f = facts({ handoffs: [TL] });
  const looked = run(f, { kind: 'look', verdict: 'stuck' }, counters({ current: ENG1 }));
  assert.equal(looked.counters.retries, 0);
  const d = run(f, ended('s-stopped', { kind: 'died' }), looked.counters);
  assert.deepEqual(kinds(d.actions).slice(0, 3), ['comment', 'wip-commit', 'start']);
  assert.equal(d.counters.retries, 1);
});

test('an answer after a repeated-finding escalation starts the loops fresh', () => {
  const c = counters({
    trail: ['engineer', 'tech-lead'],
    fixHistory: {
      '1': [
        { round: 1, findingIds: ['F1'] },
        { round: 2, findingIds: ['F1'] },
      ],
    },
    retries: 1,
    checkFailures: 1,
    qaFailures: { '1': 1, '2': 0, '3': 0 },
    investigations: 1,
  });
  const d = run(facts({ handoffs: [TL] }), { kind: 'answer', text: 'drop F1' }, c);
  assert.deepEqual(d.counters.fixHistory, {});
  assert.equal(d.counters.retries, 0);
  assert.equal(d.counters.checkFailures, 0);
  assert.deepEqual(d.counters.qaFailures, { '1': 0, '2': 0, '3': 0 });
  assert.equal(d.counters.investigations, 0);
});

test("a story card's QA L2 fail files a bug card", () => {
  const qa = h('card', 'qa', 1, { level: '2', result: 'fail', criteria: 'journey broke', screenshots: 'y' });
  const d = run(facts({ handoffs: [...TASKS_DONE, qa] }), ended(qa.sessionId));
  assert.equal(only(d.actions, 'bug-card').blocks, 'TEMPER-1');
  assert.ok(!kinds(d.actions).includes('start'));
});

test('a QA handoff with no valid level blocks', () => {
  const qa = h('card', 'qa', 1, { level: '7', result: 'fail', criteria: 'x', screenshots: 'y' });
  const d = run(facts({ handoffs: [...TASKS_DONE, qa] }), ended(qa.sessionId));
  assert.match(blockText(d.actions), /no valid level/);
});

test('a tech-lead answer session without an answer: field is not counted as a planning rerun', () => {
  const bug = (round: number, fields: Handoff['fields']) => h('card', 'tech-lead', round, fields);
  const r1 = bug(1, { points: '2', plan: 'p' });
  const r2 = bug(2, { points: '2', plan: 'p', 'failing-test': 't' });
  const r3 = bug(3, { points: '2', plan: 'p' });
  const d = run(facts({ type: 'bug', handoffs: [r1, r2, r3] }), ended(r3.sessionId));
  assert.deepEqual(started(d.actions), { role: 'tech-lead', task: 'card', round: 4, tier: 'strong' });
  assert.equal(only(d.actions, 'start').note, undefined);
});

test("the tech lead's answer reaches the engineer as its note", () => {
  const tl2 = h('card', 'tech-lead', 2, { points: '3', plan: 'plan.md', answer: 'use REST' });
  const c = counters({ current: { role: 'tech-lead', task: 'card', round: 2, tier: 'strong', note: 'Which API?' } });
  const d = run(facts({ handoffs: [TL, tl2] }), ended(tl2.sessionId), c);
  assert.deepEqual(started(d.actions), { role: 'engineer', task: 1, round: 1, tier: 'standard' });
  assert.equal(only(d.actions, 'start').note, 'use REST');
});

test('a died PR-changes engineer is retried with its note', () => {
  const f = facts({ handoffs: TASKS_DONE, prChangesRequested: [{ id: 'rv1', text: 'rename foo' }] });
  const ticked = run(f, { kind: 'tick' });
  const d = run(f, ended('s-pr', { kind: 'died' }), ticked.counters);
  assert.deepEqual(started(d.actions), { role: 'engineer', task: 'card', round: 1, tier: 'standard' });
  assert.match(only(d.actions, 'start').note ?? '', /the last session died/);
  assert.match(only(d.actions, 'start').note ?? '', /rename foo$/);
});

test('a PR review id is handled once', () => {
  const f = facts({ handoffs: TASKS_DONE, prChangesRequested: [{ id: 'rv1', text: 'rename foo' }] });
  const first = run(f, { kind: 'tick' });
  assert.deepEqual(first.counters.handledReviews, ['rv1']);
  assert.deepEqual(run(f, { kind: 'tick' }, first.counters).actions, [{ kind: 'wait' }]);
});

test('an answer on an epic reruns its QA at the level that failed, else blocks', () => {
  const epic = facts({ type: 'epic', plan: null, handoffs: [h('card', 'qa', 1, { level: '2', result: 'fail' })] });
  const qa: Current = { role: 'qa', task: 'card', round: 1, tier: 'standard', level: 2 };
  const d = run(epic, { kind: 'answer', text: 'fixed' }, counters({ current: qa }));
  assert.deepEqual(started(d.actions), { role: 'qa', task: 'card', round: 2, tier: 'standard' });
  assert.equal(only(d.actions, 'start').level, 2);
  assert.match(blockText(run(epic, { kind: 'answer', text: 'x' }).actions), /no rule/);
});

test('a died session with nothing recorded as running blocks with a reason', () => {
  assert.match(blockText(run(facts(), ended('s', { kind: 'died' })).actions), /no rule/);
});

test('a pr review blocked by the cost limit starts its round once the limit is raised', () => {
  const changes = [{ id: 'rv1', text: 'rename foo' }];
  const over = facts({ handoffs: TASKS_DONE, prChangesRequested: changes, costUsd: 5, costLimitUsd: 5 });
  const blocked = run(over, { kind: 'tick' });
  assert.deepEqual(kinds(blocked.actions), ['block']);
  assert.deepEqual(blocked.counters.handledReviews, []);
  const raised = run({ ...over, costLimitUsd: 10 }, { kind: 'tick' }, blocked.counters);
  assert.deepEqual(started(raised.actions), { role: 'engineer', task: 'card', round: 1, tier: 'standard' });
  assert.deepEqual(raised.counters.handledReviews, ['rv1']);
});

test('a pr changes round removes ready-to-land so the card goes through review, qa and check again', () => {
  const f = facts({
    handoffs: TASKS_DONE,
    labels: ['ready-to-land'],
    prChangesRequested: [{ id: 'rv1', text: 'rename foo' }],
  });
  const d = run(f, { kind: 'tick' });
  const unlabel = d.actions.findIndex((a) => a.kind === 'unlabel' && a.name === 'ready-to-land');
  assert.ok(unlabel >= 0, JSON.stringify(d.actions));
  assert.ok(unlabel < d.actions.findIndex((a) => a.kind === 'start'));
});

test('every block the code makes carries its options and a recommendation', () => {
  const stuck = h(1, 'engineer', 1, {}, { stuck: 'boom' });
  const inv = (path: string) => h(1, 'investigator', 1, { path, affects: 'this card', cause: 'why', evidence: 'log' });
  const atInv = counters({ current: investigating(), investigations: 1 });
  const badTl = h('card', 'tech-lead', 2, { points: '3', plan: 'plan.md' });
  const qaBad = h('card', 'qa', 1, { level: '7', result: 'fail', criteria: 'x', screenshots: 'y' });
  const epic = facts({ type: 'epic', plan: null });
  const l2 = h('card', 'qa', 2, { level: '2', result: 'fail', criteria: 'journey broke', screenshots: 'y' });
  const lead = h('card', 'tech-lead', 1, {}, { stuck: 'no network' });
  const leadAt: Current = { role: 'tech-lead', task: 'card', round: 1, tier: 'strong', level: 2 };
  const qaAgain = counters({ current: QA_L2, trail: ['tech-lead'], qaFailures: { '1': 0, '2': 1, '3': 0 } });
  const blocks: [string, Action[]][] = [
    ['no rule', run(facts(), { kind: 'teleported' } as unknown as Event).actions],
    ['died with nothing running', run(facts(), ended('s', { kind: 'died' })).actions],
    ['died twice', run(facts(), ended('s', { kind: 'died' }), counters({ current: ENG1, retries: 1 })).actions],
    ['cost limit', run(facts({ costUsd: 5, costLimitUsd: 5 }), { kind: 'flag' }, counters({ current: ENG1 })).actions],
    ['investigated again', run(facts(), { kind: 'flag' }, counters({ current: ENG1, investigations: 1 })).actions],
    ['investigation unfinished', run(facts(), { kind: 'flag' }, counters({ current: investigating() })).actions],
    ['no report', run(facts({ handoffs: [TL, stuck] }), ended('s-none'), atInv).actions],
    ['path A', run(facts({ handoffs: [TL, stuck, inv('A')] }), ended(inv('A').sessionId), atInv).actions],
    ['plan unusable', run(facts({ plan: { error: 'x' }, handoffs: [TL, badTl] }), ended(badTl.sessionId)).actions],
    ['qa level', run(facts({ handoffs: [...TASKS_DONE, qaBad] }), ended(qaBad.sessionId)).actions],
    ['qa failed again', run({ ...epic, handoffs: [l2] }, ended(l2.sessionId), qaAgain).actions],
    [
      'lead stuck on qa',
      run({ ...epic, handoffs: [lead] }, ended(lead.sessionId), counters({ current: leadAt })).actions,
    ],
  ];
  for (const [name, actions] of blocks) {
    for (const q of only(actions, 'block').questions) {
      assert.ok(q.options.length > 0, `${name}: options`);
      assert.ok(
        q.options.every((o) => o !== 'answer on the card'),
        `${name}: real options, not ${q.options}`,
      );
      assert.ok(q.recommendation.trim() !== '', `${name}: a recommendation`);
    }
  }
});

test('a QA or tech lead handoff on an epic clears the died count, so a later crash is retried again', () => {
  const epic = facts({ type: 'epic', plan: null });
  const qa = h('card', 'qa', 1, { level: '2', result: 'pass', criteria: 'journeys pass', screenshots: 'y' });
  assert.equal(
    run({ ...epic, handoffs: [qa] }, ended(qa.sessionId), counters({ current: QA_L2, retries: 1 })).counters.retries,
    0,
  );
  const lead = h('card', 'tech-lead', 1, { answer: 'fixed in the bug card' });
  const leadAt: Current = { role: 'tech-lead', task: 'card', round: 1, tier: 'strong', level: 2 };
  const d = run({ ...epic, handoffs: [lead] }, ended(lead.sessionId), counters({ current: leadAt, retries: 1 }));
  assert.equal(d.counters.retries, 0);
});

test('a session that committed its handoff before it died or was interrupted ends as a normal end', () => {
  const eng = h(1, 'engineer', 1);
  for (const end of [
    { kind: 'died' },
    { kind: 'died', interrupted: 'stopped' },
    { kind: 'died', interrupted: 'crashed' },
  ] as RunEnd[]) {
    const d = run(facts({ handoffs: [TL, eng] }), ended(eng.sessionId, end), counters({ current: ENG1 }));
    assert.deepEqual(started(d.actions), { role: 'reviewer', task: 1, round: 1, tier: 'strong' }, JSON.stringify(end));
    assert.ok(!kinds(d.actions).includes('wip-commit'), JSON.stringify(end));
    assert.equal(d.counters.retries, 0);
  }
  const epic = facts({ type: 'epic', plan: null });
  const qa = h('card', 'qa', 1, { level: '2', result: 'pass', criteria: 'journeys pass', screenshots: 'y' });
  const e = run({ ...epic, handoffs: [qa] }, ended(qa.sessionId, { kind: 'died' }), counters({ current: QA_L2 }));
  assert.deepEqual(only(e.actions, 'move'), { kind: 'move', column: 'Done' });
});

test('a usage limit hit again in the same pause streak posts nothing new; any other end ends the streak', () => {
  const limit = ended('s-1', { kind: 'usage-limit' });
  const first = run(facts({ handoffs: [TL] }), limit, counters({ current: ENG1 }));
  assert.deepEqual(kinds(first.actions), ['comment', 'pause']);
  assert.equal(only(first.actions, 'pause').quiet, undefined);
  const again = run(facts({ handoffs: [TL] }), ended('s-2', { kind: 'usage-limit' }), first.counters);
  assert.deepEqual(again.actions, [{ kind: 'pause', quiet: true }]);
  const eng = h(1, 'engineer', 1, {}, { sessionId: 's-3' });
  const on = run(facts({ handoffs: [TL, eng] }), ended('s-3'), again.counters);
  assert.ok(!on.counters.limited);
  assert.deepEqual(kinds(run(facts({ handoffs: [TL, eng] }), limit, on.counters).actions), ['comment', 'pause']);
});

test("every QA L2 or L3 start first brings the epic's worktree up to the project branch's tip", () => {
  const epic = facts({ type: 'epic', plan: null });
  const landed = run(epic, { kind: 'landed', epicDone: true, initiativeDone: false });
  const answered = run(epic, { kind: 'answer', text: 'fixed' }, counters({ current: QA_L2 }));
  const lead = h('card', 'tech-lead', 1, { answer: 'the bug card fixed it' });
  const leadAt: Current = { role: 'tech-lead', task: 'card', round: 1, tier: 'strong', level: 2 };
  const settled = run({ ...epic, handoffs: [lead] }, ended(lead.sessionId), counters({ current: leadAt }));
  for (const [name, d] of [
    ['landed', landed],
    ['answered', answered],
    ['tech lead', settled],
  ] as const) {
    const at = kinds(d.actions);
    assert.ok(at.indexOf('merge-base') !== -1 && at.indexOf('merge-base') < at.indexOf('start'), `${name}: ${at}`);
  }
  const conflict = run(epic, { kind: 'landing-conflict' }, counters({ current: QA_L2 }));
  assert.match(blockText(conflict.actions), /merging the project branch into the epic's worktree conflicts/);
});

test('a project that names the card its QA file comes from passes the QA-file gate', () => {
  const named = facts({ qaFileOnMain: false, qaFileFrom: { ticket: 'KAN-3', done: false } });
  assert.equal(only(run(named, { kind: 'claimed' }).actions, 'start').role, 'tech-lead');
});

test('the size question offers an Answer: with the points, not a points label', () => {
  const over = h('card', 'tech-lead', 1, { points: '8', plan: 'none — over 5 points' });
  const lead: Current = { role: 'tech-lead', task: 'card', round: 1, tier: 'strong' };
  const d = run(facts({ points: 8, plan: null, handoffs: [over] }), ended(over.sessionId), counters({ current: lead }));
  const text = blockText(d.actions);
  assert.match(text, /answer with the points you want/);
  const options = only(d.actions, 'block')
    .questions.flatMap((q) => q.options)
    .join('\n');
  assert.match(options, /`Answer:` with the points you want/);
  assert.doesNotMatch(text + options, /points:N/);
});

test("the tech lead's split after a size question becomes drafts, and nothing more starts", () => {
  const over = h('card', 'tech-lead', 1, { points: '8', plan: 'none — over 5 points' });
  const drafts = ['Sign up — the form and its API', 'Log in — the session'];
  const split = h('card', 'tech-lead', 2, { points: '8', plan: 'none — split into drafts', drafts });
  const lead: Current = { role: 'tech-lead', task: 'card', round: 2, tier: 'strong' };
  const d = run(
    facts({ points: 8, plan: null, handoffs: [over, split] }),
    ended(split.sessionId),
    counters({ current: lead }),
  );
  assert.deepEqual(only(d.actions, 'split').drafts, drafts);
  assert.ok(!kinds(d.actions).some((k) => k === 'start' || k === 'block'), String(kinds(d.actions)));
});
