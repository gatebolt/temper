import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDoneHandoff } from '../lib/team/core/done-handoff.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import type { Fields, HandoffFacts, HandoffStart, Note, RoleSpec } from '../lib/team/core/types.ts';
import { SUMMARY } from './helpers/handoff-text.ts';

const facts: HandoffFacts = { ...STORY_FACTS, criteria: ['C1'], designFiles: null, changedFiles: [] };

const start: HandoffStart = { task: 2, role: 'reviewer', round: 2, sessionId: 'a1b2', summary: SUMMARY };
const finding = { id: 'R1', severity: 'blocking', location: 'lib/a.ts:3', text: 'the port is hard-coded' } as const;
const reviewNote: Note = {
  from: 'reviewer',
  to: 'reviewer',
  about: { role: 'engineer', task: 2, round: 2 },
  reason: 'review-blocking',
  task: 2,
  round: 1,
  findings: [finding],
};

function spec(changes: Partial<RoleSpec>): RoleSpec {
  return {
    role: 'reviewer',
    skills: [],
    findingPrefix: null,
    keys: () => [],
    validate: () => null,
    examples: [],
    ...changes,
  };
}

const proofSpec = spec({
  keys: () => [
    { key: 'test-failed-before-code', shape: 'value', required: true, proof: 'fail' },
    { key: 'test-passed-after-code', shape: 'list', required: true, proof: 'pass' },
  ],
});

test('readDoneHandoff: proof items become commands that must fail or pass', () => {
  const fields: Fields = {
    'test-failed-before-code': 'node --test test/a.test.ts — 1 fail',
    'test-passed-after-code': ['pnpm lint — clean', 'pnpm test – 12 pass'],
  };
  const read = readDoneHandoff(proofSpec, start, fields, facts);
  assert.deepEqual('proof' in read && read.proof, [
    { key: 'test-failed-before-code', command: 'node --test test/a.test.ts', mustExit: 'fail' },
    { key: 'test-passed-after-code', command: 'pnpm lint', mustExit: 'pass' },
    { key: 'test-passed-after-code', command: 'pnpm test', mustExit: 'pass' },
  ]);
});

test('readDoneHandoff: a proof item with a hyphen is refused naming its key', () => {
  const fields: Fields = {
    'test-failed-before-code': 'node --test — 1 fail',
    'test-passed-after-code': ['pnpm lint - clean'],
  };
  assert.deepEqual(readDoneHandoff(proofSpec, start, fields, facts), {
    refused: 'test-passed-after-code: a proof item is <command> — <result>: pnpm lint - clean',
  });
});

test('readDoneHandoff: a choice outside the list is refused naming the choices', () => {
  const choices = spec({ keys: () => [{ key: 'verdict', shape: 'value', required: true, choices: ['pass', 'fail'] }] });
  assert.deepEqual(readDoneHandoff(choices, start, { verdict: 'Pass' }, facts), {
    refused: 'verdict: Pass is not one of pass, fail',
  });
});

test('readDoneHandoff: an optional key may be left out', () => {
  const optional = spec({ keys: () => [{ key: 'commit', shape: 'value', required: false }] });
  assert.equal('kind' in readDoneHandoff(optional, start, {}, facts), true);
});

test('readDoneHandoff: the role check refuses with its reason', () => {
  const checked = spec({ validate: (done) => `checked ${done.role}` });
  assert.deepEqual(readDoneHandoff(checked, start, {}, facts), { refused: 'checked reviewer' });
});

const reviewer = spec({ findingPrefix: 'R' });

test('readDoneHandoff: findings and the answers to the note are read', () => {
  const fields: Fields = { findings: ['minor: R2 a name'], previous: ['R1 fixed'] };
  const read = readDoneHandoff(reviewer, start, fields, { ...facts, note: reviewNote });
  assert.deepEqual('findings' in read && [read.findings, read.previous], [
    [{ id: 'R2', severity: 'minor', location: null, text: 'a name' }],
    [{ id: 'R1', status: 'fixed', text: '' }],
  ]);
});

for (const findings of ['none', ['none']]) {
  test(`readDoneHandoff: findings ${JSON.stringify(findings)} is no findings`, () => {
    const read = readDoneHandoff(reviewer, start, { findings }, facts);
    assert.deepEqual('findings' in read && read.findings, []);
  });
}

for (const [what, fields, note, reason] of [
  ['findings left out', {}, null, 'findings is missing, expected "findings:" then "- <item>" lines'],
  ['a finding with another prefix', { findings: ['minor: C1 x'] }, null, 'findings: finding ids here are R<n>: C1'],
  [
    'previous left out when the note has findings',
    { findings: ['none'] },
    reviewNote,
    'previous is missing, expected "previous:" then "- <item>" lines',
  ],
  [
    'previous skipping a note id',
    { findings: ['none'], previous: ['R9 fixed'] },
    reviewNote,
    'previous answers R9, which the note does not list',
  ],
  [
    'previous with no note findings',
    { findings: ['none'], previous: ['R1 fixed'] },
    null,
    'unknown key previous; the keys are findings',
  ],
] satisfies [string, Fields, Note | null, string][]) {
  test(`readDoneHandoff: ${what} is refused`, () => {
    assert.deepEqual(readDoneHandoff(reviewer, start, fields, { ...facts, note }), { refused: reason });
  });
}
