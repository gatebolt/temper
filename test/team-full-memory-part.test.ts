import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ticketComments } from '../lib/team/core/ticket/comments.ts';
import {
  fullMemoryText,
  resultAtEnd,
  wasFullInWords,
  withFullMemory,
  withResults,
  type Finished,
  type FullMemory,
} from '../lib/team/core/ticket/full-memory.ts';
import { newStory } from '../lib/team/core/ticket/story.ts';
import type { SessionResult } from '../lib/team/core/types.ts';
import { redactedStory } from '../lib/team/ticket-writer.ts';

const STARTED_AT = Date.UTC(2026, 11, 28, 13, 5);
const ROOM = 9_900;
const REVIEWER: FullMemory = {
  at: Date.UTC(2026, 11, 28, 14, 32),
  role: 'reviewer',
  task: 2,
  tokens: 210_000,
  limit: 200_000,
  saved: '4f1c2ab9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5',
  did: 'fresh',
  result: null,
};
const ENGINEER: FullMemory = {
  ...REVIEWER,
  at: Date.UTC(2026, 11, 28, 15, 10),
  role: 'engineer',
  task: 3,
  tokens: 204_000,
  saved: '9b27d10c0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b',
  did: 'split',
};

const finished = (role: Finished['role'], task: Finished['task'], split: Finished['split'] = null): Finished => ({
  role,
  task,
  split,
});
const splitsTask = (task: number, into: number) => finished('tech-lead', 'card', { task, into });
const resultsOf = (blocks: readonly FullMemory[]) => blocks.map(({ result }) => result);

function commentsWith(fullMemory: FullMemory[], room = ROOM): string[] {
  return ticketComments({ ...newStory(STARTED_AT), fullMemory }, room)
    .map(({ text }) => text)
    .filter((text) => text.includes('**FULL MEMORY**'));
}

function lineOf(changes: Partial<FullMemory>, key: string): string {
  const lines = fullMemoryText({ ...REVIEWER, ...changes }, 1, '2026-12-28 14:32 UTC').split('\n');
  return lines.find((line) => line.startsWith(`${key}: `)) ?? '';
}

test('each full memory is one block of the same lines, in a comment of its own', () => {
  const reviewed = withResults(withFullMemory([], REVIEWER), finished('reviewer', 2));
  const both = withResults(withFullMemory(reviewed, ENGINEER), splitsTask(3, 2));
  assert.deepEqual(commentsWith(both), [
    `🧠 **FULL MEMORY** — build started 2026-12-28 13:05 UTC
What happened each time a role's memory filled up, and what temper did next.

\`\`\`text
full: 1
time: 2026-12-28 14:32 UTC
role: reviewer, task 2
size: 210000 tokens, limit 200000
saved: commit 4f1c2ab
temper did: started a fresh Reviewer that goes on from the saved work
result: the fresh Reviewer finished
\`\`\`

\`\`\`text
full: 2
time: 2026-12-28 15:10 UTC
role: engineer, task 3
size: 204000 tokens, limit 200000
saved: commit 9b27d10
temper did: asked the Tech lead to split task 3
result: task 3 became tasks 3 and 4
\`\`\``,
  ]);
});

test('what is not known is said, and the whole card is named', () => {
  assert.equal(lineOf({ tokens: null }, 'size'), 'size: unknown, limit 200000');
  assert.equal(lineOf({ saved: null }, 'saved'), 'saved: nothing');
  assert.equal(lineOf({ saved: null }, 'temper did'), 'temper did: started a fresh Reviewer');
  assert.equal(lineOf({ role: 'qa', task: 'card' }, 'role'), 'role: qa, the whole card');
  assert.equal(lineOf({}, 'result'), 'result: not known yet');
});

for (const [did, expected] of [
  ['fresh', 'started a fresh Reviewer that goes on from the saved work'],
  ['carry-on', 'let the Reviewer go on past the limit'],
  ['ask-user', 'stopped the Reviewer, as only you can say how to go on'],
  ['role-had-ended', 'nothing, as the role had ended'],
  ['role-was-stopped', 'nothing, as the role was being stopped already'],
] as const) {
  test(`what temper did is said for ${did}`, () => {
    assert.equal(lineOf({ did }, 'temper did'), `temper did: ${expected}`);
  });
}

test('what temper did is said for split', () => {
  assert.equal(lineOf(ENGINEER, 'temper did'), 'temper did: asked the Tech lead to split task 3');
});

