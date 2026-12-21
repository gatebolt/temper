import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  afterDeath,
  afterQuestion,
  afterTrouble,
  fixRoundExit,
  quietVerdict,
  resetOnAnswer,
  type Trouble,
} from '../lib/team/escalate.ts';
import type { Counters, Role, TeamSettings } from '../lib/team/types.ts';

const SETTINGS: TeamSettings = { questionsPerTask: 3, questionsPerCard: 3, quietMinutes: 20, maxLooks: 3 };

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

const trouble = (path: Trouble['path'], from: Role = 'engineer', over: Partial<Trouble> = {}): Trouble => ({
  path,
  task: 1,
  from,
  ...over,
});

test('path A affecting every card pauses all', () => {
  const r = afterTrouble(trouble('A', 'engineer', { affects: 'every card' }), counters());
  assert.equal(r.to, 'pause-all');
  assert.deepEqual(r.counters.trail, []);
});

test('path A affecting this card goes to the user', () => {
  assert.equal(afterTrouble(trouble('A', 'engineer', { affects: 'this card' }), counters()).to, 'user');
  assert.equal(afterTrouble(trouble('A'), counters()).to, 'user');
});

test('path B gives one engineer round then the tech lead then the user', () => {
  const first = afterTrouble(trouble('B', 'reviewer'), counters());
  assert.equal(first.to, 'engineer');
  assert.deepEqual(first.counters.trail, ['engineer']);
  const second = afterTrouble(trouble('B', 'reviewer'), first.counters);
  assert.equal(second.to, 'tech-lead');
  assert.deepEqual(second.counters.trail, ['engineer', 'tech-lead']);
  const third = afterTrouble(trouble('B', 'reviewer'), second.counters);
  assert.equal(third.to, 'user');
  assert.deepEqual(third.counters.trail, ['engineer', 'tech-lead']);
});

test('path B from the tech lead goes to the user', () => {
  assert.equal(afterTrouble(trouble('B', 'tech-lead'), counters()).to, 'user');
});

test('path B from the engineer gets one engineer fix round, then the tech lead', () => {
  const first = afterTrouble(trouble('B', 'engineer'), counters());
  assert.equal(first.to, 'engineer');
  assert.equal(afterTrouble(trouble('B', 'engineer'), counters({ trail: ['engineer'] })).to, 'tech-lead');
});

test('a closed path B trail never returns to the engineer', () => {
  const r = afterTrouble(trouble('B', 'reviewer'), counters({ trail: ['tech-lead'] }));
  assert.equal(r.to, 'user');
});

test('path C goes to the tech lead then the user', () => {
  const first = afterTrouble(trouble('C'), counters());
  assert.equal(first.to, 'tech-lead');
  assert.deepEqual(first.counters.trail, ['tech-lead']);
  assert.equal(afterTrouble(trouble('C'), first.counters).to, 'user');
});

test('path C from the tech lead goes to the user', () => {
  assert.equal(afterTrouble(trouble('C', 'tech-lead'), counters()).to, 'user');
});

test('never more than 2 hops before the user', () => {
  const two = counters({ trail: ['engineer', 'tech-lead'] });
  assert.equal(afterTrouble(trouble('B', 'reviewer'), two).to, 'user');
  assert.equal(afterTrouble(trouble('C'), two).to, 'user');
});

test('afterTrouble never changes the counters it is given', () => {
  const before = counters();
  afterTrouble(trouble('B', 'reviewer'), before);
  assert.deepEqual(before.trail, []);
});

function ask(n: number, task: 1 | 2 = 1, start = counters()) {
  let c = start;
  let to = '';
  for (let i = 0; i < n; i++) ({ to, counters: c } = afterQuestion('engineer', task, c, SETTINGS));
  return { to, counters: c };
}

test('a fourth question on a task goes to the user', () => {
  assert.equal(ask(3).to, 'tech-lead');
  assert.equal(ask(4).to, 'user');
  assert.equal(ask(4).counters.questions.perTask['1'], 4);
});

