import { fileOfLocation } from '../line-format.ts';
import type { BlockingFinding, DoneHandoff, HandoffFacts, KeyRule, RoleSpec } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';
import { blockingIn, VERDICT, verdictProblem } from './field-checks.ts';

const KEYS: readonly KeyRule[] = [{ key: 'diff', shape: 'value', required: true }, VERDICT];

function diffProblem({ fields }: DoneHandoff, { reviewRange }: HandoffFacts): string | null {
  if (fields.diff === reviewRange) return null;
  return `diff: ${String(fields.diff)} is not the range to review, ${String(reviewRange)}`;
}

function locationProblem(blocking: readonly BlockingFinding[], changedFiles: readonly string[]): string | null {
  for (const { id, location } of blocking) {
    const file = fileOfLocation(location);
    if (!changedFiles.includes(file)) return `findings: ${id} is in ${file}, which the reviewed range does not change`;
  }
  return null;
}

function validate(handoff: DoneHandoff, facts: HandoffFacts): string | null {
  const blocking = blockingIn(handoff.findings);
  return (
    diffProblem(handoff, facts) ??
    verdictProblem(handoff.fields, blocking) ??
    locationProblem(blocking, facts.changedFiles)
  );
}

const reviewFacts: HandoffFacts = { ...STORY_FACTS, committedFiles: [], reviewRange: '9b2e0d1..4f1c2ab' };

const blockingReview = [
  'from: reviewer',
  'to: watcher',
  'about: task 1, round 1',
  'summary: The export does not quote a comma, so the task needs a fix.',
  'diff: 9b2e0d1..4f1c2ab',
  'verdict: blocking',
  'findings:',
  '- blocking: R1 lib/export/csv.ts:12 a field with a comma is not quoted',
  '- minor: R2 the test name does not say what it checks',
  'done',
  '',
].join('\n');

const secondRound = [
  'from: reviewer',
  'to: watcher',
  'about: task 1, round 2',
  'summary: The comma is quoted now; only the vague test name is left.',
  'diff: 4f1c2ab..7a3c9e2',
  'verdict: clean',
  'previous:',
  '- R1 fixed',
  '- R2 still — the test name does not say what it checks',
  'findings:',
  '- minor: R2 the test name does not say what it checks',
  'done',
  '',
].join('\n');

const secondRoundFacts: HandoffFacts = {
  ...STORY_FACTS,
  committedFiles: [],
  reviewRange: '4f1c2ab..7a3c9e2',
  note: {
    from: 'reviewer',
    to: 'reviewer',
    about: { role: null, task: 1, round: 2 },
    reason: 'review-blocking',
    task: 1,
    round: 1,
    findings: [
      { id: 'R1', severity: 'blocking', location: 'lib/export/csv.ts:12', text: 'a field with a comma is not quoted' },
      { id: 'R2', severity: 'minor', location: null, text: 'the test name does not say what it checks' },
    ],
  },
};

export const reviewer: RoleSpec = {
  role: 'reviewer',
  skills: ['temper:review-checklist', 'temper:stack-skills'],
  findingPrefix: 'R',
  keys: () => KEYS,
  validate,
  examples: [
    { text: blockingReview, facts: reviewFacts, task: 1, round: 1 },
    { text: secondRound, facts: secondRoundFacts, task: 1, round: 2 },
  ],
};
