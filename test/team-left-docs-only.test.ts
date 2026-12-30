import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEvent, Progress } from '../lib/team/core/decisions/history.ts';
import { leftOpenIn } from '../lib/team/core/decisions/left-docs-only.ts';
import { nextStep } from '../lib/team/core/decisions/next-step.ts';
import type { RoleStep } from '../lib/team/core/decisions/role-step.ts';
import type { PrComment } from '../lib/team/core/types.ts';
import {
  A_BUG,
  accepted,
  asksFor,
  blockingFinding,
  CI_FAILED,
  commented,
  CONFLICT,
  DOCS_ONLY,
  follow,
  found,
  GATE_FAILED,
  LEFT,
  nameOf,
  oneTask,
  stepNamed,
  twoTasks,
  type Outcome,
  type Script,
} from './helpers/follow-card.ts';
import { asks } from './helpers/split-card.ts';

const NEEDS_CODE: Outcome = { fields: { docs: 'none — it is code' }, ...found(blockingFinding('W1')) };
const K1 = found(blockingFinding('K1'));
const WHY: PrComment = { id: 'line-1', author: 'ana', text: 'Why pnpm?', place: null };
const FLAG: PrComment = { id: 'line-2', author: 'junayed', text: 'Add a flag', place: null };

const docsEvents = (script: Script = {}): CardEvent[] => follow([], script, [DOCS_ONLY]).events;
const goOn = (before: readonly CardEvent[], script: Script = {}) => follow(twoTasks, script, before);

// The last thing that happened is the trouble itself.
function untilTrouble(script: Script, trouble: (event: CardEvent) => boolean): CardEvent[] {
  const events = docsEvents(script);
  return events.slice(0, events.findIndex(trouble) + 1);
}

const byCheck = (event: CardEvent) => event.kind === 'round' && event.handoff.role === 'check';
const byLanding = ({ kind }: CardEvent) => kind === 'landing-failed';

const CHECK_BLOCKED = untilTrouble({ rounds: { 'check card r1': K1 } }, byCheck);
const CI_RED = untilTrouble({ landings: [CI_FAILED] }, byLanding);
const GATE_RED = untilTrouble({ landings: [GATE_FAILED] }, byLanding);
const CONFLICTED = untilTrouble({ landings: [CONFLICT] }, byLanding);
const CODE_NEEDED = docsEvents({ rounds: { 'tech-writer card r1': NEEDS_CODE } });
const FINISHED = docsEvents();

function roleAfter(events: readonly CardEvent[], plan: Progress['plan'] = null): RoleStep {
  const step = nextStep({ plan, events });
  assert.ok(step.kind === 'run', step.kind);
  return step;
}

const teamFrom = (check: number) => [
  'architect card r1',
  'tech-lead card r1',
  'engineer 1 r1',
  'reviewer 1 r1',
  'engineer 2 r1',
  'reviewer 2 r1',
  'tech-writer card r2',
  'merge-base',
  'qa card r1',
  'clear-scratch',
  `check card r${check}`,
  'land',
];

for (const [what, before, check] of [
  ['with nothing open', FINISHED.slice(0, 2), 1],
  ['after a Check that blocked', CHECK_BLOCKED, 2],
  ['after red CI', CI_RED, 2],
  ['after a red gate', GATE_RED, 2],
  ['after a conflict with main', CONFLICTED, 2],
  ['after a finding of the Tech writer about code', CODE_NEEDED, 1],
] satisfies [string, CardEvent[], number][]) {
  test(`once docs-only is off, the whole team builds the card, ${what}`, () => {
    const walk = goOn([...before, LEFT]);
    assert.deepEqual(walk.order, teamFrom(check));
    assert.equal(stepNamed('tech-writer card r2', walk).note, null);
    assert.equal(stepNamed(`check card r${check}`, walk).note, null);
  });
}

