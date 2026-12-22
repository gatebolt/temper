import type { Note } from '../note.ts';
import { testFilesIn } from '../proof.ts';
import type { CommandProof, DoneHandoff, HandoffFacts, KeyRule, RoleContext, RoleSpec } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';
import { COMMIT, commitProblem } from './field-checks.ts';

export const RED_TEST_FILE = 'test file this task changes';

export const RED: KeyRule = { key: 'red', shape: 'list', required: true, proof: 'fail' };
const TESTS: KeyRule = { key: 'tests', shape: 'list', required: true, proof: 'pass' };

// A chore changes no behaviour, so it has no test that could fail first.
function keys({ cardType }: RoleContext): readonly KeyRule[] {
  return cardType === 'chore' ? [COMMIT, TESTS] : [COMMIT, RED, TESTS];
}

function redProblem(proof: readonly CommandProof[], changedFiles: readonly string[]): string | null {
  const untested = proof.find(({ key, command }) => key === RED.key && testFilesIn(command, changedFiles).length === 0);
  return untested === undefined ? null : `${RED.key}: the command names no ${RED_TEST_FILE}: ${untested.command}`;
}

function designProblem({ changedFiles, designFiles }: HandoffFacts): string | null {
  if (designFiles === null) return null;
  const outside = changedFiles.find((file) => !designFiles.includes(file));
  return outside === undefined ? null : `${outside} is outside the design: ask the Architect`;
}

function check({ fields, proof }: DoneHandoff, facts: HandoffFacts): string | null {
  return commitProblem(fields) ?? redProblem(proof, facts.changedFiles) ?? designProblem(facts);
}

const storyHandoff = [
  'commit: 4f1c2ab',
  'red:',
  '- node --test test/export-csv.test.ts — 1 fail, toCsv is not defined',
  'tests:',
  '- node --test test/export-csv.test.ts — 3 pass',
  'done',
  '',
].join('\n');

const choreHandoff = ['commit: 2d8e4a1', 'tests:', '- node --test test/export-csv.test.ts — 3 pass', 'done', ''].join(
  '\n',
);

const fixHandoff = [
  'commit: 7a3c9e2',
  'red:',
  '- node --test test/export-csv.test.ts — 1 fail, a field with a comma split into two columns',
  'tests:',
  '- node --test test/export-csv.test.ts — 4 pass',
  'done',
  '',
].join('\n');

const reviewNote: Note = {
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
  check,
  examples: [
    { text: storyHandoff, facts: STORY_FACTS },
    { text: choreHandoff, facts: { ...STORY_FACTS, cardType: 'chore' } },
    { text: fixHandoff, facts: { ...STORY_FACTS, note: reviewNote } },
  ],
};
