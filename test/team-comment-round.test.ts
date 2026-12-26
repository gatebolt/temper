import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commentsToRead, openComments } from '../lib/team/core/decisions/comment-round.ts';
import type { CardEvent } from '../lib/team/core/decisions/history.ts';
import { nextStep, type RoleStep, type Step } from '../lib/team/core/decisions/next-step.ts';
import type { HandoffName, Party, PrComment } from '../lib/team/core/types.ts';
import {
  accepted,
  answersComments,
  commented,
  follow,
  GATE_FAILED,
  nameOf,
  twoTasks,
  type Script,
} from './helpers/follow-card.ts';

const BUTTON: PrComment = {
  id: 'line-1',
  author: 'junayed',
  text: 'The button should say "Download"',
  place: { file: 'lib/a.ts', line: 12 },
};
const JSON_FILE: PrComment = { id: 'comment-2', author: 'ana', text: 'Why not JSON?', place: null };
const README: PrComment = {
  id: 'line-3',
  author: 'ana',
  text: 'The example has the wrong flag',
  place: { file: 'README.md', line: null },
};

const READY = follow(twoTasks).events;
const LANDED_BEFORE_CI = READY.slice(0, -1);
const NONE_TO_CHANGE: Script = { rounds: { 'tech-lead card r2': answersComments('no change') } };

const after = (events: readonly CardEvent[]): Step => nextStep({ plan: twoTasks, events });
function roleAfter(events: readonly CardEvent[]): RoleStep {
  const step = after(events);
  assert.ok(step.kind === 'run', step.kind);
  return step;
}
const goOn = (before: readonly CardEvent[], script: Script = {}) => follow(twoTasks, script, before);
const done = (step: RoleStep, outcome = {}): CardEvent => ({ kind: 'round', ...accepted(step, outcome) });

const textsIn = ({ note }: RoleStep): string[] => {
  assert.ok(note?.reason === 'changes-requested', note?.reason);
  return note.comments.map(({ text }) => text);
};

type Asker = Pick<HandoffName, 'role' | 'task' | 'round'> & Pick<RoleStep, 'model' | 'reason'>;
const soFarOf = ({ model, reason }: Asker) => ({
  startCommit: 'where the round began',
  sessions: ['s1'] as const,
  refusedTries: [],
  model,
  reason,
});
function asks(asker: Asker, to: Party): CardEvent {
  const { role, task, round } = asker;
  const handoff = { kind: 'question', role, task, round, sessionId: 's1', summary: 'Asked.' } as const;
  return { kind: 'asked', handoff: { ...handoff, to, questions: ['May this file change?'] }, soFar: soFarOf(asker) };
}
const answers = (expert: RoleStep): CardEvent => ({
  kind: 'answered',
  ...accepted(expert, { fields: { answer: 'Yes.' } }),
});

for (const [what, finished] of [
  ['a card that is ready to merge', READY],
  ['a card whose checks on GitHub still run', LANDED_BEFORE_CI],
] satisfies [string, CardEvent[]][]) {
  test(`comments on ${what} bring the Tech lead, with all of them in the note`, () => {
    const step = roleAfter([...finished, commented(BUTTON, JSON_FILE)]);
    assert.equal(nameOf(step), 'tech-lead card r2');
    assert.deepEqual(step.note, {
      from: 'user',
      to: 'tech-lead',
      about: { role: null, task: 'card', round: 2 },
      reason: 'changes-requested',
      comments: [
        { n: 1, author: 'junayed', text: BUTTON.text, place: BUTTON.place, decided: null },
        { n: 2, author: 'ana', text: JSON_FILE.text, place: null, decided: null },
      ],
    });
  });
}

test('with nothing to change the card lands again, and only the notes are cleared before', () => {
  const { order } = goOn([...READY, commented(BUTTON)], NONE_TO_CHANGE);
  assert.deepEqual(order, ['tech-lead card r2', 'clear-scratch', 'land']);
});

const BY_USER: CardEvent = { kind: 'others-committed', from: 'a', to: 'b' };
for (const [what, events] of [
  ['before the comments were taken', [BY_USER, commented(BUTTON)]],
  ['after they were taken', [commented(BUTTON), BY_USER]],
] satisfies [string, CardEvent[]][]) {
  test(`with nothing to change, commits of others that came ${what} are still tested and checked`, () => {
    const { order } = goOn([...READY, ...events], NONE_TO_CHANGE);
    assert.deepEqual(order, [
      'tech-lead card r2',
      'merge-base',
      'qa card r2',
      'clear-scratch',
      'check card r2',
      'land',
    ]);
  });
}

const BEFORE_TECH_LEAD = [...READY, commented(BUTTON, JSON_FILE)];

