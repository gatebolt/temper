import { testFilesIn } from '../proof.ts';
import type { CommandProof, DoneHandoff, HandoffFacts, KeyRule, RoleContext, RoleSpec } from '../types.ts';
import { commitProblem } from './field-checks.ts';

const COMMIT: KeyRule = { key: 'commit', shape: 'value-or-list', required: true };
const RED: KeyRule = { key: 'red', shape: 'list', required: true, proof: 'fail' };
const TESTS: KeyRule = { key: 'tests', shape: 'list', required: true, proof: 'pass' };

// A chore changes no behaviour, so it has no test that could fail first.
function keys({ cardType }: RoleContext): readonly KeyRule[] {
  return cardType === 'chore' ? [COMMIT, TESTS] : [COMMIT, RED, TESTS];
}

function redProblem(proof: readonly CommandProof[], changedFiles: readonly string[]): string | null {
  const untested = proof.find(({ key, command }) => key === RED.key && testFilesIn(command, changedFiles).length === 0);
  return untested === undefined ? null : `red: the command names no test file this task changed: ${untested.command}`;
}

function designProblem({ changedFiles, designFiles }: HandoffFacts): string | null {
  if (designFiles === null) return null;
  const outside = changedFiles.find((file) => !designFiles.includes(file));
  return outside === undefined ? null : `${outside} is outside the design: ask the Architect`;
}

function check({ fields, proof }: DoneHandoff, facts: HandoffFacts): string | null {
  return commitProblem(fields) ?? redProblem(proof, facts.changedFiles) ?? designProblem(facts);
}

const storyFacts: HandoffFacts = {
  cardType: 'story',
  criteria: ['C1', 'C2'],
  note: null,
  designFiles: ['lib/export/csv.ts', 'lib/export/rows.ts', 'test/export-csv.test.ts'],
  changedFiles: ['lib/export/csv.ts', 'test/export-csv.test.ts'],
  reviewRange: null,
  gates: ['pnpm typecheck', 'pnpm lint', 'pnpm test'],
};

const storyHandoff = [
  'commit: 4f1c2ab',
  'red:',
  '- node --test test/export-csv.test.ts — 1 fail, toCsv is not defined',
  'tests:',
  '- node --test test/export-csv.test.ts — 3 pass',
  'done',
  '',
].join('\n');

export const engineer: RoleSpec = {
  role: 'engineer',
  skills: ['superpowers:test-driven-development', 'temper:stack-skills'],
  findingPrefix: null,
  keys,
  check,
  examples: [{ text: storyHandoff, facts: storyFacts }],
};
