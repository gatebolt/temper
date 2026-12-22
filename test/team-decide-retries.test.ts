import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Counters, EventOf, Session, SessionEnd, SessionPlan } from '../lib/team/core/decisions/types.ts';
import type { Restart } from '../lib/team/core/types.ts';
import { COUNTERS, done, PLANNED, R1 } from './helpers/team-cards.ts';
import {
  answered,
  assertBlocks,
  CLAIMED,
  decided,
  ENGINEER,
  ENGINEER_DONE,
  ENGINEER_RUNNING,
  kinds,
  MOVED_TO_READY,
  QUESTION,
  sessionOf,
  STUCK,
  textOf,
} from './helpers/team-decision.ts';
import { endOf, startedIn } from './helpers/team-walk.ts';

type SessionEnded = EventOf<'session-ended'>;

const DIED: SessionEnd = { kind: 'died', error: 'killed' };
const USAGE_LIMIT: SessionEnd = { kind: 'usage-limit', resetsAt: 1766400000 };
const OUTAGE: SessionEnd = { kind: 'outage' };
const NO_ACCESS: SessionEnd = { kind: 'no-access', error: 'the login expired' };
const ANSWERED = answered('use pg-boss');
const REFUSED = { refused: 'test-passed-after-code is missing' };
const PLANNED_CARD = { handoffs: PLANNED };
const ANSWER: Restart = {
  reason: 'answer',
  from: 'architect',
  to: 'engineer',
  about: { role: null, task: 1, round: 1 },
  questions: ['Own file?'],
  answer: 'yes',
};
const RETRY: Restart = {
  reason: 'retry',
  from: 'watcher',
  to: 'engineer',
  about: { role: 'engineer', task: 1, round: 1 },
  attempt: 2,
  why: 'crashed: killed',
  savedCommit: 'saved1',
};

function ended(session: Session, end: SessionEnd, result: SessionEnded['result'] = null): SessionEnded {
  return { ...endOf(session, result), end, savedCommit: 'saved1' };
}

function runningWith(changes: Partial<SessionPlan>, counters: Partial<Counters> = {}): Counters {
  return { ...COUNTERS, ...counters, running: { ...ENGINEER, ...changes } };
}

function afterTwoDeaths(): Counters {
  const first = decided(ended(ENGINEER, DIED), PLANNED_CARD, ENGINEER_RUNNING);
  return decided(ended(sessionOf(first), { kind: 'died', error: 'out of memory' }), PLANNED_CARD, first.counters)
    .counters;
}

test('a session that died is started again with the same job, a new id and the reason', () => {
  const { counters, ...decision } = decided(ended(ENGINEER, DIED), PLANNED_CARD, ENGINEER_RUNNING);
  assert.deepEqual(startedIn({ ...decision, counters }), { ...ENGINEER, sessionId: 's-next', restarts: [RETRY] });
  assert.deepEqual(counters.failures, ['crashed: killed']);
  assert.deepEqual(counters.waiting, []);
});

test('a refused handoff goes back to its role with the refusal', () => {
  const decision = decided(ended(ENGINEER, { kind: 'finished' }, REFUSED), PLANNED_CARD, ENGINEER_RUNNING);
  const refusal: Restart = { ...RETRY, reason: 'handoff-refused', why: REFUSED.refused };
  assert.deepEqual(sessionOf(decision).restarts, [refusal]);
});

test('a missing handoff is a failed try', () => {
  const decision = decided(ended(ENGINEER, { kind: 'finished' }), PLANNED_CARD, ENGINEER_RUNNING);
  assert.deepEqual(sessionOf(decision).restarts, [{ ...RETRY, why: 'wrote no handoff' }]);
});

test('a second try keeps the note, and an earlier answer but no older retry', () => {
  const note = { from: 'watcher', to: 'engineer', about: ANSWER.about, reason: 'land-failed', detail: 'red' } as const;
  const stopped: Restart = { ...RETRY, attempt: 1, why: 'stopped by the watcher' };
  const decision = decided(ended(ENGINEER, DIED), PLANNED_CARD, runningWith({ note, restarts: [ANSWER, stopped] }));
  assert.deepEqual(sessionOf(decision).note, note);
  assert.deepEqual(sessionOf(decision).restarts, [ANSWER, RETRY]);
});

test('a second failed try blocks the card with both causes and what the user can do', () => {
  const counters = runningWith({}, { failures: ['crashed: killed'] });
  const decision = decided(ended(ENGINEER, { kind: 'finished' }, REFUSED), PLANNED_CARD, counters);
  assert.equal(
    textOf(decision, 'block'),
    [
      'from: watcher',
      'to: user',
      'about: engineer, task 1, round 1',
      'The last 2 tries of the Engineer failed.',
      'Try 1: crashed: killed',
      'Try 2: wrote a handoff that was refused: test-passed-after-code is missing',
      'What you can do:',
      '  A: fix what made it fail, then move the card to Ready (recommended)',
      '  B: comment "Answer: ..." to tell the Engineer what to do instead',
      '  C: move the card to Backlog to leave it for later',
    ].join('\n'),
  );
  assert.equal(decision.counters.waiting.length, 1);
});

