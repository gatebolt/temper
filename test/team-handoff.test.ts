import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDoneHandoff } from '../lib/team/core/done-handoff.ts';
import { readAcceptedReport, readHandoff } from '../lib/team/core/handoff.ts';
import { mayAsk } from '../lib/team/core/may-ask.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import {
  ROLE_NAMES,
  ROLES,
  type Fields,
  type HandoffFacts,
  type HandoffStart,
  type Note,
  type Role,
  type RoleSpec,
  type TaskRef,
} from '../lib/team/core/types.ts';
import { startLines } from './helpers/handoff-text.ts';

const facts: HandoffFacts = {
  ...STORY_FACTS,
  criteria: ['C1'],
  designFiles: null,
  changedFiles: [],
  committedFiles: [],
  changedByCardAndMain: [],
};

function handoff(...lines: string[]): string {
  return [...lines, 'done'].join('\n');
}

for (const spec of Object.values(ROLE_SPECS)) {
  test(`${spec.role}: has an example`, () => {
    assert.ok(spec.examples.length > 0);
  });

  spec.examples.forEach(({ text, facts: exampleFacts, task, round }, index) => {
    test(`${spec.role}: example ${index + 1} reads back as done`, () => {
      const read = readHandoff(`${task}.${spec.role}.r${round}.a1b2.md`, text, exampleFacts);
      assert.equal('refused' in read ? read.refused : read.kind, 'done');
    });
  });

  spec.examples.forEach(({ text, facts: exampleFacts, task, round }, index) => {
    test(`${spec.role}: accepted example ${index + 1} reads back the same without its facts, with an empty proof`, () => {
      const name = { task, role: spec.role, round, sessionId: 'a1b2' };
      const read = readHandoff(`${task}.${spec.role}.r${round}.a1b2.md`, text, exampleFacts);
      assert.deepEqual(readAcceptedReport(name, text), { ...read, proof: [] });
    });
  });

  test(`${spec.role}: a stuck handoff keeps its error whole`, () => {
    const error = ['ERR_PNPM_FETCH_404 GET https://registry.npmjs.org/x: Not Found', 'version: 2.0.0', '', 'done'].join(
      '\n',
    );
    const start = startLines(spec.role, { about: 'task 3, round 2' });
    const text = handoff(...start, 'command: pnpm install', `stuck: ${error}`);
    const read = readHandoff(`3.${spec.role}.r2.a1b2.md`, text, facts);
    assert.deepEqual(read, {
      task: 3,
      role: spec.role,
      round: 2,
      sessionId: 'a1b2',
      summary: 'Did the job.',
      kind: 'stuck',
      command: 'pnpm install',
      error,
      commit: null,
    });
  });

  test(`${spec.role}: a handoff of questions alone is a question handoff`, () => {
    const [to] = mayAsk(spec.role, facts.note);
    const read = readHandoff(
      `card.${spec.role}.r1.a1b2.md`,
      handoff(...startLines(spec.role, { to }), 'question:', '- which port?', '- keep the old flag?'),
      facts,
    );
    assert.deepEqual(read, {
      task: 'card',
      role: spec.role,
      round: 1,
      sessionId: 'a1b2',
      summary: 'Did the job.',
      kind: 'question',
      to,
      questions: ['which port?', 'keep the old flag?'],
    });
  });
}

const ENGINEER_NAME = { task: 2, role: 'engineer', round: 1, sessionId: 'a1b2' } as const;

test('an accepted question reads back, with who was asked', () => {
  const text = handoff(...startLines('engineer', { to: 'architect' }), 'question: which port?');
  assert.deepEqual(readAcceptedReport(ENGINEER_NAME, text), {
    ...ENGINEER_NAME,
    summary: 'Did the job.',
    kind: 'question',
    to: 'architect',
    questions: ['which port?'],
  });
});

