import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Progress } from '../lib/team/core/decisions/history.ts';
import { builtSoFar } from '../lib/team/core/ticket/built-so-far.ts';
import { A_BUG, asksFor, follow, NEEDS_NEW_STRUCTURE, planned, type Script, planWith } from './helpers/follow-card.ts';
import { leaveOut } from './helpers/moved-pieces.ts';
import { BOTH_PIECES, eventsBefore, followSplit } from './helpers/split-card.ts';

const THREE_TASKS = [planned(1, 'Haiku'), planned(2, 'Sonnet'), planned(3, 'Opus')];
const before = (step: string, script: Script = {}): Progress => ({
  plan: planWith(THREE_TASKS),
  events: eventsBefore(step, follow(THREE_TASKS, script)),
});

test('nothing is built before the first step ends', () => {
  assert.equal(builtSoFar({ plan: null, events: [] }), 'Nothing yet.');
  const chore = { kind: 'built-as', type: 'chore', docsOnly: false } as const;
  assert.equal(builtSoFar({ plan: null, events: [chore] }), 'Nothing yet.');
});

test('a design alone is named', () => {
  assert.equal(builtSoFar({ ...before('tech-lead card r1'), plan: null }), 'the design.');
});

test('the root cause of a bug is named first', () => {
  const { events } = follow(THREE_TASKS, { rounds: { 'investigator card r1': NEEDS_NEW_STRUCTURE } }, [A_BUG]);
  assert.equal(builtSoFar({ plan: null, events: events.slice(0, 2) }), 'the root cause.');
  assert.equal(builtSoFar({ plan: null, events: events.slice(0, 3) }), 'the root cause and the design.');
});

test('a plan of which no task is finished is named without its tasks', () => {
  assert.equal(builtSoFar(before('reviewer 1 r1')), 'the design and the plan.');
});

test('two of three tasks are counted once their review is clean', () => {
  assert.equal(builtSoFar(before('engineer 3 r1')), 'the design, the plan and 2 of 3 tasks.');
});

test('a finished card names each step up to the pull request', () => {
  const { events } = follow(THREE_TASKS);
  assert.equal(
    builtSoFar({ plan: planWith(THREE_TASKS), events }),
    'the design, the plan, 3 of 3 tasks, the docs, QA, the Check and the pull request.',
  );
});

test('QA and the Check that failed, or came before a later fix, are not named', () => {
  const checkFails = { rounds: { 'check card r1': asksFor('engineer', 'K1') } };
  const checkFailed = before('engineer card r1', checkFails);
  assert.equal(builtSoFar(checkFailed), 'the design, the plan, 3 of 3 tasks, the docs and QA.');
  const fixed = before('reviewer card r1', checkFails);
  assert.equal(builtSoFar(fixed), 'the design, the plan, 3 of 3 tasks and the docs.');
});

test('a split card counts its sub-tickets, as the tasks of later ones are not planned yet', () => {
  const walk = followSplit();
  const firstBuilt = { plan: planWith(BOTH_PIECES.slice(0, 2)), events: eventsBefore('tech-lead card r2', walk) };
  assert.equal(builtSoFar(firstBuilt), 'the design, the plan, 2 tasks and 1 of 2 sub-tickets.');
  const oneTask = { plan: planWith(BOTH_PIECES.slice(0, 2)), events: eventsBefore('engineer 2 r1', walk) };
  assert.equal(builtSoFar(oneTask), 'the design, the plan and 1 task.');
});

test('a sub-ticket that the user took out is not counted', () => {
  const plan = BOTH_PIECES.slice(0, 2);
  const events = eventsBefore('tech-lead card r2', followSplit()).flatMap((event) =>
    event.kind === 'round' && event.handoff.fields.split !== undefined
      ? [event, { kind: 'split-made', tickets: ['KAN-2', 'KAN-3'] } as const]
      : [event],
  );
  assert.equal(
    builtSoFar(leaveOut({ plan: planWith(plan), events }, 'KAN-3')),
    'the design, the plan, 2 tasks and 1 of 1 sub-ticket.',
  );
});
