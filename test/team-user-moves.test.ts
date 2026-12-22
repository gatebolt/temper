import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCS_ONLY } from '../lib/team/core/decisions/pipeline.ts';
import {
  NEW_CARD,
  type CardFacts,
  type Counters,
  type Decision,
  type Event,
  type Session,
} from '../lib/team/core/decisions/types.ts';
import { noteText } from '../lib/team/core/note.ts';
import type { Restart } from '../lib/team/core/types.ts';
import { BUILT, COUNTERS, DOCUMENTED, done, PLANNED, TESTED, W1 } from './helpers/team-cards.ts';
import {
  answered,
  assertBlocks,
  assertWaits,
  CLAIMED,
  CLOSED,
  decided,
  ENGINEER,
  ENGINEER_DONE,
  ENGINEER_RUNNING,
  kinds,
  MOVED_TO_READY,
  PARKED,
  QUESTION,
  sessionOf,
  STUCK,
  textOf,
  UNKNOWN_EVENT,
} from './helpers/team-decision.ts';
import { answers, asks, change, finish, openScene, play, readBy } from './helpers/team-scene.ts';
import { endOf, startedIn, WAITING } from './helpers/team-walk.ts';

const ANSWERED = answered('take the label off');
const PLANNED_CARD = { handoffs: PLANNED };
const STOP = { kind: 'stop', sessionId: ENGINEER.sessionId };
const ENDED = { ...endOf(ENGINEER, null), end: { kind: 'stopped' } } as const;

test('an answer clears every count that sent the card to the user', () => {
  const counted: Counters = {
    ...WAITING,
    failures: ['x', 'y'],
    questions: { card: 3, tasks: { 1: 3 } },
    decidedLoops: ['qa'],
    faults: 2,
    landingFailures: 2,
    investigated: { cause: 'no database' },
  };
  const { counters } = decided(ANSWERED, PLANNED_CARD, counted);
  const { failures, questions, decidedLoops, faults, landingFailures, investigated } = NEW_CARD;
  assert.partialDeepStrictEqual(counters, { faults, landingFailures, investigated, freshFrom: PLANNED.length });
  assert.deepEqual([counters.failures, counters.questions, counters.decidedLoops], [failures, questions, decidedLoops]);
});

test('an answer on a card that depends on a Blocked card is kept until the card can go on', () => {
  const waited = decided(ANSWERED, { ...PLANNED_CARD, dependsOnBlocked: true }, WAITING);
  assert.deepEqual(kinds(waited), ['wait']);
  assert.partialDeepStrictEqual(sessionOf(decided(CLAIMED, PLANNED_CARD, waited.counters)).restarts, [
    { reason: 'answer' },
  ]);
});

test('an answer at the cost limit is kept until the limit is raised', () => {
  const blocked = decided(ANSWERED, { ...PLANNED_CARD, costUsd: 5, costLimitUsd: 5 }, COUNTERS);
  assertBlocks(blocked, /limit is/);
  assert.equal(textOf(blocked, 'comment'), '');
  assert.partialDeepStrictEqual(sessionOf(decided(MOVED_TO_READY, PLANNED_CARD, blocked.counters)).restarts, [
    { reason: 'answer', answer: 'take the label off' },
  ]);
});

test('an answer with no session to read it is said to have no reader', () => {
  const landed = decided(ANSWERED, { handoffs: [...TESTED, done('check', 'card', 1)] }, COUNTERS);
  assert.equal(textOf(landed, 'comment'), "No role was waiting for the user's answer: take the label off");
  assert.equal(kinds(landed).at(-1), 'ready-to-land');
  assert.deepEqual(landed.counters.unreadAnswers, []);
});

test('an answer waits for QA while the base is merged', () => {
  const merging = decided(ANSWERED, { handoffs: DOCUMENTED }, COUNTERS);
  assert.deepEqual(kinds(merging), ['merge-base']);
  const qa = sessionOf(decided({ kind: 'base-merged' }, { handoffs: DOCUMENTED }, merging.counters));
  assert.equal(qa.role, 'qa');
  assert.partialDeepStrictEqual(qa.restarts, [{ reason: 'answer' }]);
});