for (const [what, text] of [
  ['that is cut off', startLines('engineer').join('\n')],
  ['that got stuck', handoff(...startLines('engineer'), 'command: pnpm install', 'stuck: boom')],
  ['that asks nobody we know', handoff('from: engineer', 'to: manager', 'about: x', 'summary: x', 'question: which?')],
] satisfies [string, string][]) {
  test(`a report ${what} was never accepted`, () => {
    assert.ok('refused' in readAcceptedReport(ENGINEER_NAME, text));
  });
}

const MAY_COMMIT: Partial<Record<Role, string>> = {
  'tech-writer': 'only doc files, which are *.md or under docs/ or examples/',
};

function reportsOf(role: Role): [string, string, HandoffFacts, TaskRef][] {
  const [example] = ROLE_SPECS[role].examples;
  const [to] = mayAsk(role, facts.note);
  return [
    ['done', example.text, example.facts, example.task],
    ['question', handoff(...startLines(role, { to }), 'question: which port?'), facts, 'card'],
    ['stuck', handoff(...startLines(role), 'command: pnpm install', 'stuck: boom'), facts, 'card'],
  ];
}

for (const role of ROLES.filter((each) => each !== 'engineer')) {
  const mayCommit = MAY_COMMIT[role] ?? 'nothing outside .scratch/';
  for (const [kind, text, itsFacts, task] of reportsOf(role)) {
    test(`${role}: a ${kind} handoff that comes with a stray commit is refused, naming every file`, () => {
      const committedFiles = ['lib/stray.ts', 'lib/other.ts'];
      const read = readHandoff(`${task}.${role}.r1.a1b2.md`, text, { ...itsFacts, committedFiles });
      assert.deepEqual(read, {
        refused: `${role} handoff: the ${ROLE_NAMES[role]} commits ${mayCommit}: undo your changes to lib/stray.ts, lib/other.ts with a new commit, such as git revert <commit>, and never rewrite commits, as they may be on GitHub already`,
      });
    });
  }
}

for (const [role, committedFiles] of [
  ['engineer', ['lib/csv.ts']],
  ['tech-writer', ['README.md', 'docs/flow.svg', 'examples/temper.yml']],
] satisfies [Role, string[]][]) {
  for (const [kind, text, itsFacts, task] of reportsOf(role)) {
    test(`${role}: a ${kind} handoff that comes with files it may commit is accepted`, () => {
      const read = readHandoff(`${task}.${role}.r1.a1b2.md`, text, { ...itsFacts, committedFiles });
      assert.equal('refused' in read ? read.refused : read.kind, kind);
    });
  }
}

function architect(...lines: string[]): ReturnType<typeof readHandoff> {
  return readHandoff('card.architect.r1.a1b2.md', handoff(...startLines('architect'), ...lines), facts);
}

function architectAsking(...lines: string[]): ReturnType<typeof readHandoff> {
  return readHandoff('card.architect.r1.a1b2.md', handoff(...startLines('architect', { to: 'user' }), ...lines), facts);
}

test('a stuck handoff may name the commit it saved', () => {
  const read = architect('command: pnpm test', 'commit: 9f8e7d6', 'stuck: boom');
  assert.equal('kind' in read && read.kind === 'stuck' && read.commit, '9f8e7d6');
});

// The error is pasted output that may hold any line, so stuck must come last, as the rules say.
test('a commit line after stuck is part of the error, and no commit is saved', () => {
  const read = architect('command: pnpm test', 'stuck: boom', 'commit: 9f8e7d6');
  assert.ok('kind' in read && read.kind === 'stuck');
  assert.equal(read.error, 'boom\ncommit: 9f8e7d6');
  assert.equal(read.commit, null);
});