test('a second try that failed the same way says so', () => {
  const counters = runningWith({}, { failures: ['crashed: killed'] });
  assertBlocks(decided(ended(ENGINEER, DIED), PLANNED_CARD, counters), /^Try 1: crashed: killed\nTry 2: the same$/m);
});

for (const event of [MOVED_TO_READY, CLAIMED]) {
  test(`a card ${event.kind} after two failed tries gives one more try, and the next failure blocks again`, () => {
    const again = decided(event, PLANNED_CARD, afterTwoDeaths());
    assert.deepEqual(sessionOf(again).restarts, [{ ...RETRY, why: 'crashed: out of memory' }]);
    const third = decided(ended(sessionOf(again), DIED), PLANNED_CARD, again.counters);
    assertBlocks(third, /^Try 1: crashed: out of memory\nTry 2: crashed: killed$/m);
  });
}

test('an answer gives two fresh tries, and both have the answer with what was asked and why the last try failed', () => {
  const afterAnswer = decided(ANSWERED, PLANNED_CARD, afterTwoDeaths());
  const answer: Restart = {
    ...ANSWER,
    from: 'user',
    questions: [
      'The last 2 tries of the Engineer failed.',
      'Try 1: crashed: killed',
      'Try 2: crashed: out of memory',
      'A: fix what made it fail, then move the card to Ready (recommended)',
      'B: comment "Answer: ..." to tell the Engineer what to do instead',
      'C: move the card to Backlog to leave it for later',
    ],
    answer: 'use pg-boss',
  };
  assert.deepEqual(sessionOf(afterAnswer).restarts, [{ ...RETRY, attempt: 1, why: 'crashed: out of memory' }, answer]);
  const second = decided(ended(sessionOf(afterAnswer), DIED), PLANNED_CARD, afterAnswer.counters);
  assert.deepEqual(sessionOf(second).restarts, [answer, RETRY]);
  assertBlocks(decided(ended(sessionOf(second), DIED), PLANNED_CARD, second.counters), /tries of the Engineer failed/);
});

test('two unusable plans block, and an answer or a move starts the Tech lead again', () => {
  const lead: Session = { ...ENGINEER, role: 'tech-lead', task: 'card', model: 'Opus' };
  const facts = { handoffs: [done('architect', 'card', 1)], plan: null };
  const first = decided(ended(lead, { kind: 'finished' }, REFUSED), facts, { ...COUNTERS, running: lead });
  assert.equal(sessionOf(first).role, 'tech-lead');
  const second = decided(ended(sessionOf(first), { kind: 'finished' }, REFUSED), facts, first.counters);
  assertBlocks(second, /tries of the Tech lead failed/);
  for (const event of [ANSWERED, MOVED_TO_READY])
    assert.equal(sessionOf(decided(event, facts, second.counters)).role, 'tech-lead');
});

for (const result of [ENGINEER_DONE, STUCK, QUESTION]) {
  test(`a ${result.kind} handoff that reads well ends the row of failed tries`, () => {
    const counters = runningWith({}, { failures: ['crashed: killed'] });
    assert.deepEqual(decided(endOf(ENGINEER, result), PLANNED_CARD, counters).counters.failures, []);
  });
}

test('a session the watcher stopped is started again on the same try', () => {
  const first = decided(ended(ENGINEER, { kind: 'stopped' }), PLANNED_CARD, ENGINEER_RUNNING);
  assert.deepEqual(sessionOf(first).restarts, [{ ...RETRY, attempt: 1, why: 'stopped by the watcher' }]);
  assert.deepEqual(first.counters.failures, []);
  const counters = runningWith({}, { failures: ['crashed: killed'] });
  const second = decided(ended(ENGINEER, { kind: 'stopped' }), PLANNED_CARD, counters);
  assert.deepEqual(sessionOf(second).restarts, [
    { ...RETRY, attempt: 2, why: 'stopped by the watcher; the try before that failed: crashed: killed' },
  ]);
  assert.deepEqual(second.counters.failures, ['crashed: killed']);
});

test('a retry stopped by the cost limit starts with its reason once the limit is raised', () => {
  const blocked = decided(ended(ENGINEER, DIED), { ...PLANNED_CARD, costUsd: 5, costLimitUsd: 5 }, ENGINEER_RUNNING);
  assertBlocks(blocked, /limit is/);
  assert.deepEqual(sessionOf(decided(MOVED_TO_READY, PLANNED_CARD, blocked.counters)).restarts, [RETRY]);
});

test('a Reviewer started again reviews up to the commit the branch is at by then', () => {
  const reviewer: Session = { ...ENGINEER, role: 'reviewer', reviewRange: 'start1..old-head' };
  const facts = { handoffs: [...PLANNED, done('engineer', 1, 1)], headCommit: 'new-head' };
  const decision = decided(ended(reviewer, DIED), facts, { ...COUNTERS, running: reviewer });
  assert.equal(sessionOf(decision).reviewRange, 'start1..new-head');
});

