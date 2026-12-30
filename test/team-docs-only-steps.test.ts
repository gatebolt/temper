import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAfterCodeFinding, mustChangeDocs } from '../lib/team/core/decisions/docs-only-steps.ts';
import type { CardEvent, LandingFailure, RoundSoFar } from '../lib/team/core/decisions/history.ts';
import { nextStep, type Step } from '../lib/team/core/decisions/next-step.ts';
import type { RoleStep } from '../lib/team/core/decisions/role-step.ts';
import { findingIdsOf } from '../lib/team/core/note.ts';
import {
  accepted,
  ANSWER,
  answersTo,
  blockingFinding,
  CI_FAILED,
  commented,
  CONFLICT,
  DOCS_ONLY,
  follow,
  found,
  GATE_FAILED,
  nameOf,
  oneTask,
  stepNamed,
  type Outcome,
  type Script,
  type Walk,
} from './helpers/follow-card.ts';
import { assertGoesOnTheSame } from './helpers/going-on.ts';
import { answers, asks } from './helpers/split-card.ts';

const FROM_THE_MERGE = ['merge-base', 'clear-scratch'];
const RETRIED: CardEvent = { kind: 'retried' };
const ANSWERED: CardEvent = { kind: 'user-answered', answer: ANSWER, comments: ['m1'] };
const NEEDS_CODE = found(blockingFinding('W1'));
const WROTE_README: Outcome = { fields: { commit: 'c1', docs: ['README.md'] } };

const followDocs = (script: Script = {}) => follow([], script, [DOCS_ONLY]);

const goOn = ({ events }: Walk, word: CardEvent, script: Script = {}) => follow([], script, [...events, word]);

function stepAfter(events: readonly CardEvent[]): Step {
  const progress = { plan: null, events };
  assertGoesOnTheSame(progress);
  return nextStep(progress);
}

function roleAfter(events: readonly CardEvent[]): RoleStep {
  const step = stepAfter(events);
  assert.ok(step.kind === 'run', step.kind);
  return step;
}

// The event that starts the card has no step in the order.
function eventsBeforeFix({ events, order }: Walk): CardEvent[] {
  return events.slice(0, 1 + order.indexOf('tech-writer card r2'));
}

const roundsOfTechWriter = ({ roleSteps }: Walk) =>
  roleSteps.filter(({ role }) => role === 'tech-writer').map(({ round }) => round);

const triesShown = ({ asked, order }: Walk) => {
  assert.ok(asked, order.join(', '));
  return asked.tried.length;
};

test('the Tech writer builds a docs-only Chore, and only the Check judges it', () => {
  const { order, roleSteps } = followDocs();
  assert.deepEqual(order, ['tech-writer card r1', ...FROM_THE_MERGE, 'check card r1', 'land']);
  for (const { model, reason, note, builtAs } of roleSteps) {
    assert.deepEqual([model, reason, note], ['Sonnet', 'the card changes only text', null]);
    assert.deepEqual(builtAs, { type: 'chore', docsOnly: true });
  }
});

test('what the Check blocks goes to the Tech writer, and then the Check looks again', () => {
  const walk = followDocs({ rounds: { 'check card r1': found(blockingFinding('K1')) } });
  assert.deepEqual(walk.order.slice(4), ['tech-writer card r2', ...FROM_THE_MERGE, 'check card r2', 'land']);
  const { note } = stepNamed('tech-writer card r2', walk);
  assert.deepEqual([note?.reason, note?.from, note?.to], ['check-blocking', 'check', 'tech-writer']);
  assert.deepEqual(findingIdsOf(note), ['K1']);
  const again = stepNamed('check card r2', walk).note;
  assert.deepEqual([again?.reason, again?.to, findingIdsOf(again)], ['check-blocking', 'check', ['K1']]);
});

for (const failure of [CI_FAILED, GATE_FAILED, CONFLICT] satisfies LandingFailure[]) {
  test(`a landing that ends with ${failure.reason} goes to the Tech writer, and then the Check looks again`, () => {
    const walk = followDocs({ landings: [failure] });
    assert.deepEqual(walk.order.slice(4), ['land', 'tech-writer card r2', ...FROM_THE_MERGE, 'check card r2', 'land']);
    const { note } = stepNamed('tech-writer card r2', walk);
    assert.deepEqual([note?.reason, note?.from, note?.to], [failure.reason, 'watcher', 'tech-writer']);
  });
}

