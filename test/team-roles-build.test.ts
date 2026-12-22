import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import type { HandoffFacts, Note } from '../lib/team/core/types.ts';
import { handoffText } from './helpers/handoff-text.ts';

const facts: HandoffFacts = {
  ...STORY_FACTS,
  criteria: ['C1'],
  designFiles: ['lib/csv.ts', 'test/csv.test.ts'],
  changedFiles: ['lib/csv.ts', 'test/csv.test.ts'],
};

const TASK_ONE = 'task 1, round 1';

test('the building roles load their skills', () => {
  assert.deepEqual(ROLE_SPECS.engineer.skills, ['superpowers:test-driven-development', 'temper:stack-skills']);
  assert.deepEqual(ROLE_SPECS.reviewer.skills, ['temper:review-checklist', 'temper:stack-skills']);
  assert.deepEqual(ROLE_SPECS['tech-writer'].skills, [
    'plain-english-content:plain-english-content',
    'avoid-ai-writing:avoid-ai-writing',
  ]);
});

const COMMIT = 'commit: 9f8e7d6';
const TEST_FAILED = ['test-failed-before-code:', '- node --test test/csv.test.ts — 1 fail'];
const TEST_PASSED = ['test-passed-after-code:', '- node --test test/csv.test.ts — 3 pass'];

function engineer(lines: string[], changes: Partial<HandoffFacts> = {}): ReturnType<typeof readHandoff> {
  return readHandoff('1.engineer.r1.s1.md', handoffText({ from: 'engineer', about: TASK_ONE }, lines), {
    ...facts,
    ...changes,
  });
}

function assertEngineerRefused(read: ReturnType<typeof readHandoff>, reason: string): void {
  assert.deepEqual(read, { refused: `engineer handoff: ${reason}` });
}

test('Engineer: the failed and the passed tests become commands that must fail and pass', () => {
  const read = engineer([COMMIT, ...TEST_FAILED, ...TEST_PASSED]);
  assert.deepEqual('proof' in read && read.proof.map(({ key, mustExit }) => [key, mustExit]), [
    ['test-failed-before-code', 'fail'],
    ['test-passed-after-code', 'pass'],
  ]);
});

test('Engineer: several commits are accepted', () => {
  assert.equal(
    'kind' in engineer(['commit:', '- 9f8e7d6', `- ${'a'.repeat(40)}`, ...TEST_FAILED, ...TEST_PASSED]),
    true,
  );
});

for (const sha of ['9f8e7d', '9F8E7D6', 'HEAD~1234', 'a'.repeat(41)]) {
  test(`Engineer: commit ${sha} is refused`, () => {
    assertEngineerRefused(
      engineer([`commit: ${sha}`, ...TEST_FAILED, ...TEST_PASSED]),
      `commit: expected "commit: <sha>" or "commit:" then "- <sha>" lines: ${sha}`,
    );
  });
}

test('Engineer: a missing commit is refused showing both shapes', () => {
  assertEngineerRefused(
    engineer([...TEST_FAILED, ...TEST_PASSED]),
    'commit is missing, expected "commit: <sha>" or "commit:" then "- <sha>" lines',
  );
});

test('Engineer: a story with no failed test is refused', () => {
  assertEngineerRefused(
    engineer([COMMIT, ...TEST_PASSED]),
    'test-failed-before-code is missing, expected "test-failed-before-code:" then "- <item>" lines',
  );
});

test('Engineer: a chore needs no failed test', () => {
  assert.equal('kind' in engineer([COMMIT, ...TEST_PASSED], { cardType: 'chore' }), true);
});

test('Engineer: a failed test on a chore is refused', () => {
  assertEngineerRefused(
    engineer([COMMIT, ...TEST_FAILED, ...TEST_PASSED], { cardType: 'chore' }),
    'unknown key test-failed-before-code; the keys are commit, test-passed-after-code',
  );
});

for (const oldKey of ['red', 'tests']) {
  test(`Engineer: the old key ${oldKey} is refused as unknown`, () => {
    assertEngineerRefused(
      engineer([COMMIT, ...TEST_FAILED, ...TEST_PASSED, `${oldKey}:`, '- node --test test/csv.test.ts — 3 pass']),
      `unknown key ${oldKey}; the keys are commit, test-failed-before-code, test-passed-after-code`,
    );
  });
}

test('Engineer: a failed test command naming no changed test file is refused', () => {
  const read = engineer([COMMIT, ...TEST_FAILED, '- pnpm test — 1 fail', ...TEST_PASSED]);
  assertEngineerRefused(read, 'test-failed-before-code: the command names no test file this task changes: pnpm test');
});

