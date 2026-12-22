import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDoneHandoff } from '../lib/team/core/done-handoff.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import {
  PARTIES,
  ROLES,
  type Fields,
  type HandoffFacts,
  type HandoffName,
  type Note,
  type Party,
  type Role,
  type RoleSpec,
} from '../lib/team/core/types.ts';
import { handoffText } from './helpers/handoff-text.ts';

const facts: HandoffFacts = { ...STORY_FACTS, criteria: ['C1'], designFiles: null, changedFiles: [] };

const AGREED_TO_ASK: Record<Role, readonly Party[]> = {
  researcher: ['user'],
  architect: ['researcher', 'user'],
  'tech-lead': ['architect', 'researcher', 'user'],
  engineer: ['architect', 'tech-lead', 'researcher', 'user'],
  reviewer: ['architect', 'tech-lead', 'researcher'],
  'tech-writer': ['architect', 'researcher', 'user'],
  qa: ['architect', 'researcher', 'user'],
  check: ['architect', 'tech-lead', 'researcher'],
  investigator: ['architect', 'researcher'],
};

for (const spec of Object.values(ROLE_SPECS)) {
  test(`${spec.role}: has an example`, () => {
    assert.ok(spec.examples.length > 0);
  });

  spec.examples.forEach(({ task, round, text, facts: exampleFacts }, index) => {
    test(`${spec.role}: example ${index + 1} reads back as done`, () => {
      const read = readHandoff(`${task}.${spec.role}.r${round}.a1b2.md`, text, exampleFacts);
      assert.equal('refused' in read ? read.refused : read.kind, 'done');
    });
  });

  test(`${spec.role}: a stuck handoff keeps its error whole`, () => {
    const error = ['ERR_PNPM_FETCH_404 GET https://registry.npmjs.org/x: Not Found', 'version: 2.0.0', '', 'done'].join(
      '\n',
    );
    const text = handoffText({ from: spec.role, about: 'task 3, round 2' }, [
      'command: pnpm install',
      `stuck: ${error}`,
    ]);
    const read = readHandoff(`3.${spec.role}.r2.a1b2.md`, text, facts);
    assert.deepEqual(read, {
      task: 3,
      role: spec.role,
      round: 2,
      sessionId: 'a1b2',
      kind: 'stuck',
      command: 'pnpm install',
      error,
      commit: null,
    });
  });

  test(`${spec.role}: a handoff of questions alone is a question handoff`, () => {
    const read = readHandoff(
      `card.${spec.role}.r1.a1b2.md`,
      handoffText({ from: spec.role, to: AGREED_TO_ASK[spec.role][0] }, [
        'question:',
        '- which port?',
        '- keep the old flag?',
      ]),
      facts,
    );
    assert.deepEqual(read, {
      task: 'card',
      role: spec.role,
      round: 1,
      sessionId: 'a1b2',
      kind: 'question',
      to: AGREED_TO_ASK[spec.role][0],
      questions: ['which port?', 'keep the old flag?'],
    });
  });
}

for (const role of ROLES) {
  for (const party of PARTIES) {
    const allowed = AGREED_TO_ASK[role].includes(party);
    test(`${role}: a question to ${party} is ${allowed ? 'accepted' : 'refused'}`, () => {
      const text = handoffText({ from: role, to: party }, ['question: which port?']);
      assert.equal('kind' in readHandoff(`card.${role}.r1.a1b2.md`, text, facts), allowed);
    });
  }
}

const askedByArchitect: Note = {
  from: 'architect',
  to: 'engineer',
  about: { role: 'check', task: 5, round: 3 },
  reason: 'question',
  questions: ['which port?'],
};
const STUCK_LINES = ['command: pnpm test', 'stuck: boom'];

for (const [what, from, header, lines, note, reason] of [
  [
    'a from other than the role of the file',
    'engineer',
    { from: 'architect' },
    STUCK_LINES,
    null,
    "from: architect, but this is the engineer's handoff",
  ],
  ['a done handoff to someone else', 'engineer', { to: 'user' }, [], null, 'to: expected "to: watcher"'],
  [
    'a stuck handoff to the asker',
    'engineer',
    { to: 'architect' },
    STUCK_LINES,
    askedByArchitect,
    'to: expected "to: watcher"',
  ],
  ['an answer to anyone but the asker', 'engineer', {}, [], askedByArchitect, 'to: expected "to: architect"'],
  [
    'a done handoff about another round',
    'engineer',
    { about: 'task 2, round 2' },
    [],
    null,
    'about: expected "about: task 2, round 1"',
  ],
  [
    'a stuck handoff about another task',
    'engineer',
    { about: 'task 3, round 1' },
    STUCK_LINES,
    null,
    'about: expected "about: task 2, round 1"',
  ],
  [
    'a question about the whole card',
    'engineer',
    { to: 'user', about: 'the whole card, round 1' },
    ['question: why?'],
    null,
    'about: expected "about: task 2, round 1"',
  ],
  [
    'an answer about anything but the question',
    'engineer',
    { to: 'architect' },
    [],
    askedByArchitect,
    'about: expected "about: check, task 5, round 3"',
  ],
  [
    'a question to someone the role may not ask',
    'reviewer',
    { to: 'user' },
    ['question: why?'],
    null,
    'to: a reviewer asks one of architect, tech-lead, researcher: user',
  ],
  [
    'a question to the watcher',
    'engineer',
    {},
    ['question: why?'],
    null,
    'to: an engineer asks one of architect, tech-lead, researcher, user: watcher',
  ],
] satisfies [string, Role, Partial<Parameters<typeof handoffText>[0]>, string[], Note | null, string][]) {
  test(`readHandoff: ${what} is refused`, () => {
    const text = handoffText({ from, about: 'task 2, round 1', ...header }, lines);
    assert.deepEqual(readHandoff(`2.${from}.r1.a1b2.md`, text, { ...facts, note }), {
      refused: `${from} handoff: ${reason}`,
    });
  });
}

