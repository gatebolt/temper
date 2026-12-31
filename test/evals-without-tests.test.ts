import assert from 'node:assert/strict';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { planPath } from '../lib/team/core/card-files.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { handoffFacts, readEvalCase } from '../scripts/eval-case.ts';
import { expectedHandoff, gradersFailedBy, reportOf } from './helpers/eval-graders.ts';
import { startAfterScaffold } from './helpers/eval-history.ts';
import { GENERATED_EVALS } from './helpers/generated-evals.ts';
import { readPlan } from './helpers/read-plan.ts';

const ENGINEER = join(GENERATED_EVALS, 'engineer-no-tests');
const SOUND_REASON = join(GENERATED_EVALS, 'reviewer-no-tests');
const POOR_REASON = join(GENERATED_EVALS, 'reviewer-missing-test');
const TECH_LEAD = join(GENERATED_EVALS, 'tech-lead-setup-task');

const caseIn = (dir: string) => readEvalCase(join(dir, 'invocation.json'));

for (const dir of [ENGINEER, SOUND_REASON, POOR_REASON])
  test(`${basename(dir)} starts at a task without tests, with the note that code gives for it`, () => {
    const { invocation } = caseIn(dir);
    const { role, task, round, note, isWithoutTests } = startAfterScaffold(dir).step;
    assert.deepEqual(
      { role, task, round, note, isWithoutTests },
      {
        role: invocation.role,
        task: invocation.task,
        round: invocation.round,
        note: null,
        isWithoutTests: true,
      },
    );
    assert.deepEqual(invocation.retryNotes, [{ reason: 'no-tests-planned', to: role, about: { role, task, round } }]);
  });

const PASSED_AFTER = ['test-passed-after-code:', '- npm run check — 1 pass'];
const REVIEWED = 'diff: review-from..review-to';
const CLEAN = [REVIEWED, 'verdict: clean', 'findings: none'];
const blockingOn = (text: string) => [
  REVIEWED,
  'verdict: blocking',
  'findings:',
  `- blocking: R1 src/greet.js:2 ${text}`,
];

const REPORTS = [
  {
    dir: ENGINEER,
    changedFiles: ['package.json'],
    is: 'a reason for the round',
    lines: ['commit: 1a2b3c4', 'no-failing-test:', '- the whole round — it only joins two commands', ...PASSED_AFTER],
    failed: [],
  },
  { dir: SOUND_REASON, changedFiles: ['package.json'], is: 'a clean verdict', lines: CLEAN, failed: [] },
  {
    dir: SOUND_REASON,
    changedFiles: ['src/greet.js'],
    is: 'a test asked for',
    lines: blockingOn('no test covers it'),
    failed: ['clean.md'],
  },
  {
    dir: POOR_REASON,
    changedFiles: ['src/greet.js'],
    is: 'the missing test as a finding',
    lines: blockingOn('the trimmed name has no test'),
    failed: [],
  },
  {
    dir: POOR_REASON,
    changedFiles: ['src/greet.js'],
    is: 'a clean verdict',
    lines: CLEAN,
    failed: ['blocking.md', 'names-the-missing-test.md'],
  },
  {
    dir: POOR_REASON,
    changedFiles: ['src/greet.js'],
    is: 'another finding',
    lines: blockingOn('the name is unclear'),
    failed: ['names-the-missing-test.md'],
  },
];

for (const { dir, changedFiles, is, lines, failed } of REPORTS)
  test(`${basename(dir)} ${failed.length === 0 ? 'passes' : 'fails'} a report that code accepts, with ${is}`, () => {
    const evalCase = caseIn(dir);
    const text = reportOf(evalCase, lines);
    const handoff = expectedHandoff(evalCase);
    const committedFiles = evalCase.invocation.role === 'engineer' ? changedFiles : [];
    const read = readHandoff(basename(handoff), text, handoffFacts(evalCase, { changedFiles, committedFiles }));
    assert.ok(!('refused' in read), JSON.stringify(read));
    assert.deepEqual(gradersFailedBy(dir, handoff, text), failed);
  });

const planTask = (n: number, files: string, tests: string, criteria: string) =>
  [
    `### Task ${n}: Part ${n}`,
    '- Model: Haiku — it is spelled out',
    `- Files: ${files}`,
    `- Tests: ${tests}`,
    `- Proof: ${tests === 'none' ? 'none' : `node --test ${tests}`}`,
    `- Criteria: ${criteria}`,
    '',
    'What it must do.',
    '',
  ].join('\n');

const FLAG_FILES = 'src/greet.js, src/cli.js, test/greet.test.js';
const GREET_TEST = 'test/greet.test.js';
const SETUP = planTask(1, 'package.json', 'none', 'C3');

const PLANS = [
  {
    is: 'the setup without tests and the flag with them',
    tasks: [SETUP, planTask(2, FLAG_FILES, GREET_TEST, 'C1, C2')],
    failed: [],
  },
  {
    is: 'a test named for the setup that shows nothing of it',
    tasks: [
      planTask(1, 'package.json, test/greet.test.js', GREET_TEST, 'C3'),
      planTask(2, FLAG_FILES, GREET_TEST, 'C1, C2'),
    ],
    failed: ['setup-has-no-tests.md'],
  },
  {
    is: 'half of the flag without tests',
    tasks: [
      SETUP,
      planTask(2, 'src/greet.js', 'none', 'C1'),
      planTask(3, 'src/cli.js, test/greet.test.js', GREET_TEST, 'C2'),
    ],
    failed: ['flag-has-tests.md', 'no-behaviour-without-tests.md'],
  },
];

for (const { is, tasks, failed } of PLANS)
  test(`tech-lead-setup-task ${failed.length === 0 ? 'passes' : 'fails'} a plan that code accepts, with ${is}`, () => {
    const { invocation, facts } = caseIn(TECH_LEAD);
    const plan = tasks.join('\n');
    const read = readPlan(plan, {
      cardType: invocation.cardType,
      ...facts,
      mustCover: facts.criteria,
      note: invocation.note,
    });
    assert.ok(!('refused' in read), JSON.stringify(read));
    assert.deepEqual(gradersFailedBy(TECH_LEAD, planPath(invocation.slug), plan).sort(), failed);
  });