const FAILURES_OF: Record<string, (times: number, firstRound: number) => Script> = {
  'the Check': (times, firstRound) => ({
    rounds: Object.fromEntries(
      Array.from({ length: times }, (_, i) => [`check card r${firstRound + i}`, found(blockingFinding('K1'))]),
    ),
  }),
  landing: (times) => ({ landings: Array.from({ length: times }, () => GATE_FAILED) }),
};
const WHAT_FAILED_TWICE: Record<string, string> = {
  'the Check': 'The Check has blocked 2 times in a row on the whole card',
  landing: 'Landing has failed 2 times in a row on the whole card',
};

for (const [judge, failures] of Object.entries(FAILURES_OF)) {
  const failedTwice = () => followDocs(failures(2, 1));

  test(`the second failure of ${judge} in a row asks the user, and speaks of no decision`, () => {
    const walk = failedTwice();
    assert.deepEqual(roundsOfTechWriter(walk), [1, 2]);
    assert.equal(triesShown(walk), 2);
    assert.deepEqual([walk.asked?.what, walk.asked?.needsCode], [WHAT_FAILED_TWICE[judge], false]);
  });

  test(`after two failures of ${judge}, a move to Ready gives one more try`, () => {
    assert.equal(goOn(failedTwice(), RETRIED).order.at(-1), 'land');
    const again = goOn(failedTwice(), RETRIED, failures(1, 3));
    assert.deepEqual(roundsOfTechWriter(again), [3]);
    assert.equal(triesShown(again), 3);
  });

  test(`after two failures of ${judge}, an answer starts the count again`, () => {
    const answered = goOn(failedTwice(), ANSWERED, failures(1, 3));
    assert.deepEqual(roundsOfTechWriter(answered), [3, 4]);
    assert.equal(answered.order.at(-1), 'land');
    assert.equal(answersTo(stepNamed('tech-writer card r3', answered)).at(-1)?.answer, ANSWER);
    const again = goOn(failedTwice(), ANSWERED, failures(2, 3));
    assert.deepEqual(roundsOfTechWriter(again), [3, 4]);
    assert.equal(triesShown(again), 2);
  });

  test(`a question that the user answers between two failures of ${judge} starts the count again`, () => {
    const atFix = eventsBeforeFix(followDocs(failures(1, 1)));
    const asked = [...atFix, asks(roleAfter(atFix), 'user')];
    assert.equal(stepAfter(asked).kind, 'ask-question');
    const walk = follow([], failures(1, 2), [...asked, ANSWERED]);
    assert.deepEqual(roundsOfTechWriter(walk), [2, 3]);
    assert.equal(walk.order.at(-1), 'land');
  });
}

test('a Check that passes between two that block starts the count again', () => {
  const walk = followDocs({
    rounds: { 'check card r1': found(blockingFinding('K1')), 'check card r3': found(blockingFinding('K1')) },
    landings: [GATE_FAILED],
  });
  assert.deepEqual(roundsOfTechWriter(walk), [1, 2, 3, 4]);
  assert.equal(walk.order.at(-1), 'land');
});

test('a Tech writer who needs code asks the user at once, and again when it finds the same', () => {
  const walk = followDocs({ rounds: { 'tech-writer card r1': NEEDS_CODE } });
  assert.deepEqual(walk.order, ['tech-writer card r1', 'ask-user']);
  assert.deepEqual(walk.asked, {
    kind: 'ask-user',
    what: 'The Tech writer needs a change in code, and this card is docs-only',
    tried: [{ text: 'The Tech writer (the whole card, round 1):\nblocking: W1 lib/a.ts:3 W1 is wrong', log: null }],
    needsCode: true,
  });
  for (const word of [ANSWERED, RETRIED]) {
    const goesOn = goOn(walk, word);
    const { note } = stepNamed('tech-writer card r2', goesOn);
    assert.deepEqual([note?.reason, findingIdsOf(note)], ['docs-blocking', ['W1']]);
    assert.equal(goesOn.order.at(-1), 'land');
    const again = goOn(walk, word, { rounds: { 'tech-writer card r2': NEEDS_CODE } });
    assert.deepEqual(again.order, ['tech-writer card r2', 'ask-user']);
    assert.equal(again.asked?.needsCode, true);
  }
});