for (const [into, expected] of [
  [1, 'task 3 stays as it is, as you decided'],
  [2, 'task 3 became tasks 3 and 4'],
  [3, 'task 3 became tasks 3, 4 and 5'],
] as const) {
  test(`a split into ${into} is the result of the full Engineer`, () => {
    assert.deepEqual(resultsOf(withResults([ENGINEER], splitsTask(3, into))), [expected]);
  });
}

for (const [did, expected] of [
  ['fresh', 'the fresh Reviewer finished'],
  ['carry-on', 'the Reviewer finished'],
  ['ask-user', 'the Reviewer finished'],
] as const) {
  test(`the finished role is the result of ${did}`, () => {
    assert.deepEqual(resultsOf(withResults([{ ...REVIEWER, did }], finished('reviewer', 2))), [expected]);
  });
}

test('an Engineer that finishes after all, without the split, is the result', () => {
  assert.deepEqual(resultsOf(withResults([ENGINEER], finished('engineer', 3))), ['the Engineer finished']);
});

test('another role, another task or another split is no result, and a result stays', () => {
  const blocks = [ENGINEER, { ...REVIEWER, result: 'the fresh Reviewer finished' }];
  for (const other of [finished('engineer', 2), finished('reviewer', 2), finished('reviewer', 3), splitsTask(2, 2)]) {
    assert.deepEqual(withResults(blocks, other), blocks);
  }
});

test('a split is no result for a role that only carried on with that task', () => {
  const carriedOn: FullMemory = { ...ENGINEER, did: 'carry-on' };
  assert.deepEqual(withResults([carriedOn], splitsTask(3, 2)), [carriedOn]);
});

test('a role that fills up again gives its older block that result', () => {
  const carriedOn: FullMemory = { ...REVIEWER, did: 'carry-on' };
  const all = [REVIEWER, ENGINEER, carriedOn].reduce<FullMemory[]>(withFullMemory, []);
  assert.deepEqual(resultsOf(all), [
    'its memory was full again: see the next block of the same role and task',
    null,
    null,
  ]);
  const ofOtherTask = withFullMemory(all, { ...REVIEWER, task: 4 });
  assert.deepEqual(resultsOf(ofOtherTask), [...resultsOf(all), null]);
});

test('how the role ended is said when it had ended before temper could act', () => {
  const accepted = (kind: 'done' | 'question' | 'stuck') =>
    ({ kind: 'accepted', handoff: { kind }, failedGates: [] }) as unknown as SessionResult;
  assert.equal(resultAtEnd('reviewer', accepted('done')), 'the Reviewer finished');
  assert.equal(resultAtEnd('reviewer', accepted('question')), 'the Reviewer asked a question');
  assert.equal(resultAtEnd('reviewer', accepted('stuck')), 'the Reviewer got stuck');
  assert.equal(
    resultAtEnd('reviewer', { kind: 'died', isCrash: true }),
    'the Reviewer ended without an accepted report',
  );
});

test('STATUS says when a role goes on past the limit, and when it was full as it ended', () => {
  assert.equal(
    wasFullInWords('the Reviewer (task 1)', 'carry-on'),
    'The Reviewer (task 1) filled its memory, and goes on past the limit',
  );
  assert.equal(
    wasFullInWords('the Reviewer (task 1)', 'role-had-ended'),
    'The Reviewer (task 1) had filled its memory when it ended',
  );
});

test('many blocks go on in part 2, and a new one changes no older part', () => {
  const blocks = Array.from({ length: 60 }, (_, index): FullMemory => ({ ...REVIEWER, task: index + 1 }));
  const before = commentsWith(blocks);
  assert.equal(before.length, 2);
  assert.match(before[1], /^🧠 \*\*FULL MEMORY\*\* — build started 2026-12-28 13:05 UTC, part 2\n/);
  assert.ok(before.every((text) => text.length <= ROOM));
  const after = commentsWith(withFullMemory(blocks, ENGINEER));
  assert.deepEqual(after.slice(0, -1), before.slice(0, -1));
  const numbers = after.join('\n').match(/^full: \d+$/gm);
  assert.deepEqual(
    numbers,
    Array.from({ length: 61 }, (_, index) => `full: ${index + 1}`),
  );
});

test('a secret is redacted before the text is cut', () => {
  const secret = 'hunter2'.repeat(40);
  const story = { ...newStory(STARTED_AT), fullMemory: [{ ...REVIEWER, result: `it said ${secret}` }] };
  const room = 480;
  assert.ok(commentsWith(story.fullMemory, room).length > 1, 'the secret itself would be cut');
  const texts = ticketComments(redactedStory(story, [secret]), room).map(({ text }) => text);
  assert.doesNotMatch(texts.join('\n'), /hunter2/);
  assert.match(texts.join('\n'), /result: it said /);
});