test('Engineer: a failed test command with a pipe is refused', () => {
  const read = engineer([
    COMMIT,
    'test-failed-before-code:',
    '- node --test test/csv.test.ts | tail — 1 fail',
    ...TEST_PASSED,
  ]);
  assertEngineerRefused(
    read,
    'test-failed-before-code: a proof command is written bare, with no backticks and no pipe: node --test test/csv.test.ts | tail',
  );
});

test('Engineer: a changed file outside the design is refused', () => {
  const read = engineer([COMMIT, ...TEST_FAILED, ...TEST_PASSED], {
    changedFiles: ['test/csv.test.ts', 'lib/other.ts'],
  });
  assertEngineerRefused(read, 'lib/other.ts is outside the design: ask the Architect');
});

test('Engineer: a card with no design allows any changed file', () => {
  const read = engineer([COMMIT, ...TEST_FAILED, ...TEST_PASSED], {
    designFiles: null,
    changedFiles: ['test/csv.test.ts', 'lib/other.ts'],
  });
  assert.equal('kind' in read, true);
});

const RANGE = 'aaaaaaa..bbbbbbb';
const BLOCKING = '- blocking: R1 lib/csv.ts:3 the separator is hard-coded';

function review(lines: string[], note: Note | null = null): ReturnType<typeof readHandoff> {
  return readHandoff('1.reviewer.r1.s1.md', handoffText({ from: 'reviewer', about: TASK_ONE }, lines), {
    ...facts,
    reviewRange: RANGE,
    note,
  });
}

function assertReviewRefused(read: ReturnType<typeof readHandoff>, reason: string): void {
  assert.deepEqual(read, { refused: `reviewer handoff: ${reason}` });
}

test('Reviewer: a blocking review with a blocking finding is read', () => {
  const read = review([`diff: ${RANGE}`, 'verdict: blocking', 'findings:', BLOCKING]);
  assert.equal('findings' in read && read.findings.length, 1);
});

test('Reviewer: blocking with only minor findings is refused', () => {
  const read = review([`diff: ${RANGE}`, 'verdict: blocking', 'findings:', '- minor: R1 a name']);
  assertReviewRefused(read, 'verdict: blocking needs at least one blocking finding');
});

test('Reviewer: clean with a blocking finding is refused', () => {
  const read = review([`diff: ${RANGE}`, 'verdict: clean', 'findings:', BLOCKING]);
  assertReviewRefused(read, 'verdict: clean has no blocking findings, but R1 is blocking');
});

test('Reviewer: a diff other than the range to review is refused naming both', () => {
  const read = review(['diff: aaaaaaa..ccccccc', 'verdict: clean', 'findings: none']);
  assertReviewRefused(read, `diff: aaaaaaa..ccccccc is not the range to review, ${RANGE}`);
});

test('Reviewer: a blocking finding in an unchanged file is refused', () => {
  const read = review([`diff: ${RANGE}`, 'verdict: blocking', 'findings:', '- blocking: R1 lib/rows.ts:3 wrong']);
  assertReviewRefused(read, 'findings: R1 is in lib/rows.ts, which the reviewed range does not change');
});

test('Reviewer: a finding location written with ./ matches the changed file', () => {
  const read = review([`diff: ${RANGE}`, 'verdict: blocking', 'findings:', '- blocking: R1 ./lib/csv.ts:3 wrong']);
  assert.equal('kind' in read, true);
});

test('Reviewer: previous missing an id from the note is refused', () => {
  const finding = { severity: 'blocking', location: 'lib/csv.ts:3', text: 'wrong' } as const;
  const note: Note = {
    from: 'reviewer',
    to: 'reviewer',
    about: { role: 'engineer', task: 1, round: 2 },
    reason: 'review-blocking',
    task: 1,
    round: 1,
    findings: [
      { id: 'R1', ...finding },
      { id: 'R2', ...finding },
    ],
  };
  const read = review([`diff: ${RANGE}`, 'verdict: clean', 'findings: none', 'previous:', '- R1 fixed'], note);
  assertReviewRefused(read, 'previous does not answer R2');
});

const FIRST_REVIEW: Note = {
  from: 'reviewer',
  to: 'reviewer',
  about: { role: 'engineer', task: 1, round: 2 },
  reason: 'review-blocking',
  task: 1,
  round: 1,
  findings: [{ id: 'R1', severity: 'blocking', location: 'lib/export/rows.ts:8', text: 'the quoting is repeated' }],
};

