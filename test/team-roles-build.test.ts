import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { findingIdsOf } from '../lib/team/core/note.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import type { DocsCriterion, HandoffFacts, Note, RetryNote } from '../lib/team/core/types.ts';
import { startLines } from './helpers/handoff-text.ts';

const facts: HandoffFacts = {
  ...STORY_FACTS,
  criteria: ['C1'],
  designFiles: ['lib/csv.ts', 'test/csv.test.ts'],
  changedFiles: ['lib/csv.ts', 'test/csv.test.ts'],
  committedFiles: ['lib/csv.ts', 'test/csv.test.ts'],
};

function handoff(...lines: string[]): string {
  return [...lines, 'done'].join('\n');
}

test('the building roles load their skills', () => {
  assert.deepEqual(ROLE_SPECS.engineer.skills, ['superpowers:test-driven-development', 'temper:stack-skills']);
  assert.deepEqual(ROLE_SPECS.reviewer.skills, ['temper:review-checklist', 'temper:stack-skills']);
  assert.deepEqual(ROLE_SPECS['tech-writer'].skills, [
    'plain-english-content:plain-english-content',
    'avoid-ai-writing:avoid-ai-writing',
  ]);
});

const COMMIT = 'commit: 9f8e7d6';
const FAILING_RUN = '- node --test test/csv.test.ts — 1 fail';
const PASSING_RUN = '- node --test test/csv.test.ts — 3 pass';
const TEST_FAILED = ['test-failed-before-code:', FAILING_RUN];
const TEST_PASSED = ['test-passed-after-code:', PASSING_RUN];

function engineer(lines: string[], changes: Partial<HandoffFacts> = {}): ReturnType<typeof readHandoff> {
  const start = startLines('engineer', { about: 'task 1, round 1' });
  return readHandoff('1.engineer.r1.s1.md', handoff(...start, ...lines), { ...facts, ...changes });
}

function assertEngineerRefused(read: ReturnType<typeof readHandoff>, reason: string): void {
  assert.deepEqual(read, { refused: `engineer handoff: ${reason}` });
}

