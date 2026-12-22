import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFindings } from '../lib/team/core/findings.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { findingIdsOf, noteText, type Note } from '../lib/team/core/note.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import type { Finding, HandoffFacts } from '../lib/team/core/types.ts';

const finding = { id: 'R1', severity: 'blocking', location: 'lib/a.ts:3', text: 'the port is hard-coded' } as const;

for (const note of [
  { reason: 'review-blocking', task: 2, round: 1, findings: [finding, { ...finding, id: 'R4' }] },
  { reason: 'check-blocking', findings: [finding, { ...finding, id: 'R4' }] },
  { reason: 'docs-blocking', findings: [finding, { ...finding, id: 'R4' }] },
] satisfies Note[]) {
  test(`findingIdsOf: a ${note.reason} note gives its finding ids in order`, () => {
    assert.deepEqual(findingIdsOf(note), ['R1', 'R4']);
  });
}

for (const note of [
  null,
  { reason: 'answer', text: 'use port 8080' },
  { reason: 'root-cause' },
] satisfies (Note | null)[]) {
  test(`findingIdsOf: ${note === null ? 'no note' : `a ${note.reason} note`} gives no ids`, () => {
    assert.deepEqual(findingIdsOf(note), []);
  });
}

const blocking: Finding = { id: 'R1', severity: 'blocking', location: 'src/a.ts:4', text: 'the port is hard-coded' };
const minor: Finding = { id: 'R2', severity: 'minor', location: null, text: 'the name says nothing' };
const findingLines = '- blocking: R1 src/a.ts:4 the port is hard-coded\n- minor: R2 the name says nothing';

const texts: readonly [Note, string][] = [
  [
    { reason: 'review-blocking', task: 2, round: 1, findings: [blocking, minor] },
    `Review blocking on task 2, round 1:\n${findingLines}`,
  ],
  [{ reason: 'docs-blocking', findings: [blocking, minor] }, `Docs blocking:\n${findingLines}`],
  [
    { reason: 'qa-failed', level: 2, failures: ['C1 fail — empty file', 'the docs name no flag'] },
    'QA level 2 failed:\n- C1 fail — empty file\n- the docs name no flag',
  ],
  [{ reason: 'check-blocking', findings: [blocking, minor] }, `Check blocking:\n${findingLines}`],
  [{ reason: 'land-failed', detail: 'the branch is behind main' }, 'Land failed:\nthe branch is behind main'],
  [{ reason: 'ci-failed', log: 'not ok 1\n  expected: 2\ndone' }, 'CI failed:\nnot ok 1\n  expected: 2\ndone'],
  [{ reason: 'conflict', files: ['lib/a.ts', 'lib/b.ts'] }, 'Conflict:\n- lib/a.ts\n- lib/b.ts'],
  [{ reason: 'answer', text: 'use port 8080' }, 'Answer:\nuse port 8080'],
  [{ reason: 'qa-level', level: 3 }, 'QA level: 3'],
  [{ reason: 'wip-saved', commit: '4f1c2ab' }, 'WIP saved:\n4f1c2ab'],
  [{ reason: 'root-cause' }, 'Root cause:'],
  [
    { reason: 'investigate', about: 'the typecheck gate fails on every card' },
    'Investigate:\nthe typecheck gate fails on every card',
  ],
  [{ reason: 'question', from: 'engineer', question: 'which port?' }, 'Question:\nfrom: engineer\nwhich port?'],
];

for (const [note, text] of texts) {
  test(`noteText: a ${note.reason} note`, () => {
    assert.equal(noteText(note), text);
  });
}

const reviewNote: Note = { reason: 'review-blocking', task: 2, round: 1, findings: [blocking, minor] };

test('noteText: its finding lines read back as the findings they came from', () => {
  const items = noteText(reviewNote)
    .split('\n')
    .slice(1)
    .map((line) => line.slice('- '.length));
  assert.deepEqual(readFindings(items, 'R'), [blocking, minor]);
});

const replyFacts: HandoffFacts = { ...STORY_FACTS, note: reviewNote, reviewRange: '9b2e0d1..4f1c2ab' };

function reply(previous: readonly string[]): ReturnType<typeof readHandoff> {
  const lines = [
    'diff: 9b2e0d1..4f1c2ab',
    'verdict: clean',
    'findings: none',
    'previous:',
    ...previous.map((answer) => `- ${answer}`),
    'done',
  ];
  return readHandoff('2.reviewer.r2.s1.md', lines.join('\n'), replyFacts);
}

test('a review reply that answers every finding of the note is read', () => {
  const result = reply(['R1 fixed', 'R2 still — the name is unchanged']);
  assert.equal('kind' in result && result.kind, 'done');
});

test('a review reply that skips a finding of the note is refused, naming it', () => {
  assert.deepEqual(reply(['R1 fixed']), { refused: 'reviewer handoff: previous does not answer R2' });
});