const pauses: [SessionEnd, number | null, string][] = [
  [USAGE_LIMIT, 1766400000, 'hit the usage limit'],
  [OUTAGE, null, 'was cut off by an outage of the Claude API'],
];
for (const [end, until, how] of pauses) {
  test(`a session that ended with ${end.kind} pauses the watcher and goes on when the card is claimed`, () => {
    const paused = decided(ended(ENGINEER, end), { ...PLANNED_CARD, labels: ['role:engineer'] }, ENGINEER_RUNNING);
    assert.deepEqual(kinds(paused), ['comment', 'unlabel', 'pause']);
    assert.deepEqual(paused.actions.at(-1), { kind: 'pause', until, reason: `Engineer (task 1, round 1) ${how}.` });
    assert.match(textOf(paused, 'comment'), new RegExp(how));
    assert.deepEqual(paused.counters.failures, []);
    const claimed = decided(CLAIMED, PLANNED_CARD, paused.counters);
    assert.deepEqual(sessionOf(claimed).restarts, [{ ...RETRY, attempt: 1, why: how }]);
  });
}

test('a pause is in the counters, and said once until a session ends in another way', () => {
  const first = decided(ended(ENGINEER, USAGE_LIMIT), PLANNED_CARD, ENGINEER_RUNNING);
  assert.equal(first.counters.limitSaid, true);
  const claimed = decided(CLAIMED, PLANNED_CARD, first.counters);
  const second = decided(ended(sessionOf(claimed), OUTAGE), PLANNED_CARD, claimed.counters);
  assert.deepEqual(kinds(second), ['pause']);
  const last = decided(CLAIMED, PLANNED_CARD, second.counters);
  const died = decided(ended(sessionOf(last), DIED), PLANNED_CARD, last.counters);
  assert.equal(died.counters.limitSaid, false);
  assert.equal(kinds(decided(ended(sessionOf(died), OUTAGE), PLANNED_CARD, died.counters))[0], 'comment');
});

test('a good handoff counts before the pause that follows it', () => {
  const paused = decided(ended(ENGINEER, USAGE_LIMIT, ENGINEER_DONE), PLANNED_CARD, ENGINEER_RUNNING);
  assert.match(textOf(paused, 'comment'), /^Engineer \(task 1, round 1\) finished, then hit the usage limit: /);
  assert.equal(kinds(paused).at(-1), 'pause');
  assert.deepEqual(paused.counters.waiting, []);
  const claimed = decided(CLAIMED, { handoffs: [...PLANNED, ENGINEER_DONE] }, paused.counters);
  assert.equal(sessionOf(claimed).role, 'reviewer');
});

test('a good handoff during a pause already said is still shown', () => {
  const counters = runningWith({}, { limitSaid: true });
  const paused = decided(ended(ENGINEER, USAGE_LIMIT, ENGINEER_DONE), PLANNED_CARD, counters);
  assert.match(textOf(paused, 'comment'), /finished: /);
});

for (const result of [STUCK, QUESTION]) {
  test(`a ${result.kind} handoff before a usage limit still pauses the watcher`, () => {
    const paused = decided(ended(ENGINEER, USAGE_LIMIT, result), PLANNED_CARD, ENGINEER_RUNNING);
    assert.ok(kinds(paused).includes('pause'));
  });
}

test('a login problem pauses the watcher and blocks the card, and uses no try', () => {
  const decision = decided(ended(ENGINEER, NO_ACCESS), PLANNED_CARD, ENGINEER_RUNNING);
  assert.deepEqual(kinds(decision), ['comment', 'pause', 'block']);
  assertBlocks(decision, /^Engineer \(task 1, round 1\) lost access to Claude: the login expired\.$/m);
  assertBlocks(decision, /A: log in again or fix the account, then move the card to Ready \(recommended\)/);
  assert.deepEqual(decision.counters.failures, []);
  const again = decided(MOVED_TO_READY, PLANNED_CARD, decision.counters);
  assert.deepEqual(sessionOf(again).restarts, [
    { ...RETRY, attempt: 1, why: 'lost access to Claude: the login expired' },
  ]);
});

test('a retried fix round keeps its round and its finding', () => {
  const note = {
    from: 'reviewer',
    to: 'engineer',
    about: { role: 'engineer', task: 1, round: 2 },
    reason: 'review-blocking',
    task: 1,
    round: 1,
    findings: [R1],
  } as const;
  const handoffs = [...PLANNED, done('engineer', 1, 1), done('reviewer', 1, 1, undefined, [R1])];
  const started = decided(CLAIMED, { handoffs }, COUNTERS);
  const again = decided(ended(sessionOf(started), DIED), { handoffs }, started.counters);
  assert.partialDeepStrictEqual(sessionOf(again), { round: 2, note, model: 'Sonnet' });
});