test('the Tech lead asks the Architect, and goes on in the same round with the answer and the comments', () => {
  const before = roleAfter(BEFORE_TECH_LEAD);
  const asked = [...BEFORE_TECH_LEAD, asks(before, 'architect')];
  const architect = roleAfter(asked);
  assert.equal(architect.role, 'architect');
  const goesOn = roleAfter([...asked, answers(architect)]);
  assert.deepEqual(
    goesOn.answers.map(({ from, answer }) => [from, answer]),
    [['architect', 'Yes.']],
  );
  assert.deepEqual(goesOn, { ...before, answers: goesOn.answers, soFar: soFarOf(before) });
});

const WORDS_OF_THE_USER: [string, CardEvent][] = [
  ['an answer', { kind: 'user-answered', answer: 'Go on.' }],
  ['a retry', { kind: 'retried' }],
];

for (const [what, said] of WORDS_OF_THE_USER) {
  test(`a Tech lead that stopped goes on after ${what} with the same round and note`, () => {
    const before = roleAfter(BEFORE_TECH_LEAD);
    const goesOn = roleAfter([...BEFORE_TECH_LEAD, { kind: 'stopped', soFar: soFarOf(before) }, said]);
    assert.deepEqual(goesOn, { ...before, answers: goesOn.answers, soFar: soFarOf(before) });
  });
}

test('a landing failure from before the comments is fixed when there is nothing else to change', () => {
  const events = [...LANDED_BEFORE_CI, { kind: 'landing-failed', failure: GATE_FAILED } as const, commented(BUTTON)];
  const { order, roleSteps } = goOn(events, NONE_TO_CHANGE);
  assert.deepEqual(order.slice(0, 3), ['tech-lead card r2', 'engineer card r1', 'reviewer card r1']);
  assert.equal(roleSteps[1].note?.reason, 'land-failed');
});

for (const [what, between] of [
  ['with nothing between', []],
  ['with a landing that passed between', [{ kind: 'ready-to-merge' }]],
] satisfies [string, CardEvent[]][]) {
  test(`comments that were never read are in the next note too, before the newer ones, ${what}`, () => {
    const events = [...LANDED_BEFORE_CI, commented(BUTTON), ...between, commented(JSON_FILE, README)];
    const step = roleAfter(events);
    assert.deepEqual(textsIn(step), [BUTTON.text, JSON_FILE.text, README.text]);
    assert.deepEqual(commentsToRead(events), [BUTTON, JSON_FILE, README]);
    const read = [...events, done(step)];
    assert.equal(commentsToRead(read), null);
    assert.deepEqual(openComments(read), [BUTTON, JSON_FILE, README], 'the set stays the same once it is answered');
  });
}

test('questions about the card from before the comments do not count after them', () => {
  const beforeCheck = READY.slice(
    0,
    READY.findLastIndex(({ kind }) => kind === 'round'),
  );
  const askedThreeTimes = [1, 2, 3].reduce((events: CardEvent[]): CardEvent[] => {
    const asked = [...events, asks(roleAfter(events), 'architect')];
    return [...asked, answers(roleAfter(asked)), { kind: 'scratch-cleared' }];
  }, beforeCheck);
  const finished = goOn(askedThreeTimes).events;
  const step = roleAfter([...finished, commented(BUTTON)]);
  assert.equal(roleAfter([...finished, commented(BUTTON), asks(step, 'architect')]).role, 'architect');
});

test('a second set of comments is a round of its own, and the first set is not in its note', () => {
  const first = goOn([...READY, commented(BUTTON)], NONE_TO_CHANGE);
  const step = roleAfter([...first.events, commented(JSON_FILE)]);
  assert.equal(nameOf(step), 'tech-lead card r3');
  assert.deepEqual(textsIn(step), [JSON_FILE.text]);
});

test('comments are open until the pull request is ready to merge again', () => {
  const events = [...READY, commented(BUTTON)];
  const step = roleAfter(events);
  assert.equal(openComments(READY), null);
  assert.deepEqual(openComments(events), [BUTTON]);
  assert.deepEqual(openComments([...events, { kind: 'stopped', soFar: soFarOf(step) }]), [BUTTON]);
  assert.deepEqual(openComments([...events, done(step)]), [BUTTON]);
  assert.equal(openComments(goOn(events, NONE_TO_CHANGE).events), null);
});

const TWO_FAILED_LANDINGS = follow(twoTasks, { landings: [GATE_FAILED, GATE_FAILED] });

// It passes without `commented` in streakOf when a ready-to-merge comes before the comments: that ends the streak too.
test('after two failed landings and a decision, the first failed landing after the comments is a plain fix', () => {
  const failedTwice = TWO_FAILED_LANDINGS.events.slice(0, -1);
  assert.ok(failedTwice.some((event) => event.kind === 'round' && event.handoff.fields.answer !== undefined));
  const script = { rounds: { 'tech-lead card r3': answersComments('no change') }, landings: [GATE_FAILED] };
  const { order, roleSteps } = goOn([...failedTwice, commented(BUTTON)], script);
  assert.deepEqual(order.slice(0, 4), ['tech-lead card r3', 'clear-scratch', 'land', 'engineer card r3']);
  assert.deepEqual([roleSteps[1].note?.reason, roleSteps[1].decision], ['land-failed', null]);
});
