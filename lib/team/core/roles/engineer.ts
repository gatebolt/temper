import { fileOutsideDesign } from '../design.ts';
import { testFilesIn } from '../proof.ts';
import type { CommandProof, DoneHandoff, HandoffFacts, KeyRule, Note, RoleContext, RoleSpec } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';
import { COMMIT } from './field-checks.ts';

export const CHANGED_TEST_FILE_WORDING = 'test file this task changes';

export const TEST_FAILED: KeyRule = {
  key: 'test-failed-before-code',
  meaning: 'this test was run before the code was written, and it failed',
  shape: 'list',
  required: true,
  proof: 'fail',
};
const TEST_PASSED: KeyRule = {
  key: 'test-passed-after-code',
  meaning: 'this test was run after the code was written, and it passed',
  shape: 'list',
  required: true,
  proof: 'pass',
};

// A chore changes no behaviour, so it has no test that could fail first.
function keys({ cardType }: RoleContext): readonly KeyRule[] {
  return cardType === 'chore' ? [COMMIT, TEST_PASSED] : [COMMIT, TEST_FAILED, TEST_PASSED];
}

function failedTestProblem(proof: readonly CommandProof[], changedFiles: readonly string[]): string | null {
  const untested = proof.find(
    ({ key, command }) => key === TEST_FAILED.key && testFilesIn(command, changedFiles).length === 0,
  );
  return untested === undefined
    ? null
    : `${TEST_FAILED.key}: the command names no ${CHANGED_TEST_FILE_WORDING}: ${untested.command}`;
}

function designProblem({ changedFiles, designFiles }: HandoffFacts): string | null {
  const outside = fileOutsideDesign(changedFiles, designFiles);
  return outside === undefined ? null : `${outside} is outside the design: ask the Architect`;
}

function validate({ proof }: DoneHandoff, facts: HandoffFacts): string | null {
  return failedTestProblem(proof, facts.changedFiles) ?? designProblem(facts);
}

const storyHandoff = [
  'from: engineer',
  'to: watcher',
  'about: task 1, round 1',
  'summary: Added toCsv for the export, and its three tests pass.',
  'commit: 4f1c2ab',
  'test-failed-before-code:',
  '- node --test test/export-csv.test.ts — 1 fail, toCsv is not defined',
  'test-passed-after-code:',
  '- node --test test/export-csv.test.ts — 3 pass',
  'done',
  '',
].join('\n');

const choreHandoff = [
  'from: engineer',
  'to: watcher',
  'about: task 1, round 1',
  'summary: Tidied the export code without changing what it does, and its tests still pass.',
  'commit: 2d8e4a1',
  'test-passed-after-code:',
  '- node --test test/export-csv.test.ts — 3 pass',
  'done',
  '',
].join('\n');

const fixHandoff = [
  'from: engineer',
  'to: watcher',
  'about: task 1, round 2',
  'summary: A field with a comma is now quoted, which fixes R1, and the tests pass.',
  'commit: 7a3c9e2',
  'test-failed-before-code:',
  '- node --test test/export-csv.test.ts — 1 fail, a field with a comma split into two columns',
  'test-passed-after-code:',
  '- node --test test/export-csv.test.ts — 4 pass',
  'done',
  '',
].join('\n');

const reviewNote: Note = {
  from: 'reviewer',
  to: 'engineer',
  about: { role: 'engineer', task: 1, round: 2 },
  reason: 'review-blocking',
  task: 1,
  round: 1,
  findings: [{ id: 'R1', severity: 'blocking', location: 'lib/export/csv.ts:12', text: 'a comma is not quoted' }],
};

export const engineer: RoleSpec = {
  role: 'engineer',
  skills: ['superpowers:test-driven-development', 'temper:stack-skills'],
  findingPrefix: null,
  keys,
  validate,
  examples: [
    { task: 1, round: 1, text: storyHandoff, facts: STORY_FACTS },
    { task: 1, round: 1, text: choreHandoff, facts: { ...STORY_FACTS, cardType: 'chore' } },
    { task: 1, round: 2, text: fixHandoff, facts: { ...STORY_FACTS, note: reviewNote } },
  ],
};