test('Reviewer: a finding still open in a file the fix did not touch is read, since the range is the whole task', () => {
  const lines = [
    'diff: 9b2e0d1..7a3c9e2',
    'verdict: blocking',
    'previous:',
    '- R1 still — the quoting is repeated',
    'findings:',
    '- blocking: R1 lib/export/rows.ts:8 the quoting is repeated',
  ];
  const result = readHandoff(
    '1.reviewer.r2.s1.md',
    handoffText({ from: 'reviewer', about: 'task 1, round 2' }, lines),
    {
      ...facts,
      note: FIRST_REVIEW,
      reviewRange: '9b2e0d1..7a3c9e2',
      changedFiles: ['lib/export/csv.ts', 'lib/export/rows.ts'],
    },
  );
  assert.deepEqual('previous' in result && result.previous, [
    { id: 'R1', status: 'still', text: 'the quoting is repeated' },
  ]);
});

test('Reviewer: the second-round example has the range of the whole task', () => {
  const [firstRound, secondRound] = ROLE_SPECS.reviewer.examples;
  assert.equal(firstRound.facts.reviewRange, '9b2e0d1..4f1c2ab');
  assert.equal(secondRound.facts.reviewRange, '9b2e0d1..7a3c9e2');
});

const NOTHING = 'docs: none — nothing user-facing changed';

function writer(lines: string[], changedFiles: string[]): ReturnType<typeof readHandoff> {
  return readHandoff('card.tech-writer.r1.s1.md', handoffText({ from: 'tech-writer' }, lines), {
    ...facts,
    changedFiles,
  });
}

function assertWriterRefused(read: ReturnType<typeof readHandoff>, reason: string): void {
  assert.deepEqual(read, { refused: `tech-writer handoff: ${reason}` });
}

test('Tech writer: docs in markdown, docs/ and examples/ are accepted', () => {
  const paths = ['README.md', 'docs/flow.svg', 'examples/temper.yml'];
  assert.equal('kind' in writer([COMMIT, 'docs:', ...paths.map((path) => `- ${path}`)], paths), true);
});

for (const nothing of [NOTHING, 'docs: none – nothing user-facing changed']) {
  test(`Tech writer: "${nothing}" needs no commit`, () => {
    assert.equal('kind' in writer([nothing], []), true);
  });
}

test('Tech writer: a W finding is read', () => {
  const read = writer([NOTHING, 'findings:', '- minor: W1 the flag has no help text'], []);
  assert.deepEqual('findings' in read && read.findings.map(({ id }) => id), ['W1']);
});

test('Tech writer: a docs path written with ./ matches the changed file', () => {
  assert.equal('kind' in writer([COMMIT, 'docs:', '- ./README.md'], ['README.md']), true);
});

test('Tech writer: a changed source file is refused', () => {
  const read = writer([COMMIT, 'docs:', '- README.md'], ['README.md', 'src/cli.ts']);
  assertWriterRefused(read, 'src/cli.ts is not a doc file: a doc is *.md, or under docs/ or examples/');
});

test('Tech writer: a docs path that was not changed is refused', () => {
  const read = writer([COMMIT, 'docs:', '- README.md', '- docs/cli.md'], ['README.md']);
  assertWriterRefused(read, 'docs: docs/cli.md is not among the changed files');
});

test('Tech writer: docs without a commit is refused', () => {
  assertWriterRefused(
    writer(['docs:', '- README.md'], ['README.md']),
    'commit is missing, expected "commit: <sha>" or "commit:" then "- <sha>" lines',
  );
});

test('Tech writer: docs none with a changed file is refused naming the first', () => {
  const read = writer([NOTHING], ['README.md', 'docs/cli.md']);
  assertWriterRefused(read, 'docs: "none — <why>" says nothing changed, but README.md did');
});

test('Tech writer: a commit beside docs none is refused', () => {
  assertWriterRefused(writer([COMMIT, NOTHING], []), 'commit: leave it out when docs is "none — <why>"');
});

test('Tech writer: a commit that is not a sha is refused', () => {
  const read = writer(['commit: latest', 'docs:', '- README.md'], ['README.md']);
  assertWriterRefused(read, 'commit: expected "commit: <sha>" or "commit:" then "- <sha>" lines: latest');
});

for (const docs of ['README.md', 'none', 'none - nothing changed']) {
  test(`Tech writer: the value "docs: ${docs}" is refused`, () => {
    const read = writer([COMMIT, `docs: ${docs}`], ['README.md']);
    assertWriterRefused(read, `docs: expected "docs: none — <why>" or "docs:" then "- <path>" lines: ${docs}`);
  });
}