test('an answer does not get a card past a missing QA file', () => {
  const decision = decided(ANSWERED, { qaFile: 'missing', plan: null });
  assertBlocks(decision, /no QA file/);
  assert.match(textOf(decision, 'comment'), /No role was waiting/);
});

const DOCS_CHORE: Partial<CardFacts> = {
  type: 'chore',
  labels: [DOCS_ONLY],
  plan: null,
  handoffs: [done('tech-writer', 'card', 1, undefined, [W1])],
};

function docsOnlyBlock(): Decision {
  const blocked = decided(CLAIMED, DOCS_CHORE);
  assertBlocks(blocked, /docs-only/);
  return blocked;
}

test('the Tech writer of a docs-only Chore gets the answer about its code problem', () => {
  const session = sessionOf(decided(ANSWERED, DOCS_CHORE, docsOnlyBlock().counters));
  assert.equal(session.role, 'tech-writer');
  assert.partialDeepStrictEqual(session.restarts, [{ reason: 'answer', from: 'user', to: 'tech-writer' }]);
  assert.match(JSON.stringify(session.restarts), /found a problem in the code/);
});

test('a docs-only Chore moved to Ready has its Tech writer tried once more', () => {
  const again = decided(MOVED_TO_READY, DOCS_CHORE, docsOnlyBlock().counters);
  assert.partialDeepStrictEqual(sessionOf(again), { role: 'tech-writer', round: 2, restarts: [{ reason: 'retry' }] });
});

test('a card whose docs-only label was taken off starts the Architect with the answer', () => {
  const session = sessionOf(decided(ANSWERED, { ...DOCS_CHORE, labels: [] }, docsOnlyBlock().counters));
  assert.equal(session.role, 'architect');
  assert.partialDeepStrictEqual(session.restarts, [
    { reason: 'answer', to: 'architect', answer: 'take the label off' },
  ]);
  assert.match(JSON.stringify(session.restarts), /found a problem in the code/);
});

for (const role of ['tech-writer', 'check'] as const) {
  test(`a waiting ${role} is dropped once the docs-only label is off, and its answers go to the Architect`, () => {
    const about = { role: null, task: 'card', round: 1 } as const;
    const answer: Restart = { reason: 'answer', from: 'user', to: role, about, questions: ['A or B?'], answer: 'A' };
    const session: Session = { ...ENGINEER, role, task: 'card', restarts: [answer] };
    const waiting: Counters = {
      ...NEW_CARD,
      failures: ['crashed'],
      waiting: [{ session, because: 'crashed', restartAs: 'retry', openQuestions: [], savedCommit: null }],
    };
    const facts: Partial<CardFacts> = { type: 'chore', plan: null };
    const started = decided(MOVED_TO_READY, facts, waiting);
    assert.partialDeepStrictEqual(sessionOf(started), {
      role: 'architect',
      restarts: [{ ...answer, to: 'architect' }],
    });
    assert.deepEqual([started.counters.waiting, started.counters.failures], [[], []]);
    assert.equal(sessionOf(decided(MOVED_TO_READY, { ...facts, labels: [DOCS_ONLY] }, waiting)).role, role);
  });
}

test('a parked card stops its session once, and nothing starts when that session ends', () => {
  const parked = decided(PARKED, { ...PLANNED_CARD, labels: ['role:engineer'] }, ENGINEER_RUNNING);
  assert.deepEqual(parked.actions[0], STOP);
  assert.deepEqual(kinds(parked), ['stop', 'unlabel', 'wait']);
  assert.deepEqual(kinds(decided(PARKED, PLANNED_CARD, parked.counters)), ['wait']);
  const ended = decided(ENDED, PLANNED_CARD, parked.counters);
  assert.deepEqual(kinds(ended), ['comment', 'wait']);
  assert.deepEqual([ended.counters.running, ended.counters.stopping, ended.counters.failures], [null, null, []]);
});