test('one failure of the Check from before and one new one start a fix, and no decision', () => {
  const walk = goOn([...CHECK_BLOCKED, LEFT], { rounds: { 'check card r2': asksFor('tech-lead', 'K2') } });
  assert.equal(walk.order[walk.order.indexOf('check card r2') + 1], 'engineer card r1');
  assert.equal(stepNamed('engineer card r1', walk).decision, null);
});

test('two failures from before and one new one start a fix, and no decision', () => {
  const failedTwice = docsEvents({ rounds: { 'check card r1': K1, 'check card r2': K1 } });
  const walk = goOn([...failedTwice, LEFT], { rounds: { 'check card r3': asksFor('tech-lead', 'K2') } });
  assert.equal(walk.order[walk.order.indexOf('check card r3') + 1], 'engineer card r1');
  assert.equal(stepNamed('engineer card r1', walk).decision, null);
});

test('a gate that was in doubt before starts nothing', () => {
  const checking = FINISHED.slice(0, 4);
  const inDoubt: CardEvent = { kind: 'gate-in-doubt', ...accepted(roleAfter(checking), K1) };
  const walk = goOn([...checking, inDoubt, LEFT]);
  assert.deepEqual(walk.order, teamFrom(2));
  assert.equal(stepNamed('check card r2', walk).note, null);
});

const ASKED = [DOCS_ONLY, asks(roleAfter([DOCS_ONLY]), 'user')];
const FIXED = docsEvents({ rounds: { 'check card r1': K1 } });

test('only a card that was docs-only first has something left from then', () => {
  for (const events of [follow(oneTask).events, [LEFT], [A_BUG], FINISHED, CHECK_BLOCKED]) {
    assert.equal(leftOpenIn(events), null);
  }
});

for (const [what, before, open] of [
  ['nothing', FINISHED.slice(0, 2), []],
  ['a question', ASKED, ['The Tech writer asked: Which?']],
  [
    'a Check that blocked',
    CHECK_BLOCKED,
    ['The Check (the whole card, round 1):\nblocking: K1 lib/a.ts:3 K1 is wrong'],
  ],
  ['red CI, without its log', CI_RED, ['CI failed on commit c1: CI / test, ci/ext']],
  ['a red gate', GATE_RED, ['landing failed: pnpm test failed']],
  ['a conflict', CONFLICTED, ['conflict in lib/a.ts']],
  [
    'a finding about code',
    CODE_NEEDED,
    ['The Tech writer (the whole card, round 1):\nblocking: W1 lib/a.ts:3 W1 is wrong'],
  ],
  [
    'comments',
    [...FINISHED, commented(WHY, FLAG)],
    ['ana on the pull request: Why pnpm?', 'junayed on the pull request: Add a flag'],
  ],
  ['a failure that was fixed, and is not told', FIXED, []],
] satisfies [string, CardEvent[], string[]][]) {
  test(`what stood open when docs-only came off: ${what}`, () => {
    assert.deepEqual(leftOpenIn([...before, LEFT]), open);
  });
}

test('red CI and a comment after it are both told, the failure first', () => {
  const [ci, comment] = leftOpenIn([...CI_RED, commented(WHY), LEFT]) ?? [];
  assert.match(ci, /^CI failed/);
  assert.match(comment, /^ana /);
});

test('every step of the team has what stood open, also after a later comment', () => {
  const { events, roleSteps } = goOn([...CHECK_BLOCKED, LEFT]);
  const again = roleAfter([...events, commented(WHY)], twoTasks);
  assert.equal(nameOf(again), 'tech-lead card r2');
  const open = leftOpenIn([...CHECK_BLOCKED, LEFT]);
  assert.equal(open?.length, 1);
  for (const step of [...roleSteps, again]) assert.deepEqual(step.leftOpen, open, nameOf(step));
  for (const step of follow(oneTask).roleSteps) assert.equal(step.leftOpen, null, nameOf(step));
});