test('a fourth question on the card across tasks goes to the user', () => {
  const two = ask(2, 1);
  assert.equal(afterQuestion('engineer', 2, two.counters, SETTINGS).to, 'tech-lead');
  const three = afterQuestion('engineer', 2, two.counters, SETTINGS).counters;
  assert.equal(afterQuestion('engineer', 2, three, SETTINGS).to, 'user');
});

test('a question the tech lead has already seen goes to the user', () => {
  assert.equal(afterQuestion('engineer', 1, counters({ trail: ['tech-lead'] }), SETTINGS).to, 'user');
});

test('a question from the tech lead goes to the user', () => {
  assert.equal(afterQuestion('tech-lead', 1, counters(), SETTINGS).to, 'user');
});

test('afterQuestion never changes the counters it is given', () => {
  const before = counters();
  afterQuestion('engineer', 1, before, SETTINGS);
  assert.deepEqual(before.questions, { perTask: {}, card: 0 });
});

test('the user answer resets the caps', () => {
  const capped = ask(4).counters;
  const reset = resetOnAnswer({ ...capped, trail: ['engineer', 'tech-lead'] });
  assert.deepEqual(reset.questions, { perTask: {}, card: 0 });
  assert.deepEqual(reset.trail, []);
  assert.equal(afterQuestion('engineer', 1, reset, SETTINGS).to, 'tech-lead');
});

test('resetOnAnswer starts every loop fresh, keeping what is running and the handled reviews', () => {
  const current = { role: 'engineer' as const, task: 1, round: 2, tier: 'strong' as const };
  const looped = counters({
    fixHistory: { '1': [{ round: 1, findingIds: ['F1'] }] },
    retries: 1,
    checkFailures: 1,
    qaFailures: { '1': 1, '2': 1, '3': 0 },
    investigations: 1,
    current,
    handledReviews: ['r1'],
  });
  const reset = resetOnAnswer(looped);
  assert.deepEqual(reset.fixHistory, {});
  assert.equal(reset.retries, 0);
  assert.equal(reset.checkFailures, 0);
  assert.deepEqual(reset.qaFailures, { '1': 0, '2': 0, '3': 0 });
  assert.equal(reset.investigations, 0);
  assert.deepEqual(reset.current, current);
  assert.deepEqual(reset.handledReviews, ['r1']);
});

test('the same finding after 2 rounds escalates', () => {
  assert.equal(
    fixRoundExit([
      { round: 1, findingIds: ['F1', 'F2'] },
      { round: 2, findingIds: ['F2'] },
    ]),
    'escalate',
  );
  assert.equal(
    fixRoundExit([
      { round: 1, findingIds: ['F1'] },
      { round: 2, findingIds: ['F3'] },
    ]),
    'continue',
  );
});

test('any finding after 3 rounds escalates', () => {
  const rounds = [1, 2, 3].map((round) => ({ round, findingIds: [`F${round}`] }));
  assert.equal(fixRoundExit(rounds), 'escalate');
  assert.equal(fixRoundExit(rounds.slice(0, 2)), 'continue');
});

test('a clean third round does not escalate', () => {
  const rounds = [
    { round: 1, findingIds: ['F1'] },
    { round: 2, findingIds: ['F2'] },
    { round: 3, findingIds: [] },
  ];
  assert.equal(fixRoundExit(rounds), 'continue');
});

test('at most three still-working looks in a row; the fourth is stuck', () => {
  assert.equal(quietVerdict(['working', 'working'], 3), 'look-again');
  assert.equal(quietVerdict(['working', 'working', 'working'], 3), 'look-again');
  assert.equal(quietVerdict(['working', 'working', 'working', 'working'], 3), 'stuck');
  assert.equal(quietVerdict(['stuck', 'working', 'working', 'working'], 3), 'look-again');
});

test('a stuck look is stuck', () => {
  assert.equal(quietVerdict(['stuck'], 3), 'stuck');
  assert.equal(quietVerdict([], 3), 'look-again');
});

test('a dead session is retried once', () => {
  assert.equal(afterDeath(0), 'retry');
  assert.equal(afterDeath(1), 'user');
});