test('a parked card moved to Ready carries on, told why it was stopped and what was saved', () => {
  const parked = decided(PARKED, PLANNED_CARD, ENGINEER_RUNNING);
  const ended = decided({ ...ENDED, savedCommit: 'saved1' }, PLANNED_CARD, parked.counters);
  const [restart] = sessionOf(decided(MOVED_TO_READY, PLANNED_CARD, ended.counters)).restarts;
  assert.partialDeepStrictEqual(restart, {
    reason: 'retry',
    attempt: 1,
    why: 'stopped, because the user moved the card to Backlog',
    savedCommit: 'saved1',
  });
});

test('a parked card with no session waits', () => {
  assert.deepEqual(kinds(decided(PARKED)), ['wait']);
});

test('a session that finished while it was being stopped counts, and is not started again', () => {
  const parked = decided(PARKED, PLANNED_CARD, ENGINEER_RUNNING);
  const ended = decided(endOf(ENGINEER, ENGINEER_DONE), PLANNED_CARD, parked.counters);
  assert.equal(startedIn(ended), undefined);
  assert.deepEqual(ended.counters.waiting, []);
  const ready = decided(MOVED_TO_READY, { handoffs: [...PLANNED, ENGINEER_DONE] }, ended.counters);
  assert.equal(sessionOf(ready).role, 'reviewer');
});

test('a card that is Blocked while a session runs stops it, and an answer starts it again', () => {
  const blocked = decided(UNKNOWN_EVENT, PLANNED_CARD, ENGINEER_RUNNING);
  assert.deepEqual(kinds(blocked), ['stop', 'block']);
  const ended = decided(ENDED, PLANNED_CARD, blocked.counters);
  assert.equal(startedIn(ended), undefined);
  assert.partialDeepStrictEqual(sessionOf(decided(ANSWERED, PLANNED_CARD, ended.counters)), {
    role: 'engineer',
    restarts: [{ reason: 'answer' }],
  });
});

for (const event of [MOVED_TO_READY, CLAIMED]) {
  test(`a card ${event.kind} before its stopped session has ended goes on when that session ends`, () => {
    const parked = decided(PARKED, PLANNED_CARD, ENGINEER_RUNNING);
    const ready = decided(event, PLANNED_CARD, parked.counters);
    assert.deepEqual(kinds(ready), ['wait']);
    const [restart] = sessionOf(decided(ENDED, PLANNED_CARD, ready.counters)).restarts;
    assert.partialDeepStrictEqual(restart, { reason: 'retry', attempt: 1 });
  });
}

test('an answer before a stopped session has ended reaches that session when it starts again', () => {
  const blocked = decided(UNKNOWN_EVENT, PLANNED_CARD, ENGINEER_RUNNING);
  const afterAnswer = decided(ANSWERED, PLANNED_CARD, blocked.counters);
  assert.deepEqual(kinds(afterAnswer), ['wait']);
  const { role, restarts } = sessionOf(decided(ENDED, PLANNED_CARD, afterAnswer.counters));
  assert.equal(role, 'engineer');
  assert.partialDeepStrictEqual(restarts, [
    { reason: 'retry', why: 'stopped, because the card was Blocked' },
    { reason: 'answer', answer: 'take the label off' },
  ]);
});

test('a card parked again before its session has ended stays parked', () => {
  const parked = decided(PARKED, PLANNED_CARD, ENGINEER_RUNNING);
  const ready = decided(MOVED_TO_READY, PLANNED_CARD, parked.counters);
  const again = decided(PARKED, PLANNED_CARD, ready.counters);
  assert.equal(startedIn(decided(ENDED, PLANNED_CARD, again.counters)), undefined);
});

test('a parked card stays parked when its session ends with a login problem', () => {
  const parked = decided(PARKED, PLANNED_CARD, ENGINEER_RUNNING);
  const noAccess: Event = { ...ENDED, end: { kind: 'no-access', error: 'the login expired' } };
  assert.deepEqual(kinds(decided(noAccess, PLANNED_CARD, parked.counters)), ['comment', 'pause', 'wait']);
});

