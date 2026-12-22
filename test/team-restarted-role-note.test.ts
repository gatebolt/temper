import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCS_ONLY } from '../lib/team/core/decisions/pipeline.ts';
import type { CardFacts, Counters, Decision, Event, SessionEnd } from '../lib/team/core/decisions/types.ts';
import { noteText } from '../lib/team/core/note.ts';
import type { Handoff, Refusal } from '../lib/team/core/types.ts';
import { done, PLANNED, W1 } from './helpers/team-cards.ts';
import {
  answered,
  CLAIMED,
  decided,
  ENGINEER,
  ENGINEER_RUNNING,
  MOVED_TO_READY,
  PARKED,
  QUESTION,
  sessionOf,
  STUCK,
} from './helpers/team-decision.ts';
import { endOf } from './helpers/team-walk.ts';

const FACTS: Partial<CardFacts> = { handoffs: PLANNED };
const DIED: SessionEnd = { kind: 'died', error: 'killed' };
const USAGE_LIMIT: SessionEnd = { kind: 'usage-limit', resetsAt: null };
const STOPPED: SessionEnd = { kind: 'stopped' };
const TO_ENGINEER = ['from: watcher', 'to: engineer', 'about: engineer, task 1, round 1'];
const DOCS_CHORE: Partial<CardFacts> = {
  type: 'chore',
  labels: [DOCS_ONLY],
  plan: null,
  handoffs: [done('tech-writer', 'card', 1, undefined, [W1])],
};
const DOCS_FINDINGS = [
  'Docs blocking:',
  'from: tech-writer',
  'to: tech-writer',
  'about: the whole card, round 2',
  'findings:',
  '- blocking: W1 lib/cli.ts:40 no flag in help',
];
const DOCS_REASON =
  'The Tech writer found a problem in the code, but this Chore is docs-only, so no one changes its code.';

function assertReads(decision: Decision, lines: readonly string[]): void {
  const { note, restarts } = sessionOf(decision);
  assert.equal(noteText(note, restarts), lines.join('\n'));
}

function ended(
  counters: Counters,
  end: SessionEnd,
  result: Handoff | Refusal | null = null,
  facts: Partial<CardFacts> = FACTS,
): Decision {
  assert.ok(counters.running !== null);
  return decided({ ...endOf(counters.running, result), end, savedCommit: 'saved1' }, facts, counters);
}

function retryLines(attempt: number, why: string): string[] {
  return ['Retry:', ...TO_ENGINEER, `attempt: ${attempt} of 2`, `why: ${why}`, 'saved work: saved1'];
}

test('after a crash, the role reads that it crashed', () => {
  assertReads(ended(ENGINEER_RUNNING, DIED), retryLines(2, 'crashed: killed'));
});

test('after a refused handoff, the role reads the refusal', () => {
  const lines = retryLines(2, 'test-passed-after-code is missing');
  assertReads(ended(ENGINEER_RUNNING, { kind: 'finished' }, { refused: 'test-passed-after-code is missing' }), [
    'Handoff refused:',
    ...lines.slice(1),
  ]);
});

test('after a stop by the watcher, the role reads that, on the same attempt', () => {
  assertReads(ended(ENGINEER_RUNNING, STOPPED), retryLines(1, 'stopped by the watcher'));
});

test('after a usage limit, the role reads that, on the same attempt', () => {
  const paused = ended(ENGINEER_RUNNING, USAGE_LIMIT);
  assertReads(decided(CLAIMED, FACTS, paused.counters), retryLines(1, 'hit the usage limit'));
});

test('a second try cut off by a usage limit still reads why the first try failed', () => {
  const second = ended(ENGINEER_RUNNING, DIED);
  const paused = ended(second.counters, USAGE_LIMIT);
  const lines = retryLines(2, 'hit the usage limit; the try before that failed: crashed: killed');
  assertReads(decided(CLAIMED, FACTS, paused.counters), lines);
});

test('a second try that is stopped still reads why the first try failed', () => {
  const second = ended(ENGINEER_RUNNING, DIED);
  const lines = retryLines(2, 'stopped by the watcher; the try before that failed: crashed: killed');
  assertReads(ended(second.counters, STOPPED), lines);
});

