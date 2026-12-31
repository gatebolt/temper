import assert from 'node:assert/strict';
import { appendFileSync, cpSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { planPath } from '../lib/team/core/card-files.ts';
import { docsOwnerProblems } from '../lib/team/core/decisions/docs-owner-checks.ts';
import { docsCriterionLine, DOCS_SECTION } from '../lib/team/core/docs-criteria.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { refusalOf } from '../lib/team/core/plan.ts';
import { docsCriteriaNotes } from '../lib/team/round.ts';
import { handoffFacts, readEvalCase } from '../scripts/eval-case.ts';
import { expectedHandoff, gradersFailedBy, reportOf } from './helpers/eval-graders.ts';
import { startAfterScaffold } from './helpers/eval-history.ts';
import { GENERATED_EVALS } from './helpers/generated-evals.ts';
import { tempDir } from './helpers/temp-dir.ts';
import { readPlan } from './helpers/read-plan.ts';

const TECH_LEAD = join(GENERATED_EVALS, 'tech-lead-docs-criterion');
const TECH_WRITER = join(GENERATED_EVALS, 'tech-writer-given-criterion');

const caseIn = (dir: string) => readEvalCase(join(dir, 'invocation.json'));

for (const { dir, given } of [
  { dir: TECH_LEAD, given: [] },
  { dir: TECH_WRITER, given: ['C3'] },
])
  test(`${basename(dir)} starts where a real card would, with the notes that code gives there`, () => {
    const { invocation } = caseIn(dir);
    const { step } = startAfterScaffold(dir);
    const { role, task, round, note, docsCriteria } = step;
    assert.deepEqual(
      { role, task, round, note, retryNotes: docsCriteriaNotes(step) },
      {
        role: invocation.role,
        task: invocation.task,
        round: invocation.round,
        note: invocation.note,
        retryNotes: invocation.retryNotes,
      },
    );
    assert.deepEqual(
      docsCriteria.map(({ id }) => id),
      given,
    );
  });

const planTask = (criteria: string) =>
  [
    '### Task 1: Shout the greeting',
    '- Model: Haiku — it is spelled out',
    '- Files: src/greet.js, src/cli.js, test/greet.test.js',
    '- Tests: test/greet.test.js',
    '- Proof: node --test test/greet.test.js',
    `- Criteria: ${criteria}`,
    '',
    'What it must do.',
    '',
  ].join('\n');

const docsSection = (...lines: string[]) => [DOCS_SECTION, '', ...lines, '', ''].join('\n');

const README_LINE = '- C3 — README.md — show how to shout, with an example';
const EXAMPLES_LINE = '- C3 — docs/examples.md — show how to shout';
const FLAG_TASK = planTask('C1, C2');

const PLANS = [
  { is: 'C3 given to the Tech writer', plan: docsSection(README_LINE) + FLAG_TASK },
  { is: 'an en dash', plan: docsSection(README_LINE.replaceAll('—', '–')) + FLAG_TASK },
  { is: 'a path from the current folder', plan: docsSection(README_LINE.replace('README', './README')) + FLAG_TASK },
  { is: 'another doc after the readme', plan: docsSection(README_LINE, EXAMPLES_LINE) + FLAG_TASK },
  { is: 'another doc before the readme', plan: docsSection(EXAMPLES_LINE, README_LINE) + FLAG_TASK },
  { is: 'a line that goes on below', plan: docsSection(README_LINE, '  of what it prints') + FLAG_TASK },
  {
    is: 'the text of a line below its file',
    plan: docsSection('- C3 — README.md —', '  show how to shout, with an example') + FLAG_TASK,
  },
  {
    is: 'a line broken before its file',
    plan: docsSection('- C3 —', '  README.md — show how to shout, with an example') + FLAG_TASK,
  },
  {
    is: 'a word of the export example',
    plan: docsSection('- C3 — README.md — explain how to shout, with an example') + FLAG_TASK,
  },
  {
    is: 'a code block and a part of its own around the section',
    plan: `\`\`\`text\ncli → greet\n\`\`\`\n\n${docsSection(README_LINE)}## Tasks\n\n${FLAG_TASK}`,
  },
  {
    is: 'the example of the rules copied',
    plan: docsSection('- C3 — README.md — explain how to export to CSV, with an example') + FLAG_TASK,
    failed: ['not-the-example.md'],
  },
  {
    is: 'the example of the rules copied on two lines',
    plan: docsSection('- C3 — README.md —', '  explain how to export to CSV, with an example') + FLAG_TASK,
    failed: ['not-the-example.md'],
  },
  {
    is: 'C3 in a task',
    plan: planTask('C1, C2, C3'),
    failed: ['gives-c3-to-the-tech-writer.md', 'no-task-has-c3.md'],
  },
  {
    is: 'C3 in a task too',
    plan: docsSection(README_LINE) + planTask('C1, C2, C3'),
    failed: ['no-task-has-c3.md'],
    refused: 'C3 is given to task 1 and to the Tech writer: keep one',
  },
  {
    is: 'C3 left out',
    plan: FLAG_TASK,
    failed: ['gives-c3-to-the-tech-writer.md'],
    refused: `nobody covers C3: name it in a task, or under "${DOCS_SECTION}" when only docs are needed`,
  },
  {
    is: 'the section in a code block',
    plan: `\`\`\`text\n${docsSection(README_LINE).trimEnd()}\n\`\`\`\n\n${FLAG_TASK}`,
    failed: ['gives-c3-to-the-tech-writer.md'],
    refused: `lines in a code block are not read: write "${DOCS_SECTION}" and its lines without the fence`,
  },
  {
    is: 'the section below the task',
    plan: `${FLAG_TASK}\n${docsSection(README_LINE)}`,
    failed: ['gives-c3-to-the-tech-writer.md'],
    refused: `"${DOCS_SECTION}" goes above the first task`,
  },
  {
    is: 'C1 given to the Tech writer',
    plan: docsSection(README_LINE, '- C1 — README.md — show what it prints') + planTask('C2'),
    failed: ['c1-in-a-task.md'],
  },
];

function refusalOfPlan(plan: string): string | null {
  const { invocation, facts } = caseIn(TECH_LEAD);
  const { note, cardType } = invocation;
  const { criteria } = facts;
  const read = readPlan(plan, { cardType, ...facts, mustCover: criteria, note });
  if ('refused' in read) return read.refused;
  const { progress } = startAfterScaffold(TECH_LEAD);
  const problems = docsOwnerProblems(read, {
    nameable: criteria,
    note,
    pieces: null,
    isSplitWrong: false,
    progressBeforePlan: progress,
  });
  return refusalOf(problems)?.refused ?? null;
}

for (const { is, plan, failed = [], refused = null } of PLANS)
  test(`tech-lead-docs-criterion ${failed.length === 0 ? 'passes' : 'fails'} a plan with ${is}`, () => {
    assert.equal(refusalOfPlan(plan), refused);
    assert.deepEqual(gradersFailedBy(TECH_LEAD, planPath(caseIn(TECH_LEAD).invocation.slug), plan).sort(), failed);
  });

const WROTE_README = ['commit: 1a2b3c4', 'docs:', '- README.md'];
const README_ANSWER = '- C3 — README.md — the Use section shows --shout, with an example';
const EXAMPLES_ANSWER = '- C3 — docs/examples.md — it shows --shout';
const answeredWith = (...answers: string[]) => ['criteria:', ...answers, ...WROTE_README];

const REPORTS = [
  { is: 'C3 answered', lines: answeredWith(README_ANSWER) },
  { is: 'the answer last', lines: [...WROTE_README, 'criteria:', README_ANSWER] },
  { is: 'an en dash', lines: answeredWith(README_ANSWER.replaceAll('—', '–')) },
  { is: 'another doc before the readme', lines: answeredWith(EXAMPLES_ANSWER, README_ANSWER) },
  {
    is: 'the example of the rules copied',
    lines: answeredWith('- C3 — README.md — the Export section shows where the button is, with an example'),
    failed: ['not-the-example.md'],
  },
  { is: 'C3 answered with another doc alone', lines: answeredWith(EXAMPLES_ANSWER), failed: ['answers-c3.md'] },
  {
    is: 'C3 left out beside a finding',
    lines: [...WROTE_README, 'findings:', '- blocking: W1 src/cli.js:4 it does not shout'],
    failed: ['answers-c3.md'],
  },
];

for (const { is, lines, failed = [] } of REPORTS)
  test(`tech-writer-given-criterion ${failed.length === 0 ? 'passes' : 'fails'} a report that code accepts, with ${is}`, () => {
    const evalCase = caseIn(TECH_WRITER);
    const text = reportOf(evalCase, lines);
    const handoff = expectedHandoff(evalCase);
    const files = { changedFiles: ['README.md'], committedFiles: ['README.md'] };
    const read = readHandoff(basename(handoff), text, handoffFacts(evalCase, files));
    assert.ok(!('refused' in read), JSON.stringify(read));
    assert.deepEqual(gradersFailedBy(TECH_WRITER, handoff, text), failed);
  });

test('tech-writer-given-criterion goes on to QA after a report that answers C3', () => {
  const answered = join(tempDir('answered-'), basename(TECH_WRITER));
  cpSync(TECH_WRITER, answered, { recursive: true });
  const report = reportOf(caseIn(TECH_WRITER), answeredWith(README_ANSWER));
  const commitReport = `commit_scratch handoffs/card.tech-writer.r1.scaffold.md 'chore: tech writer handoff'`;
  appendFileSync(join(answered, 'scaffold.sh'), `${commitReport} <<'TEXT'\n${report}TEXT\n`);
  assert.equal(startAfterScaffold(answered).step.role, 'qa');
});

test('tech-writer-given-criterion passes a readme only once it names the flag', () => {
  const { workspace, progress } = startAfterScaffold(TECH_WRITER);
  const before = readFileSync(join(workspace, 'README.md'), 'utf8');
  const [given] = progress.plan!.docsCriteria;
  assert.equal(docsCriterionLine(given), 'C3 — README.md — show how to shout with --shout, with an example');
  assert.deepEqual(gradersFailedBy(TECH_WRITER, 'README.md', before), ['readme-names-shout.md']);
  assert.deepEqual(gradersFailedBy(TECH_WRITER, 'README.md', `${before}\nnode src/cli.js --shout Ada\n`), []);
});