test('a closed card stops its session, and starts nothing again', () => {
  const closed = decided(CLOSED, { ...PLANNED_CARD, labels: ['role:engineer'] }, ENGINEER_RUNNING);
  assert.deepEqual(kinds(closed), ['stop', 'unlabel', 'wait']);
  const ended = decided(endOf(ENGINEER, ENGINEER_DONE), PLANNED_CARD, closed.counters);
  assert.deepEqual(kinds(ended), ['wait']);
  assert.equal(ended.counters.running, null);
  const events: Event[] = [CLAIMED, MOVED_TO_READY, ANSWERED, PARKED, CLOSED, UNKNOWN_EVENT, { kind: 'base-merged' }];
  for (const event of events)
    assertWaits(decided(event, { handoffs: BUILT }, ended.counters), ended.counters, /finished/);
});

test('a look that ends on a closed card is over', () => {
  const look: Session = { ...ENGINEER, role: 'investigator', sessionId: 's-look' };
  const ended = decided(endOf(look, null), {}, { ...COUNTERS, looking: look, closed: true });
  assert.deepEqual(kinds(ended), ['wait']);
  assert.equal(ended.counters.looking, null);
});

test('a stopped session that crashed instead uses no try', () => {
  const parked = decided(PARKED, PLANNED_CARD, ENGINEER_RUNNING);
  const crashed: Event = { ...ENDED, end: { kind: 'died', error: 'killed' } };
  const ended = decided(crashed, PLANNED_CARD, parked.counters);
  assert.equal(startedIn(ended), undefined);
  assert.deepEqual(ended.counters.failures, []);
});

test('an answer for a waiting session is kept while the QA file is missing', () => {
  const blocked = decided(ANSWERED, { ...PLANNED_CARD, qaFile: 'missing' }, WAITING);
  assertBlocks(blocked, /no QA file/);
  assert.equal(textOf(blocked, 'comment'), '');
  assert.partialDeepStrictEqual(sessionOf(decided(MOVED_TO_READY, PLANNED_CARD, blocked.counters)).restarts, [
    { reason: 'retry', why: 'the update' },
    { reason: 'answer', answer: 'take the label off' },
  ]);
});

test('a try that fails after the answer came in is told both why it failed and the answer', () => {
  const afterAnswer = decided(ANSWERED, PLANNED_CARD, ENGINEER_RUNNING);
  const crashed: Event = { ...ENDED, end: { kind: 'died', error: 'killed' } };
  assert.partialDeepStrictEqual(sessionOf(decided(crashed, PLANNED_CARD, afterAnswer.counters)).restarts, [
    { reason: 'retry', why: 'crashed: killed' },
    { reason: 'answer', answer: 'take the label off' },
  ]);
});

const BASE_MERGED: Event = { kind: 'base-merged' };

for (const [what, hold] of [
  ['parked', PARKED],
  ['Blocked', UNKNOWN_EVENT],
] as const) {
  test(`a card ${what} while the base is merged does not start QA until the user acts`, () => {
    const facts = { handoffs: DOCUMENTED };
    const held = decided(hold, facts, COUNTERS);
    assert.equal(held.counters.onHold, true);
    const merged = decided(BASE_MERGED, facts, held.counters);
    assert.deepEqual(kinds(merged), ['wait']);
    for (const event of [CLAIMED, MOVED_TO_READY, ANSWERED]) {
      const goesOn = decided(event, facts, merged.counters);
      assert.deepEqual(kinds(goesOn), ['merge-base']);
      assert.equal(sessionOf(decided(BASE_MERGED, facts, goesOn.counters)).role, 'qa');
    }
  });
}

for (const result of [STUCK, QUESTION]) {
  test(`a ${result.kind} handoff from a session stopped on a parked card waits, and is not a block`, () => {
    const parked = decided(PARKED, PLANNED_CARD, ENGINEER_RUNNING);
    const ended = decided(endOf(ENGINEER, result), PLANNED_CARD, parked.counters);
    assert.deepEqual(kinds(ended), ['comment', 'wait']);
    const again = sessionOf(decided(MOVED_TO_READY, PLANNED_CARD, ended.counters));
    assert.partialDeepStrictEqual(again, { role: 'engineer', task: 1, round: 1 });
    assert.partialDeepStrictEqual(again.restarts, [{ reason: 'retry', attempt: 1 }]);
  });
}