const reports: [Handoff, string][] = [
  [STUCK, 'after it reported being stuck'],
  [QUESTION, 'after it asked a question'],
];
for (const [result, reported] of reports) {
  const why = `stopped, because the user moved the card to Backlog, ${reported}`;

  test(`a parked session that ended ${result.kind} reads that it was stopped and what it had reported`, () => {
    const parked = decided(PARKED, FACTS, ENGINEER_RUNNING);
    const end = ended(parked.counters, STOPPED, result);
    assertReads(decided(MOVED_TO_READY, FACTS, end.counters), retryLines(1, why));
  });

  for (const event of [MOVED_TO_READY, CLAIMED]) {
    test(`a card ${event.kind} before its stopped session ends ${result.kind} starts that session again`, () => {
      const parked = decided(PARKED, FACTS, ENGINEER_RUNNING);
      const ready = decided(event, FACTS, parked.counters);
      assertReads(ended(ready.counters, STOPPED, result), retryLines(1, why));
    });
  }

  test(`an answer before a stopped session ends ${result.kind} reaches it, below why it was stopped`, () => {
    const blocked = decided({ kind: 'conflict', files: ['a.ts'] }, FACTS, ENGINEER_RUNNING);
    const waiting = decided(answered('take mine'), FACTS, blocked.counters);
    assertReads(ended(waiting.counters, STOPPED, result), [
      ...retryLines(1, `stopped, because the card was Blocked, ${reported}`),
      '',
      'Answer:',
      'from: user',
      'to: engineer',
      'about: task 1, round 1',
      'question:',
      '- decide has no rule for conflict: nothing handles this event',
      '- A: look at what happened, then move the card to Ready (recommended)',
      '- B: move the card to Backlog to leave it for later',
      'answer: take mine',
    ]);
  });
}

test('after two crashes, the role reads why, and what "Answer: A" stands for', () => {
  const blocked = ended(ended(ENGINEER_RUNNING, DIED).counters, DIED);
  assertReads(decided(answered('A'), FACTS, blocked.counters), [
    ...retryLines(1, 'crashed: killed'),
    '',
    'Answer:',
    'from: user',
    'to: engineer',
    'about: task 1, round 1',
    'question:',
    '- The last 2 tries of the Engineer failed.',
    '- Try 1: crashed: killed',
    '- Try 2: the same',
    '- A: fix what made it fail, then move the card to Ready (recommended)',
    '- B: comment "Answer: ..." to tell the Engineer what to do instead',
    '- C: move the card to Backlog to leave it for later',
    'answer: A',
  ]);
});

test('the Tech writer of a docs-only Chore reads what "Answer: A" stands for, above its own findings', () => {
  const blocked = decided(CLAIMED, DOCS_CHORE);
  assertReads(decided(answered('A'), DOCS_CHORE, blocked.counters), [
    'Answer:',
    'from: user',
    'to: tech-writer',
    'about: the whole card, round 2',
    'question:',
    `- ${DOCS_REASON}`,
    '- A: take the docs-only label off, so the whole team builds it, and move the card to Ready (recommended)',
    '- B: comment "Answer: ..." to say what the Tech writer should do instead',
    '- C: move the card to Backlog to leave it for later',
    'answer: A',
    '',
    ...DOCS_FINDINGS,
  ]);
});

test('the Tech writer of a docs-only Chore moved to Ready reads why, above its own findings', () => {
  const blocked = decided(CLAIMED, DOCS_CHORE);
  assertReads(decided(MOVED_TO_READY, DOCS_CHORE, blocked.counters), [
    'Retry:',
    'from: watcher',
    'to: tech-writer',
    'about: tech-writer, the whole card, round 2',
    'attempt: 1 of 2',
    `why: ${DOCS_REASON}`,
    '',
    ...DOCS_FINDINGS,
  ]);
});

const waysOn: Event[] = [MOVED_TO_READY, answered('go on')];
for (const event of waysOn) {
  test(`a parked Tech writer that finished with a code problem asks the user once the card is ${event.kind}`, () => {
    const { handoffs = [], ...facts } = DOCS_CHORE;
    const [found] = handoffs;
    const writer = { ...ENGINEER, role: 'tech-writer', task: 'card', sessionId: found.sessionId } as const;
    const parked = decided(PARKED, facts, { ...ENGINEER_RUNNING, running: writer });
    const end = ended(parked.counters, STOPPED, found, facts);
    const asked = decided(event, DOCS_CHORE, end.counters);
    assert.match(JSON.stringify(asked.actions.at(-1)), /^\{"kind":"block".*docs-only/);
    assert.deepEqual(asked.counters.unreadAnswers, []);
    assert.equal(sessionOf(decided(MOVED_TO_READY, DOCS_CHORE, asked.counters)).round, 2);
  });
}