test('Engineer: the two test keys become commands that must fail and pass', () => {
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

test('Engineer: a story with no failing test is refused', () => {
  assertEngineerRefused(
    engineer([COMMIT, ...TEST_PASSED]),
    'test-failed-before-code is missing, expected "test-failed-before-code:" then "- <item>" lines',
  );
});

test('Engineer: a chore needs no failing test', () => {
  assert.equal('kind' in engineer([COMMIT, ...TEST_PASSED], { cardType: 'chore' }), true);
});

test('Engineer: a failing test on a chore is refused', () => {
  assertEngineerRefused(
    engineer([COMMIT, ...TEST_FAILED, ...TEST_PASSED], { cardType: 'chore' }),
    'unknown key test-failed-before-code; the keys are commit, test-passed-after-code',
  );
});

const WITHOUT_TESTS: Partial<HandoffFacts> = {
  retryNotes: [{ reason: 'no-tests-planned', to: 'engineer', about: { role: 'engineer', task: 1, round: 1 } }],
};
const WHY_NO_TEST = ['no-failing-test:', '- the whole round — it only changes the setup'];

test('Engineer: a task that the plan gives no tests needs a reason and a command that passes', () => {
  assert.equal('kind' in engineer([COMMIT, ...WHY_NO_TEST, ...TEST_PASSED], WITHOUT_TESTS), true);
  assertEngineerRefused(
    engineer([COMMIT, ...TEST_PASSED], WITHOUT_TESTS),
    'no-failing-test is missing, expected "no-failing-test:" then "- the whole round — <why>" lines',
  );
});

test('Engineer: a failing test on a task that the plan gives no tests is refused', () => {
  assertEngineerRefused(
    engineer([COMMIT, ...TEST_FAILED, ...TEST_PASSED], WITHOUT_TESTS),
    'unknown key test-failed-before-code; the keys are commit, no-failing-test, test-passed-after-code',
  );
});

test('Engineer: the old test keys are refused by name', () => {
  const read = engineer([COMMIT, 'red:', FAILING_RUN, 'tests:', PASSING_RUN]);
  assertEngineerRefused(
    read,
    'unknown keys red, tests; the keys are commit, test-failed-before-code, test-passed-after-code',
  );
});

for (const passed of ['git status', 'cd /w && node --test test/csv.test.ts']) {
  test(`Engineer: a failing test with only "${passed}" as the pass is refused`, () => {
    assertEngineerRefused(
      engineer([COMMIT, ...TEST_FAILED, 'test-passed-after-code:', `- ${passed} — fine`]),
      'test-failed-before-code: node --test test/csv.test.ts is not under test-passed-after-code: run it after your last edit and list it there too',
    );
  });
}

test('Engineer: a failing-test command with a pipe is refused', () => {
  const read = engineer([
    COMMIT,
    'test-failed-before-code:',
    '- node --test test/csv.test.ts | tail — 1 fail',
    ...TEST_PASSED,
  ]);
  assertEngineerRefused(
    read,
    'test-failed-before-code: a proof command must show its own result, so it is written with no backtick, pipe, ;, ||, &, !, $(, <(, >( or line break, even inside quotes (&& is allowed): node --test test/csv.test.ts | tail',
  );
});

test('Engineer: a changed file outside the design is refused', () => {
  const read = engineer([COMMIT, ...TEST_FAILED, ...TEST_PASSED], {
    changedFiles: ['test/csv.test.ts', 'lib/other.ts'],
    committedFiles: ['test/csv.test.ts', 'lib/other.ts'],
  });
  assertEngineerRefused(read, 'lib/other.ts is outside the design: ask the Architect');
});

test('Engineer: a first build is held to the design, also in a file that main changed too', () => {
  const read = engineer([COMMIT, ...TEST_FAILED, ...TEST_PASSED], {
    changedFiles: ['test/csv.test.ts', 'README.md'],
    committedFiles: ['test/csv.test.ts', 'README.md'],
    changedByCardAndBase: ['README.md'],
  });
  assertEngineerRefused(read, 'README.md is outside the design: ask the Architect');
});

test('Engineer: a card with no design allows any changed file', () => {
  const read = engineer([COMMIT, ...TEST_FAILED, ...TEST_PASSED], {
    designFiles: null,
    changedFiles: ['test/csv.test.ts', 'lib/other.ts'],
    committedFiles: ['test/csv.test.ts', 'lib/other.ts'],
  });
  assert.equal('kind' in read, true);
});

const toEngineer = { from: 'watcher', to: 'engineer', about: { role: null, task: 1, round: 2 } } as const;
const TWO_FINDINGS: Note = {
  ...toEngineer,
  reason: 'review-blocking',
  task: 1,
  round: 1,
  findings: [
    { id: 'R1', severity: 'blocking', location: 'lib/csv.ts:3', text: 'the separator is hard-coded' },
    { id: 'R2', severity: 'blocking', location: 'lib/csv.ts:9', text: 'the name says nothing' },
  ],
};
const CONFLICT: Note = { ...toEngineer, reason: 'conflict', files: ['lib/csv.ts'] };
const CI_FAILED: Note = { ...toEngineer, reason: 'ci-failed', checks: ['CI / test'], log: 'one test timed out' };
const CHANGES: Note = {
  ...toEngineer,
  from: 'tech-lead',
  reason: 'changes-requested',
  comments: [{ n: 2, author: 'ana', text: 'Use a tab', place: null, decided: 'the separator becomes a tab' }],
};
const NO_TEST = 'no-failing-test:';
const RENAME = '- R2 — a rename changes no behaviour';
const NOTHING_TO_FIX = 'nothing-to-fix: the test timed out by chance';
const SOLVED_CONFLICT = [COMMIT, NO_TEST, '- the whole round — only the conflict was solved', ...TEST_PASSED];
const DOCS_FROM_BOTH = { note: CONFLICT, changedByCardAndBase: ['README.md'] };
const UNTOUCHED = { note: CI_FAILED, changedFiles: [], committedFiles: [] };
const SENT_UP = ['outside-design:', '- README.md — the merge dropped a line of main'];
const DECIDED: RetryNote = {
  reason: 'decision',
  from: 'architect',
  to: 'engineer',
  about: { role: 'engineer', task: 1, round: 2 },
  why: 'the Engineer needs a file outside the design',
  answer: 'It is another card.',
  newCard: null,
};
const UNTOUCHED_REVIEW = { ...UNTOUCHED, note: TWO_FINDINGS };
const ON_SPLIT_TASK: Partial<HandoffFacts> = {
  retryNotes: [{ reason: 'task-split', to: 'engineer', about: { role: 'engineer', task: 1, round: 1 } }],
};
test('Engineer: without a design, a file that a fix needs can be sent up', () => {
  const read = engineer(SENT_UP, { ...UNTOUCHED_REVIEW, cardType: 'bug', designFiles: null });
  assert.ok('kind' in read, JSON.stringify(read));
});

const COMMENT_KEYS = 'commit, test-failed-before-code, no-failing-test, test-passed-after-code';
const FIX_KEYS = 'commit, test-failed-before-code, no-failing-test, test-passed-after-code, outside-design';

for (const [what, lines, changes] of [
  ['a reason for the whole round', [COMMIT, NO_TEST, '- the whole round — it was there', ...TEST_PASSED], {}],
  ['a failing test', [COMMIT, ...TEST_FAILED, ...TEST_PASSED], {}],
  ['a chore', [COMMIT, ...TEST_PASSED], { cardType: 'chore' }],
] satisfies [string, string[], Partial<HandoffFacts>][]) {
  test(`Engineer on a split task: ${what} is accepted`, () => {
    const read = engineer(lines, { ...ON_SPLIT_TASK, ...changes });
    assert.ok('kind' in read, JSON.stringify(read));
  });
}

for (const [what, lines, changes, reason] of [
  [
    'neither a failing test nor a reason',
    [COMMIT, ...TEST_PASSED],
    {},
    'no-failing-test: the whole round has no test and no reason',
  ],
  ['a file sent up', SENT_UP, {}, `unknown key outside-design; the keys are ${COMMENT_KEYS}`],
  [
    'a file outside the design',
    [COMMIT, ...TEST_FAILED, ...TEST_PASSED],
    { changedFiles: ['README.md'], changedByCardAndBase: ['README.md'] },
    'README.md is outside the design: ask the Architect',
  ],
] satisfies [string, string[], Partial<HandoffFacts>, string][]) {
  test(`Engineer on a split task: ${what} is refused`, () => {
    assertEngineerRefused(engineer(lines, { ...ON_SPLIT_TASK, ...changes }), reason);
  });
}

for (const [what, lines, changes] of [
  [
    'one finding with a failing test and one with a reason',
    [COMMIT, ...TEST_FAILED, NO_TEST, RENAME, ...TEST_PASSED],
    { note: TWO_FINDINGS },
  ],
  [
    'no failing test and a reason for every finding',
    [COMMIT, NO_TEST, '- R1 – only a comment changed', RENAME, ...TEST_PASSED],
    { note: TWO_FINDINGS },
  ],
  ['no failing test on a conflict and a reason for the whole round', SOLVED_CONFLICT, { note: CONFLICT }],
  [
    'a file outside the design that the card and main both changed',
    SOLVED_CONFLICT,
    { ...DOCS_FROM_BOTH, changedFiles: ['README.md', 'lib/csv.ts'] },
  ],
  [
    'a change that a comment asked for, with a failing test',
    [COMMIT, ...TEST_FAILED, ...TEST_PASSED],
    { note: CHANGES },
  ],
  [
    'a change that a comment asked for, with a reason for the whole round',
    [COMMIT, NO_TEST, '- the whole round — only a doc changed', ...TEST_PASSED],
    { note: CHANGES },
  ],
  ['a change that a comment asked for on a chore', [COMMIT, ...TEST_PASSED], { note: CHANGES, cardType: 'chore' }],
  ['nothing to fix after red CI, without commit or tests', [NOTHING_TO_FIX], UNTOUCHED],
  [
    'nothing to fix after a decision that made a new card',
    [NOTHING_TO_FIX],
    { ...UNTOUCHED_REVIEW, retryNotes: [{ ...DECIDED, newCard: 'Tidy the readme — it is out of date' }] },
  ],
  ['a file outside the design sent up, without commit or tests', SENT_UP, UNTOUCHED_REVIEW],
] satisfies [string, string[], Partial<HandoffFacts>][]) {
  test(`Engineer on a fix round: ${what} is accepted`, () => {
    const read = engineer(lines, changes);
    assert.ok('kind' in read, JSON.stringify(read));
  });
}

for (const [what, lines, changes, reason] of [
  [
    'a finding with no test and no reason',
    [COMMIT, NO_TEST, '- R1 — only a comment changed', ...TEST_PASSED],
    { note: TWO_FINDINGS },
    'no-failing-test: R2 has no test and no reason',
  ],
  [
    'a conflict with no test and no reason',
    [COMMIT, ...TEST_PASSED],
    { note: CONFLICT },
    'no-failing-test: the whole round has no test and no reason',
  ],
  [
    'a reason for a finding the note lacks',
    [COMMIT, ...TEST_FAILED, NO_TEST, '- R9 — a rename', ...TEST_PASSED],
    { note: TWO_FINDINGS },
    'no-failing-test: R9 is not in the note',
  ],
  [
    'a reason for the whole round, when the note has findings',
    [COMMIT, NO_TEST, '- the whole round — a rename', ...TEST_PASSED],
    { note: TWO_FINDINGS },
    'no-failing-test: expected "no-failing-test:" then "- <id> — <why>" lines: the whole round — a rename',
  ],
  [
    'a reason for one finding, when the note has none',
    [COMMIT, NO_TEST, '- R1 — a rename', ...TEST_PASSED],
    { note: CONFLICT },
    'no-failing-test: expected "no-failing-test:" then "- the whole round — <why>" lines: R1 — a rename',
  ],
  [
    'another file outside the design beside one that the card and main both changed',
    SOLVED_CONFLICT,
    { ...DOCS_FROM_BOTH, changedFiles: ['README.md', 'lib/other.ts'] },
    'lib/other.ts is outside the design: put it back, and give outside-design alone',
  ],
  [
    'a file sent up with a changed file',
    SENT_UP,
    { note: TWO_FINDINGS, changedFiles: ['lib/csv.ts'] },
    'outside-design: but lib/csv.ts changed: put it back',
  ],
  [
    'a file sent up beside a commit',
    [COMMIT, ...SENT_UP],
    UNTOUCHED_REVIEW,
    'outside-design: give it alone, without commit',
  ],
  [
    'a file sent up that the design names',
    ['outside-design:', '- ./lib/csv.ts — it is wrong'],
    UNTOUCHED_REVIEW,
    'outside-design: lib/csv.ts is in the design, so you may change it',
  ],
  [
    'a file sent up without a reason',
    ['outside-design:', '- README.md'],
    UNTOUCHED_REVIEW,
    'outside-design: expected "outside-design:" then "- <file> — <why>" lines: README.md',
  ],
  [
    'nothing to fix with a changed file',
    [NOTHING_TO_FIX],
    { ...UNTOUCHED, changedFiles: ['lib/a.ts'], committedFiles: ['lib/a.ts'] },
    'nothing-to-fix: but lib/a.ts changed',
  ],
  [
    'a fix after red CI without its commit',
    [NO_TEST, '- the whole round — a retry', ...TEST_PASSED],
    { note: CI_FAILED },
    'commit is missing, expected "commit: <sha>" or "commit:" then "- <sha>" lines, unless you give outside-design or nothing-to-fix',
  ],
  [
    'nothing to fix after a decision without a new card',
    [NOTHING_TO_FIX],
    { ...UNTOUCHED_REVIEW, retryNotes: [DECIDED] },
    `unknown key nothing-to-fix; the keys are ${FIX_KEYS}`,
  ],
  [
    'nothing to fix on a conflict',
    [NOTHING_TO_FIX],
    { ...UNTOUCHED, note: CONFLICT },
    `unknown key nothing-to-fix; the keys are ${FIX_KEYS}`,
  ],
  [
    'a change that a comment asked for, with no test and no reason',
    [COMMIT, ...TEST_PASSED],
    { note: CHANGES },
    'no-failing-test: the whole round has no test and no reason',
  ],
  [
    'a file outside the design for a comment',
    [COMMIT, ...TEST_FAILED, ...TEST_PASSED],
    { note: CHANGES, changedFiles: ['README.md', 'lib/csv.ts'] },
    'README.md is outside the design: ask the Architect',
  ],
  [
    'a file sent up for a comment',
    SENT_UP,
    { ...UNTOUCHED, note: CHANGES },
    `unknown key outside-design; the keys are ${COMMENT_KEYS}`,
  ],
  [
    'nothing to fix for a comment',
    [NOTHING_TO_FIX],
    { ...UNTOUCHED, note: CHANGES },
    `unknown key nothing-to-fix; the keys are ${COMMENT_KEYS}`,
  ],
  [
    'a failing test for a comment on a chore',
    [COMMIT, ...TEST_FAILED, ...TEST_PASSED],
    { note: CHANGES, cardType: 'chore' },
    'unknown key test-failed-before-code; the keys are commit, test-passed-after-code',
  ],
] satisfies [string, string[], Partial<HandoffFacts>, string][]) {
  test(`Engineer on a fix round: ${what} is refused`, () => {
    assertEngineerRefused(engineer(lines, changes), reason);
  });
}

const REASON_ON_A_FIRST_BUILD = [COMMIT, ...TEST_FAILED, NO_TEST, RENAME, ...TEST_PASSED];
const NOT_A_FIRST_BUILD_KEY =
  'unknown key no-failing-test; the keys are commit, test-failed-before-code, test-passed-after-code';

test('Engineer: a first build has no key for a test that cannot fail', () => {
  assertEngineerRefused(engineer(REASON_ON_A_FIRST_BUILD), NOT_A_FIRST_BUILD_KEY);
});

test('Engineer: a chore can send a file up on a fix round', () => {
  assert.equal('kind' in engineer(SENT_UP, { ...UNTOUCHED_REVIEW, cardType: 'chore' }), true);
});

test('Engineer: a first build cannot send a file up', () => {
  const read = engineer(SENT_UP, { changedFiles: [], committedFiles: [] });
  assertEngineerRefused(
    read,
    'unknown key outside-design; the keys are commit, test-failed-before-code, test-passed-after-code',
  );
});

test('Engineer: a second try after a refused report does not make a first build a fix round', () => {
  const secondTry: Partial<HandoffFacts> = {
    note: null,
    retryNotes: [{ reason: 'handoff-refused', to: 'engineer', about: toEngineer.about, why: 'no done line' }],
  };
  assertEngineerRefused(engineer(REASON_ON_A_FIRST_BUILD, secondTry), NOT_A_FIRST_BUILD_KEY);
});

const header = { from: 'reviewer', to: 'reviewer', about: { role: null, task: 1, round: 2 } } as const;

const RANGE = 'aaaaaaa..bbbbbbb';
const BLOCKING = '- blocking: R1 lib/csv.ts:3 the separator is hard-coded';

function review(lines: string[], note: Note | null = null): ReturnType<typeof readHandoff> {
  const start = startLines('reviewer', { about: 'task 1, round 1' });
  const reviewFacts: HandoffFacts = { ...facts, committedFiles: [], reviewRange: RANGE, note };
  return readHandoff('1.reviewer.r1.s1.md', handoff(...start, ...lines), reviewFacts);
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
  assertReviewRefused(read, 'findings: R1 is in lib/rows.ts, which the reviewed work does not change');
});

test('Reviewer: a finding location written with ./ matches the changed file', () => {
  const read = review([`diff: ${RANGE}`, 'verdict: blocking', 'findings:', '- blocking: R1 ./lib/csv.ts:3 wrong']);
  assert.equal('kind' in read, true);
});

test('Reviewer: previous missing an id from the note is refused', () => {
  const finding = { severity: 'blocking', location: 'lib/csv.ts:3', text: 'wrong' } as const;
  const note: Note = {
    ...header,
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

const NOTHING = 'docs: none — nothing user-facing changed';

function writer(
  lines: string[],
  changedFiles: string[],
  changes: Partial<HandoffFacts> = {},
): ReturnType<typeof readHandoff> {
  const text = handoff(...startLines('tech-writer'), ...lines);
  return readHandoff('card.tech-writer.r1.s1.md', text, {
    ...facts,
    changedFiles,
    committedFiles: changedFiles,
    ...changes,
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

test('Tech writer: changed source files are refused, without naming the docs beside them', () => {
  const read = writer([COMMIT, 'docs:', '- README.md'], ['README.md', 'src/cli.ts', 'src/csv.ts']);
  assertWriterRefused(
    read,
    'the Tech writer commits only doc files, which are *.md or under docs/ or examples/: undo your changes to src/cli.ts, src/csv.ts with a new commit, such as git revert <commit>, and never rewrite commits, as they may be on GitHub already',
  );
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

const DOCS_ONLY: Partial<HandoffFacts> = { cardType: 'chore', docsOnly: true, designFiles: null };
const NO_DOC_YET: Partial<HandoffFacts> = { ...DOCS_ONLY, mustChangeDocs: true };
const README_CHANGED = [COMMIT, 'docs:', '- README.md'];
const CODE_IS_WRONG = ['findings:', '- blocking: W1 lib/cli.ts:40 the --help text names no flag'];

test('Tech writer: on a docs-only Chore that has changed no doc, docs none is refused', () => {
  const refusal = 'docs: this card asks for a change in the docs, and none is made yet. Make it, or ask the user';
  assertWriterRefused(writer([NOTHING], [], NO_DOC_YET), refusal);
  assertWriterRefused(writer([NOTHING, 'findings:', '- minor: W1 a typo'], [], NO_DOC_YET), refusal);
  assertWriterRefused(writer([COMMIT, NOTHING], ['README.md'], NO_DOC_YET), refusal);
});

test('Tech writer: on a docs-only Chore, docs none is accepted beside a blocking finding, and once a doc has changed', () => {
  assert.equal('kind' in writer([NOTHING, ...CODE_IS_WRONG], [], NO_DOC_YET), true);
  assert.equal('kind' in writer([NOTHING], [], DOCS_ONLY), true);
  assert.equal('kind' in writer(README_CHANGED, ['README.md'], NO_DOC_YET), true);
});

const toWriter = { to: 'tech-writer', about: { role: null, task: 'card', round: 2 } } as const;
const foundIn = { severity: 'blocking', location: 'README.md:3', text: 'the step fails' } as const;

test("Tech writer: what the Check found is not the Tech writer's to answer", () => {
  const note: Note = { ...toWriter, from: 'check', reason: 'check-blocking', findings: [{ id: 'K1', ...foundIn }] };
  assert.equal('kind' in writer(README_CHANGED, ['README.md'], { ...DOCS_ONLY, note }), true);
  assertWriterRefused(
    writer([...README_CHANGED, 'previous:', '- K1 fixed'], ['README.md'], { ...DOCS_ONLY, note }),
    'unknown key previous; the keys are commit, docs, rewritten, findings',
  );
});

test('Tech writer: its own finding must be answered', () => {
  const findings = [{ id: 'W1', ...foundIn }] as const;
  const note: Note = { ...toWriter, from: 'tech-writer', reason: 'docs-blocking', findings: [...findings] };
  const inNextRound = { ...DOCS_ONLY, note };
  assert.equal('kind' in writer([...README_CHANGED, 'previous:', '- W1 fixed'], ['README.md'], inNextRound), true);
  assertWriterRefused(
    writer(README_CHANGED, ['README.md'], inNextRound),
    'previous is missing, expected "previous:" then "- <item>" lines',
  );
});

const TWO_COMMENTS: Note = {
  ...toWriter,
  from: 'user',
  reason: 'changes-requested',
  comments: [
    { n: 1, author: 'ana', text: 'Name the version', place: null, decided: null },
    { n: 2, author: 'ana', text: 'Why pnpm?', place: null, decided: null },
  ],
};
const ON_COMMENTS = { ...DOCS_ONLY, note: TWO_COMMENTS };
const onComments = (lines: string[], changedFiles: string[] = []) => writer(lines, changedFiles, ON_COMMENTS);
const answersTwo = (first: string, second = 'no change — the repo uses it') => [
  'comments:',
  `- P1 — ${first}`,
  `- P2 — ${second}`,
];

test('Tech writer: on a docs-only Chore it answers the comments of its note', () => {
  const read = onComments([...answersTwo('change — the version is named'), ...README_CHANGED], ['README.md']);
  assert.equal('kind' in read, true, JSON.stringify(read));
  for (const kind of ['no change', 'unclear']) {
    assert.equal('kind' in onComments([...answersTwo(`${kind} — it is there`), NOTHING]), true, kind);
  }
});

test('Tech writer: comments that need code are left out beside a blocking finding', () => {
  assert.equal('kind' in onComments([NOTHING, ...CODE_IS_WRONG]), true);
  assertWriterRefused(
    onComments([...answersTwo('no change — it is code'), NOTHING, ...CODE_IS_WRONG]),
    'comments: leave it out beside a blocking finding: temper asks the user first, and gives you the comments again',
  );
});

test('Tech writer: comments without an answer are refused, also beside a minor finding', () => {
  const missing =
    'comments is missing, expected "comments:" then "- <id> — change|no change|unclear — <one sentence>" lines';
  for (const findings of [['findings: none'], ['findings:', '- minor: W1 a typo']]) {
    assertWriterRefused(onComments([NOTHING, ...findings]), missing);
  }
  assertWriterRefused(onComments([NOTHING]), `${missing}, unless you give findings`);
  assertWriterRefused(onComments(['comments:', '- P1 — unclear — which one?', NOTHING]), 'comments: P2 has no answer');
});

test('Tech writer: a comment answered with change needs a changed doc', () => {
  assertWriterRefused(
    onComments([...answersTwo('change — it is named'), NOTHING]),
    'comments: P1 says change, but docs says that nothing changed',
  );
  assertWriterRefused(
    onComments([...answersTwo('no change — it is named', 'change — it is gone'), NOTHING]),
    'comments: P2 says change, but docs says that nothing changed',
  );
});

const ON_ONE_COMMENT: Partial<HandoffFacts> = {
  ...DOCS_ONLY,
  note: {
    ...toWriter,
    from: 'user',
    reason: 'changes-requested',
    comments: [
      { n: 1, author: 'junayed711', text: 'Please add an example with two words', place: null, decided: null },
    ],
  },
};
const EXAMPLE_COMMITTED = ['commit: fcfa666', 'docs:', '- README.md'];
const ALREADY_THERE =
  'comments: docs says that README.md changed in this round, so say change for the comment that it answers';

test('Tech writer: a doc changed in the round needs a comment answered with change', () => {
  const onComment = (answer: string) =>
    writer(['comments:', `- P1 — ${answer}`, ...EXAMPLE_COMMITTED], ['README.md'], ON_ONE_COMMENT);
  const itIsThere = 'the README usage block already has `npx greet "Ada Lovelace"` with quotes';
  assertWriterRefused(onComment(`no change — ${itIsThere}`), ALREADY_THERE);
  assertWriterRefused(onComment('unclear — which block do you mean?'), ALREADY_THERE);
  const corrected = onComment('change — the README usage block now has `npx greet "Ada Lovelace"`');
  assert.equal('kind' in corrected, true, JSON.stringify(corrected));
});

test('Tech writer: a doc that did not change is refused as such, also when no comment says change', () => {
  assertWriterRefused(
    onComments([...answersTwo('no change — it is named'), ...README_CHANGED]),
    'docs: README.md is not among the changed files',
  );
});

test('Tech writer: a doc may change for the card or after a code finding, though no comment asks for it', () => {
  for (const otherReason of [{ mustChangeDocs: true }, { isAfterCodeFinding: true }]) {
    const lines = [...answersTwo('no change — it is named'), ...README_CHANGED];
    const read = writer(lines, ['README.md'], { ...ON_COMMENTS, ...otherReason });
    assert.equal('kind' in read, true, JSON.stringify(read));
  }
});

test('Tech writer: an answer of the user to its refused reports lets no false "no change" through', () => {
  const answered: RetryNote = {
    ...toWriter,
    about: { role: 'tech-writer', task: 'card', round: 2 },
    reason: 'answered',
    from: 'user',
    questions: null,
    answer: 'Go on, and keep to what the card asks for.',
    notes: null,
  };
  const lines = ['comments:', '- P1 — no change — the example is there', ...EXAMPLE_COMMITTED];
  assertWriterRefused(writer(lines, ['README.md'], { ...ON_ONE_COMMENT, retryNotes: [answered] }), ALREADY_THERE);
});

test('Tech writer: without comments in its note, the key comments is unknown', () => {
  const lines = [...answersTwo('change — it is named'), ...README_CHANGED];
  assertWriterRefused(
    writer(lines, ['README.md'], DOCS_ONLY),
    'unknown key comments; the keys are commit, docs, rewritten, findings',
  );
});

test('Engineer: a fix on a task that the plan gives no tests gives a reason for each finding, and no failing test', () => {
  const inFix = { ...WITHOUT_TESTS, note: TWO_FINDINGS };
  const reasons = [
    'no-failing-test:',
    ...findingIdsOf(TWO_FINDINGS).map((id) => `- ${id} — it only changes the setup`),
  ];
  const withoutReasons = engineer([COMMIT, ...TEST_PASSED], inFix);
  assert.match('refused' in withoutReasons ? withoutReasons.refused : '', /no test and no reason/);
  assert.equal('kind' in engineer([COMMIT, ...reasons, ...TEST_PASSED], inFix), true);
  const withFailingTest = engineer([COMMIT, ...TEST_FAILED, ...TEST_PASSED], inFix);
  assert.match('refused' in withFailingTest ? withFailingTest.refused : '', /unknown key test-failed-before-code/);
});

const docsNote = (...criteria: DocsCriterion[]): Partial<HandoffFacts> => ({
  retryNotes: [
    { reason: 'docs-criteria', to: 'tech-writer', about: { role: 'tech-writer', task: 'card', round: 1 }, criteria },
  ],
});
const C3: DocsCriterion = { id: 'C3', file: 'README.md', what: 'explain the export' };
const WITH_C3 = docsNote(C3);
const MET = '- C3 — README.md — the Export section shows it';
const MINOR = ['findings:', '- minor: W1 a typo'];
const NO_LINE = 'C3 has no line: say where in the docs it is met';

for (const [what, lines, given] of [
  ['with a changed doc', ['criteria:', MET, ...README_CHANGED], WITH_C3],
  ['that the docs met already', ['criteria:', MET, NOTHING], WITH_C3],
  ['written with ./', ['criteria:', '- C3 — ./README.md — the Export section', NOTHING], WITH_C3],
  ['in another doc than the plan names', ['criteria:', '- C3 — docs/export.md — all of it', NOTHING], WITH_C3],
  ['once for two files', ['criteria:', MET, NOTHING], docsNote(C3, { ...C3, file: 'CHANGELOG.md' })],
  ['beside a minor finding', ['criteria:', MET, NOTHING, ...MINOR], WITH_C3],
] satisfies [string, string[], Partial<HandoffFacts>][]) {
  test(`Tech writer: a criterion of theirs is answered ${what}`, () => {
    const read = writer(lines, lines.includes(NOTHING) ? [] : ['README.md'], given);
    assert.equal('kind' in read, true, JSON.stringify(read));
  });
}

for (const [what, lines, reason, given] of [
  [
    'left out without any finding',
    [NOTHING],
    'criteria is missing, expected "criteria:" then "- <criterion> — <doc file> — <what>" lines, for C3 and C4, unless you give findings',
    docsNote(C3, { ...C3, file: 'CHANGELOG.md' }, { ...C3, id: 'C4' }),
  ],
  ['left out beside a minor finding', [NOTHING, ...MINOR], `criteria: ${NO_LINE}`],
  [
    'left out while another is answered',
    ['criteria:', MET.replace('C3', 'C4'), NOTHING],
    `criteria: ${NO_LINE}`,
    docsNote(C3, { ...C3, id: 'C4' }),
  ],
  [
    'left out together with another',
    [NOTHING, 'findings: none'],
    `criteria: ${NO_LINE}; ${NO_LINE.replace('C3', 'C4')}`,
    docsNote(C3, { ...C3, file: 'CHANGELOG.md' }, { ...C3, id: 'C4' }),
  ],
  [
    'that is not theirs',
    ['criteria:', MET, '- C1 — README.md — it is there', NOTHING],
    'criteria: C1 is not one of the criteria given to you',
  ],
  [
    'in a file that is no doc',
    ['criteria:', '- C3 — src/a.ts — a comment', NOTHING],
    'criteria: src/a.ts is not a doc',
  ],
  [
    'in a file with markup',
    ['criteria:', '- C3 — `README.md` — the Export section', NOTHING],
    'criteria: C3 takes a plain path, not markup',
  ],
  [
    'in two files on one line',
    ['criteria:', '- C3 — README.md, CHANGELOG.md — the export', NOTHING],
    'criteria: C3 takes one path without spaces, and a line of its own for each file',
  ],
  [
    'without what meets it',
    ['criteria:', '- C3 — README.md', NOTHING],
    'criteria: expected "criteria:" then "- <criterion> — <doc file> — <what>" lines: C3 — README.md',
  ],
  [
    'in a list, though the card gives them none',
    ['criteria:', MET, NOTHING],
    'unknown key criteria; the keys are commit, docs, rewritten, findings',
    {},
  ],
] satisfies [string, string[], string, Partial<HandoffFacts>?][]) {
  test(`Tech writer: a criterion ${what} is refused`, () => {
    assertWriterRefused(writer(lines, [], given ?? WITH_C3), reason);
  });
}

test('Tech writer: a criterion may be left out beside a blocking finding, but not given with a wrong file', () => {
  assert.equal('kind' in writer([NOTHING, ...CODE_IS_WRONG], [], WITH_C3), true);
  assertWriterRefused(
    writer(['criteria:', '- C3 — src/a.ts — a comment', NOTHING, ...CODE_IS_WRONG], [], WITH_C3),
    'criteria: src/a.ts is not a doc',
  );
});

test('Tech writer: a fix round answers the criteria again', () => {
  const note: Note = {
    ...toWriter,
    from: 'tech-writer',
    reason: 'docs-blocking',
    findings: [{ id: 'W1', ...foundIn }],
  };
  const inFix = { ...WITH_C3, note };
  const fixed = ['previous:', '- W1 fixed'];
  assert.equal('kind' in writer(['criteria:', MET, ...README_CHANGED, ...fixed], ['README.md'], inFix), true);
  const read = writer([...README_CHANGED, ...fixed], ['README.md'], inFix);
  assert.match('refused' in read ? read.refused : '', /criteria is missing/);
});