test('a Tech writer who asks the user first goes on in the same round with the answer', () => {
  const asked = [DOCS_ONLY, asks(roleAfter([DOCS_ONLY]), 'user')];
  assert.equal(stepAfter(asked).kind, 'ask-question');
  const goesOn = roleAfter([...asked, ANSWERED]);
  assert.equal(nameOf(goesOn), 'tech-writer card r1');
  assert.equal(answersTo(goesOn).at(-1)?.answer, ANSWER);
});

const AT_THE_FIX = eventsBeforeFix(followDocs({ rounds: { 'check card r1': found(blockingFinding('K1')) } }));

function soFarOf({ model, reason }: RoleStep): RoundSoFar {
  return { startCommit: 'before the fix', sessions: ['s1'], failedTries: [], model, reason };
}

test('a full memory and a limit of Claude go on in the same round, with the same note', () => {
  const fix = roleAfter(AT_THE_FIX);
  const soFar = soFarOf(fix);
  const worker = { role: fix.role, task: fix.task, round: fix.round };
  const full = { kind: 'memory-full', worker, soFar, tip: 'saved', tokens: 210_000, next: 'fresh' } as const;
  const limit: CardEvent[] = [{ kind: 'stopped', soFar }, { kind: 'claude-back' }];
  for (const trouble of [[full], limit]) {
    const goesOn = roleAfter([...AT_THE_FIX, ...trouble]);
    assert.deepEqual([nameOf(goesOn), goesOn.note], ['tech-writer card r2', fix.note]);
  }
});

test('when temper lost its place, the Architect looks and the Tech writer goes on', () => {
  const lost: CardEvent[] = [...AT_THE_FIX, { kind: 'place-unclear', what: 'its report is gone' }];
  const look = roleAfter(lost);
  assert.deepEqual([look.role, look.note?.reason], ['architect', 'question']);
  assert.equal(nameOf(roleAfter([...lost, answers(look)])), 'tech-writer card r2');
});

test('what others commit after the Check is merged with main and checked again', () => {
  const { events } = followDocs();
  const stopped: CardEvent[] = [
    ...events.slice(0, -1),
    { kind: 'stopped', soFar: null },
    RETRIED,
    { kind: 'others-committed', from: 'theirs 1', to: 'theirs 2' },
  ];
  const { order } = follow([], {}, stopped);
  assert.deepEqual(order, ['merge-base', 'check card r2', 'land']);
});

test('a docs-only Chore must change a doc until a round of the Tech writer has', () => {
  const round = (outcome: Outcome): CardEvent => ({ kind: 'round', ...accepted(roleAfter([DOCS_ONLY]), outcome) });
  assert.equal(mustChangeDocs([DOCS_ONLY]), true);
  assert.equal(mustChangeDocs([DOCS_ONLY, round({ fields: { docs: 'none — it is code' }, ...NEEDS_CODE })]), true);
  const wrote = [DOCS_ONLY, round(WROTE_README)];
  assert.equal(mustChangeDocs(wrote), false);
  assert.equal(mustChangeDocs([...wrote, round({ fields: { docs: 'none — the runner had no disk space' } })]), false);
  assert.equal(mustChangeDocs(follow(oneTask).events), false);
});

test('a round of the Tech writer is after a code finding only when its last accepted report has one', () => {
  const round = (outcome: Outcome): CardEvent => ({ kind: 'round', ...accepted(roleAfter([DOCS_ONLY]), outcome) });
  const comment = { id: 'comment-1', author: 'ana', text: 'Name the version', place: null };
  const onComment = [DOCS_ONLY, round(WROTE_README), commented(comment)];
  const stopped: CardEvent = { kind: 'stopped', soFar: null };
  for (const word of [ANSWERED, RETRIED]) {
    assert.equal(isAfterCodeFinding([...onComment, round(NEEDS_CODE), word]), true, word.kind);
    assert.equal(isAfterCodeFinding([...onComment, stopped, word]), false, word.kind);
  }
  assert.equal(isAfterCodeFinding([...onComment, round(NEEDS_CODE), ANSWERED, round(WROTE_README)]), false);
  assert.equal(isAfterCodeFinding([DOCS_ONLY]), false);
});
