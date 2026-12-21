// A quiet session's looks, end to end without processes: the shell's quiet timer and flag reading, and decide.
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { decide } from '../lib/team/decide.ts';
import { type Flow, flagFile, readFlag } from '../lib/team/flow-lead-events.ts';
import { fillSummary, lookEnded, quietStretch, type Running } from '../lib/team/flow-lead-session.ts';
import type { Action, CardFacts, Counters, Current, Event, Handoff, Role, TeamSettings } from '../lib/team/types.ts';
import { tempDir } from './helpers/temp-dir.ts';

const MIN = 60_000;
const SETTINGS: TeamSettings = { questionsPerTask: 3, questionsPerCard: 3, quietMinutes: 15, maxLooks: 3 };
const ENG1: Current = { role: 'engineer', task: 1, round: 1, tier: 'standard' };
const TL: Handoff = {
  task: 'card',
  role: 'tech-lead',
  round: 1,
  sessionId: 's-tl',
  fields: { points: '3', plan: 'plan.md' },
  questions: [],
  stuck: null,
};

const facts = (handoffs: Handoff[]): CardFacts => ({
  ticket: 'KAN-1',
  type: 'story',
  column: 'In Progress',
  labels: [],
  points: null,
  slug: 'thing',
  base: 'main',
  qaFileOnMain: true,
  plan: [{ n: 1, name: 'task 1', tier: 'standard', reason: 'r', files: [] }],
  handoffs,
  dependsOnBlocked: false,
  prChangesRequested: null,
  costUsd: 1,
  costLimitUsd: null,
  openBugs: [],
});

const counters = (over: Partial<Counters> = {}): Counters => ({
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
});

const ended = (sessionId: string, role: Role, summary = ''): Extract<Event, { kind: 'session-ended' }> => ({
  kind: 'session-ended',
  sessionId,
  end: { kind: 'ok' },
  costUsd: 0.1,
  ran: { role, tier: 'standard', model: 'm', reason: 'r', summary },
});

const kinds = (actions: Action[]) => actions.map((a) => a.kind);

// A running session as the Flow lead keeps it; only what the quiet timer reads is real.
const running = (role: Role, ticket = 'KAN-1'): Running =>
  ({
    session: { sessionId: `s-${role}` },
    card: { id: 'card-1', ticket },
    started: { role, task: 1, round: 1, tier: 'standard', reason: 'r' },
    quietFor: null,
    lookedAt: null,
  }) as unknown as Running;

test('a session silent after a working look is looked at again after another quiet stretch', () => {
  const eng = running('engineer');
  const inv = running('investigator');
  assert.equal(quietStretch(eng, 0, 14 * MIN, 15), null);
  assert.equal(quietStretch(eng, 0, 15 * MIN, 15), 15);
  assert.equal(quietStretch(eng, 0, 22 * MIN, 15), null, 'once per stretch');
  lookEnded([eng, inv], inv, 25 * MIN);
  assert.equal(quietStretch(eng, 0, 39 * MIN, 15), null);
  assert.equal(quietStretch(eng, 0, 40 * MIN, 15), 15);
  assert.equal(quietStretch(eng, 0, 41 * MIN, 15), null);
  // Activity after the look measures the stretch from the activity.
  lookEnded([eng, inv], inv, 50 * MIN);
  assert.equal(quietStretch(eng, 60 * MIN, 70 * MIN, 15), null);
  assert.equal(quietStretch(eng, 60 * MIN, 75 * MIN, 15), 15);
});

test('four working looks over a silent session end it as stuck', () => {
  const eng = running('engineer');
  const handoffs: Handoff[] = [TL];
  let c = counters({ current: ENG1 });
  let now = 15 * MIN;
  const last: string[][] = [];
  for (let i = 1; i <= 4; i++) {
    const minutes = quietStretch(eng, 0, now, SETTINGS.quietMinutes);
    assert.ok(minutes, `look ${i} is due`);
    const q = decide(facts(handoffs), c, { kind: 'quiet', minutes }, SETTINGS);
    assert.deepEqual(kinds(q.actions), ['investigate'], `look ${i}`);
    c = q.counters;
    const round = c.current?.round ?? 0;
    const inv: Handoff = {
      task: 1,
      role: 'investigator',
      round,
      sessionId: `s-inv-${i}`,
      fields: { path: 'C', affects: 'this card', cause: 'still running', evidence: 'ps', look: 'working' },
      questions: [],
      stuck: null,
    };
    handoffs.push(inv);
    const d = decide(facts(handoffs), c, ended(inv.sessionId, 'investigator'), SETTINGS);
    c = d.counters;
    last.push(kinds(d.actions));
    now += 5 * MIN;
    lookEnded([eng, running('investigator')], running('investigator'), now);
    now += SETTINGS.quietMinutes * MIN;
  }
  assert.deepEqual(last, [
    ['comment', 'wait'],
    ['comment', 'wait'],
    ['comment', 'wait'],
    ['comment', 'stop'],
  ]);
  assert.deepEqual(c.current, ENG1);
});

test('a watchdog flag and a quiet event on the same stretch start one investigator and never block', () => {
  const f = facts([TL]);
  const flag: Event = { kind: 'flag', quiet: true };
  const quiet: Event = { kind: 'quiet', minutes: 15 };
  for (const [first, second] of [
    [flag, quiet],
    [quiet, flag],
  ]) {
    const a = decide(f, counters({ current: ENG1 }), first, SETTINGS);
    assert.deepEqual(kinds(a.actions), ['investigate'], first.kind);
    assert.equal((a.actions[0] as Extract<Action, { kind: 'investigate' }>).look, true, first.kind);
    const b = decide(f, a.counters, second, SETTINGS);
    assert.deepEqual(kinds(b.actions), ['wait'], `${first.kind} then ${second.kind}`);
    assert.deepEqual(b.counters, a.counters);
  }
});