test('a card moved to Ready while it still depends on a Blocked card does not go on when its session ends', () => {
  const parked = decided(PARKED, PLANNED_CARD, ENGINEER_RUNNING);
  const facts = { ...PLANNED_CARD, dependsOnBlocked: true };
  const ready = decided(MOVED_TO_READY, facts, parked.counters);
  const ended = decided(ENDED, facts, ready.counters);
  assert.equal(startedIn(ended), undefined);
  assert.equal(sessionOf(decided(CLAIMED, PLANNED_CARD, ended.counters)).role, 'engineer');
});

test('a card whose dependency is Blocked during a session starts nothing after it, and goes on once claimed again', () => {
  const facts = { ...PLANNED_CARD, labels: ['role:engineer'], dependsOnBlocked: true };
  const ended = decided(endOf(ENGINEER, ENGINEER_DONE), facts, ENGINEER_RUNNING);
  assert.deepEqual(kinds(ended).slice(-2), ['unlabel', 'wait']);
  const handoffs = [...PLANNED, ENGINEER_DONE];
  assert.equal(sessionOf(decided(CLAIMED, { handoffs }, ended.counters)).role, 'reviewer');
});

test('the answer of an expert waits while a card that this one depends on is Blocked', () => {
  const asking = finish(openScene(PLANNED_CARD), asks('architect', 'Which file?'));
  const waited = finish(change(asking, { dependsOnBlocked: true }), answers('its own'));
  assert.equal(startedIn(waited.last), undefined);
  const again = play(change(waited, { dependsOnBlocked: false }), CLAIMED);
  assert.ok(readBy(again).includes('answer: its own'));
});

test('an answer the card has already taken is not taken again', () => {
  const merging = decided(ANSWERED, { handoffs: DOCUMENTED }, COUNTERS);
  assertWaits(decided(ANSWERED, { handoffs: DOCUMENTED }, merging.counters), merging.counters, /already/);
  const sameMoment = answered('take the label off', '2026-12-22T12:00:00+01:00');
  assertWaits(decided(sameMoment, { handoffs: DOCUMENTED }, merging.counters), merging.counters, /already/);
});

test('a later answer is taken as well', () => {
  const merging = decided(ANSWERED, { handoffs: DOCUMENTED }, COUNTERS);
  const later = decided(answered('no, keep it', '2026-12-22T11:00:01Z'), { handoffs: DOCUMENTED }, merging.counters);
  assert.deepEqual(
    later.counters.unreadAnswers.map(({ answer }) => answer),
    ['take the label off', 'no, keep it'],
  );
});

test('a later answer is not shown under a question that was already answered', () => {
  const asked = decided(endOf(ENGINEER, asks('user', 'Which file?')(ENGINEER)), PLANNED_CARD, ENGINEER_RUNNING);
  const first = decided(answered('src/a.ts'), PLANNED_CARD, asked.counters);
  const parked = decided(PARKED, PLANNED_CARD, first.counters);
  const later = decided(answered('src/b.ts', '2026-12-22T12:00:00Z'), PLANNED_CARD, parked.counters);
  const again = decided({ ...ENDED, sessionId: sessionOf(first).sessionId }, PLANNED_CARD, later.counters);
  const { note, restarts } = sessionOf(again);
  const read = noteText(note, restarts).split('\n');
  assert.deepEqual(
    read.filter((line) => /^(question|answer): /.test(line)),
    ['question: Which file?', 'answer: src/a.ts', 'answer: src/b.ts'],
  );
});

test('a Spike remembers the answer that finished it', () => {
  const facts: Partial<CardFacts> = { type: 'spike', plan: null, handoffs: [done('researcher', 'card', 1)] };
  const finished = decided(ANSWERED, facts, decided(CLAIMED, facts).counters);
  assert.equal(finished.counters.lastAnswerAt, ANSWERED.createdAt);
  assertWaits(decided(ANSWERED, facts, finished.counters), finished.counters, /finished/);
});
