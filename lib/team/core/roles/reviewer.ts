import type { DoneHandoff, Finding, HandoffFacts, KeyRule, RoleSpec } from '../types.ts';

const KEYS: readonly KeyRule[] = [
  { key: 'diff', shape: 'value', required: true },
  { key: 'verdict', shape: 'value', required: true, choices: ['clean', 'blocking'] },
];

const LINE_NUMBER = /:\d+$/;

function diffProblem({ fields }: DoneHandoff, { reviewRange }: HandoffFacts): string | null {
  if (fields.diff === reviewRange) return null;
  return `diff: ${String(fields.diff)} is not the range to review, ${String(reviewRange)}`;
}

function verdictProblem({ fields }: DoneHandoff, blocking: readonly Finding[]): string | null {
  if (fields.verdict === 'blocking') return blocking.length > 0 ? null : 'verdict: blocking needs at least one blocking finding';
  return blocking.length === 0 ? null : `verdict: clean has no blocking findings, but ${blocking[0].id} is blocking`;
}

function locationProblem(blocking: readonly Finding[], changedFiles: readonly string[]): string | null {
  for (const { id, location } of blocking) {
    const file = String(location).replace(LINE_NUMBER, '');
    if (!changedFiles.includes(file)) return `findings: ${id} is in ${file}, which the reviewed range does not change`;
  }
  return null;
}

function check(handoff: DoneHandoff, facts: HandoffFacts): string | null {
  const blocking = handoff.findings.filter(({ severity }) => severity === 'blocking');
  return diffProblem(handoff, facts) ?? verdictProblem(handoff, blocking) ?? locationProblem(blocking, facts.changedFiles);
}

const storyFacts: HandoffFacts = {
  cardType: 'story',
  criteria: ['C1', 'C2'],
  note: null,
  designFiles: ['lib/export/csv.ts', 'lib/export/rows.ts', 'test/export-csv.test.ts'],
  changedFiles: ['lib/export/csv.ts', 'test/export-csv.test.ts'],
  reviewRange: '9b2e0d1..4f1c2ab',
  gates: ['pnpm typecheck', 'pnpm lint', 'pnpm test'],
};

const blockingReview = [
  'diff: 9b2e0d1..4f1c2ab',
  'verdict: blocking',
  'findings:',
  '- blocking: R1 lib/export/csv.ts:12 a field with a comma is not quoted',
  '- minor: R2 the test name does not say what it checks',
  'done',
  '',
].join('\n');

export const reviewer: RoleSpec = {
  role: 'reviewer',
  skills: ['temper:review-checklist', 'temper:stack-skills'],
  findingPrefix: 'R',
  keys: () => KEYS,
  check,
  examples: [{ text: blockingReview, facts: storyFacts }],
};