test("a quiet-session flag raised before that session's last look ended is dropped", () => {
  const dir = tempDir('quiet-flag-');
  const posted: string[] = [];
  const eng = running('engineer');
  const f = { o: { paths: { state: dir }, post: (l: string) => posted.push(l) }, running: [eng] } as unknown as Flow;
  eng.lookedAt = Date.parse('2026-12-21T10:20:00Z');
  const write = (raisedAt: string) =>
    writeFileSync(flagFile(f.o), JSON.stringify({ raisedAt, kind: 'quiet-session', ticket: 'KAN-1' }));
  write('2026-12-21T10:15:00Z');
  const stale = readFlag(f, []);
  assert.equal(stale.found, null);
  assert.ok(!existsSync(flagFile(f.o)));
  assert.deepEqual(posted, []);
  write('2026-12-21T10:40:00Z');
  const fresh = readFlag(f, [{ cards: [eng.card] }] as unknown as Parameters<typeof readFlag>[1]);
  assert.deepEqual(fresh.found?.event, { kind: 'flag', quiet: true });
  assert.ok(existsSync(join(dir, 'watchdog-flag.json')));
});

// A Flow with these sessions running and its flag file in a fresh folder; posted collects what it says.
function flagged(runs: Running[]) {
  const dir = tempDir('flag-');
  const posted: string[] = [];
  const f = { o: { paths: { state: dir }, post: (l: string) => posted.push(l) }, running: runs } as unknown as Flow;
  const ctxs = [{ cards: runs.map((r) => r.card) }] as unknown as Parameters<typeof readFlag>[1];
  const write = (flag: object) => writeFileSync(flagFile(f.o), JSON.stringify(flag));
  return { f, posted, ctxs, write, exists: () => existsSync(flagFile(f.o)) };
}

test('a watcher-frozen flag starts no Investigator: it is said once and removed', () => {
  const t = flagged([running('engineer')]);
  t.write({ raisedAt: '2026-12-21T10:15:00Z', kind: 'watcher-frozen' });
  const read = readFlag(t.f, t.ctxs);
  assert.equal(read.found, null);
  assert.ok(!t.exists());
  assert.equal(t.posted.length, 1);
  assert.match(t.posted[0], /watcher-frozen|frozen/);
});

test('a quiet-session flag maps only to a session running on its ticket; one that names none is removed', () => {
  const t = flagged([running('engineer', 'KAN-1')]);
  t.write({ raisedAt: '2026-12-21T10:15:00Z', kind: 'quiet-session', ticket: 'KAN-2' });
  assert.equal(readFlag(t.f, t.ctxs).found, null);
  assert.ok(!t.exists());
  t.write({ raisedAt: '2026-12-21T10:15:00Z', kind: 'quiet-session' });
  assert.equal(readFlag(t.f, t.ctxs).found, null, 'no ticket names no session');
  assert.ok(!t.exists());
  t.write({ raisedAt: '2026-12-21T10:15:00Z', kind: 'quiet-session', ticket: 'KAN-1' });
  const read = readFlag(t.f, t.ctxs);
  assert.deepEqual(read.found?.event, { kind: 'flag', quiet: true });
  assert.ok(t.exists(), 'kept until acted on');
  read.done();
  assert.ok(!t.exists());
});

test('a quiet-session flag on a card whose session has ended names nothing', () => {
  const t = flagged([]);
  const ctxs = [{ cards: [{ id: 'card-1', ticket: 'KAN-1' }] }] as unknown as Parameters<typeof readFlag>[1];
  t.write({ raisedAt: '2026-12-21T10:15:00Z', kind: 'quiet-session', ticket: 'KAN-1' });
  assert.equal(readFlag(t.f, ctxs).found, null);
  assert.ok(!t.exists());
});

test("the role comment's summary is the session's last printed line, else the handoff's first field", () => {
  const withLine = fillSummary(ended('s-tl', 'tech-lead', 'Planned 3 points in 1 task.'), facts([TL]));
  assert.equal(withLine.ran.summary, 'Planned 3 points in 1 task.');
  assert.equal(fillSummary(ended('s-tl', 'tech-lead', '  '), facts([TL])).ran.summary, 'points: 3');
  assert.equal(fillSummary(ended('s-x', 'engineer'), facts([TL])).ran.summary, 'the session printed no summary');
});

test('a quiet-session investigator that leaves out look is taken as stuck', () => {
  const watching: Current = {
    role: 'investigator',
    task: 1,
    round: 1,
    tier: 'standard',
    subject: { role: 'engineer', task: 1, round: 1 },
    watching: ENG1,
  };
  const inv: Handoff = {
    task: 1,
    role: 'investigator',
    round: 1,
    sessionId: 's-inv',
    fields: { path: 'B', affects: 'this card', cause: 'a loop', evidence: 'ps' },
    questions: [],
    stuck: null,
  };
  const d = decide(
    facts([TL, inv]),
    counters({ current: watching, investigations: 1 }),
    ended('s-inv', 'investigator'),
    SETTINGS,
  );
  assert.deepEqual(kinds(d.actions), ['comment', 'stop']);
  assert.deepEqual(d.counters.current, ENG1);
});