for (const [what, lines, reason] of [
  ['a stuck handoff without command', ['stuck: boom'], 'a stuck handoff needs "command: <the command that failed>"'],
  [
    'a stuck handoff with command items',
    ['command:', '- pnpm test', 'stuck: boom'],
    'a stuck handoff needs "command: <the command that failed>"',
  ],
  [
    'a stuck handoff with another key',
    ['command: pnpm test', 'files: 3', 'stuck: boom'],
    'a stuck handoff has only command: and commit:, not files',
  ],
  [
    'a stuck handoff with a question',
    ['command: pnpm test', 'question: why?', 'stuck: boom'],
    'a stuck handoff has only command: and commit:, not question',
  ],
  [
    'a stuck handoff with commit items',
    ['command: pnpm test', 'commit:', '- 9f8e7d6', 'stuck: boom'],
    'commit: expected "commit: <sha>"',
  ],
  [
    'an unknown key',
    ['design: d.md', 'files: 2', 'notes: x', 'extra: y'],
    'unknown keys notes, extra; the keys are design, files',
  ],
  ['a missing key', ['design: d.md'], 'files is missing, expected "files: <a whole number above 0>"'],
  ['items for a value key', ['design: d.md', 'files:', '- 2'], 'files: expected "files: <a whole number above 0>"'],
  ['a capitalised key', ['Design: d.md', 'files: 2'], 'keys are lowercase: Design'],
] as const) {
  test(`readHandoff: ${what} is refused`, () => {
    assert.deepEqual(architect(...lines), { refused: `architect handoff: ${reason}` });
  });
}

test('readHandoff: a question beside other keys is refused', () => {
  assert.deepEqual(architectAsking('design: d.md', 'files: 2', 'question: why?'), {
    refused: 'architect handoff: question: a handoff that asks a question has no other keys',
  });
});

test('readHandoff: a bad file name is refused by its name', () => {
  assert.deepEqual(readHandoff('card.architect.md', handoff('files: 2'), facts), {
    refused: 'card.architect.md: a handoff is named <task>.<role>.r<round>.<session>.md, task a number or card',
  });
});

const header = { from: 'reviewer', to: 'reviewer', about: { role: null, task: 2, round: 2 } } as const;

const start: HandoffStart = { task: 2, role: 'reviewer', round: 2, sessionId: 'a1b2', summary: 'Did the job.' };
const finding = { id: 'R1', severity: 'blocking', location: 'lib/a.ts:3', text: 'the port is hard-coded' } as const;
const reviewNote: Note = { ...header, reason: 'review-blocking', task: 2, round: 1, findings: [finding] };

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
    refused: 'verdict: Pass is not one of pass|fail',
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

const splitSpec = spec({
  keys: () => [
    { key: 'points', shape: 'value', required: true, choices: ['5', '8', '13'] },
    { key: 'split', shape: 'list', required: { key: 'points', values: ['8', '13'] } },
  ],
});

for (const [what, fields, reason] of [
  ['a missing key with choices', {}, 'points is missing, expected "points: <value>", one of 5|8|13'],
  [
    'a key left out at one of the values that need it',
    { points: '13' },
    'split is missing, expected "split:" then "- <item>" lines, when points is 8 or 13',
  ],
  ['a key given at another value', { points: '5', split: ['a'] }, 'split is given only when points is 8 or 13'],
] satisfies [string, Fields, string][]) {
  test(`readDoneHandoff: ${what} is refused`, () => {
    assert.deepEqual(readDoneHandoff(splitSpec, start, fields, facts), { refused: reason });
  });
}

test('readDoneHandoff: a key is left out at a value that does not need it', () => {
  assert.equal('kind' in readDoneHandoff(splitSpec, start, { points: '5' }, facts), true);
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

test('readDoneHandoff: a finding that is still open is read when it is listed again', () => {
  const fields: Fields = { findings: ['minor: R1 a port'], previous: ['R1 still — a port'] };
  const read = readDoneHandoff(reviewer, start, fields, { ...facts, note: reviewNote });
  assert.deepEqual('previous' in read && read.previous, [{ id: 'R1', status: 'still', text: 'a port' }]);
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
    'a finding that is still open but not listed again',
    { findings: ['none'], previous: ['R1 still — the port is hard-coded'] },
    reviewNote,
    'previous says R1 is still open, so list it under findings too',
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

test('readHandoff: a question with its options and recommendation on one line is read whole', () => {
  const question = 'Keep the old flag? Options are keep or drop. I recommend drop, since nobody sets it.';
  const read = architectAsking(`question: ${question}`);
  assert.deepEqual('kind' in read && read.kind === 'question' && read.questions, [question]);
});