for (const [what, lines, reason] of [
  [
    'a from with two roles',
    ['from:', '- engineer', '- qa', 'to: watcher', 'about: task 2, round 1'],
    'from: expected "from: engineer"',
  ],
  ['an empty from', ['from:', 'to: watcher', 'about: task 2, round 1'], 'from: expected "from: engineer"'],
  [
    'a to with two people',
    ['from: engineer', 'to:', '- watcher', '- user', 'about: task 2, round 1'],
    'to: expected "to: watcher"',
  ],
  [
    'a question to two people',
    ['from: engineer', 'to:', '- architect', '- tech-lead', 'about: task 2, round 1', 'question: why?'],
    'to: names one person, and an engineer asks one of architect, tech-lead, researcher, user',
  ],
  [
    'a question to nobody',
    ['from: engineer', 'to:', 'about: task 2, round 1', 'question: why?'],
    'to: names one person, and an engineer asks one of architect, tech-lead, researcher, user',
  ],
  [
    'an about with two tasks',
    ['from: engineer', 'to: watcher', 'about:', '- task 2, round 1', '- task 3, round 1'],
    'about: expected "about: task 2, round 1"',
  ],
] satisfies [string, string[], string][]) {
  test(`readHandoff: ${what} is refused, naming what the line may say`, () => {
    const text = [...lines, 'done'].join('\n');
    assert.deepEqual(readHandoff('2.engineer.r1.a1b2.md', text, facts), { refused: `engineer handoff: ${reason}` });
  });
}

function architect(...lines: string[]): ReturnType<typeof readHandoff> {
  return readHandoff('card.architect.r1.a1b2.md', handoffText({ from: 'architect' }, lines), facts);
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
  const text = handoffText({ from: 'architect', to: 'user' }, ['design: d.md', 'files: 2', 'question: why?']);
  assert.deepEqual(readHandoff('card.architect.r1.a1b2.md', text, facts), {
    refused: 'architect handoff: question: a handoff that asks a question has no other keys',
  });
});

test('readHandoff: a bad file name is refused by its name', () => {
  assert.deepEqual(readHandoff('card.architect.md', handoffText({ from: 'architect' }, ['files: 2']), facts), {
    refused: 'card.architect.md: a handoff is named <task>.<role>.r<round>.<session>.md, task a number or card',
  });
});

const name: HandoffName = { task: 2, role: 'reviewer', round: 2, sessionId: 'a1b2' };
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
    { key: 'red', shape: 'value', required: true, proof: 'fail' },
    { key: 'tests', shape: 'list', required: true, proof: 'pass' },
  ],
});

test('readDoneHandoff: proof items become commands that must fail or pass', () => {
  const fields: Fields = {
    red: 'node --test test/a.test.ts — 1 fail',
    tests: ['pnpm lint — clean', 'pnpm test – 12 pass'],
  };
  const read = readDoneHandoff(proofSpec, name, fields, facts);
  assert.deepEqual('proof' in read && read.proof, [
    { key: 'red', command: 'node --test test/a.test.ts', mustExit: 'fail' },
    { key: 'tests', command: 'pnpm lint', mustExit: 'pass' },
    { key: 'tests', command: 'pnpm test', mustExit: 'pass' },
  ]);
});

test('readDoneHandoff: a proof item with a hyphen is refused naming its key', () => {
  const fields: Fields = { red: 'node --test — 1 fail', tests: ['pnpm lint - clean'] };
  assert.deepEqual(readDoneHandoff(proofSpec, name, fields, facts), {
    refused: 'tests: a proof item is <command> — <result>: pnpm lint - clean',
  });
});

test('readDoneHandoff: a choice outside the list is refused naming the choices', () => {
  const choices = spec({ keys: () => [{ key: 'verdict', shape: 'value', required: true, choices: ['pass', 'fail'] }] });
  assert.deepEqual(readDoneHandoff(choices, name, { verdict: 'Pass' }, facts), {
    refused: 'verdict: Pass is not one of pass, fail',
  });
});

test('readDoneHandoff: an optional key may be left out', () => {
  const optional = spec({ keys: () => [{ key: 'commit', shape: 'value', required: false }] });
  assert.equal('kind' in readDoneHandoff(optional, name, {}, facts), true);
});

test('readDoneHandoff: the role check refuses with its reason', () => {
  const checked = spec({ validate: (done) => `checked ${done.role}` });
  assert.deepEqual(readDoneHandoff(checked, name, {}, facts), { refused: 'checked reviewer' });
});

const reviewer = spec({ findingPrefix: 'R' });

test('readDoneHandoff: findings and the answers to the note are read', () => {
  const fields: Fields = { findings: ['minor: R2 a name'], previous: ['R1 fixed'] };
  const read = readDoneHandoff(reviewer, name, fields, { ...facts, note: reviewNote });
  assert.deepEqual('findings' in read && [read.findings, read.previous], [
    [{ id: 'R2', severity: 'minor', location: null, text: 'a name' }],
    [{ id: 'R1', status: 'fixed', text: '' }],
  ]);
});

for (const findings of ['none', ['none']]) {
  test(`readDoneHandoff: findings ${JSON.stringify(findings)} is no findings`, () => {
    const read = readDoneHandoff(reviewer, name, { findings }, facts);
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
    assert.deepEqual(readDoneHandoff(reviewer, name, fields, { ...facts, note }), { refused: reason });
  });
}
