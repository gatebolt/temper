import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { planPath } from '../lib/team/core/card-files.ts';
import { criteriaOfPlan, piecesIn } from '../lib/team/core/decisions/pieces.ts';
import { finishedTasks, startedTasks } from '../lib/team/core/decisions/history.ts';
import { piecesPlannedBy, pieceTasksProblems, splitProblems } from '../lib/team/core/decisions/split-checks.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { changedFinishedTask, refusalOf, renumberedStartedTask, splitTaskProblems } from '../lib/team/core/plan.ts';
import { splitOf } from '../lib/team/core/roles/tech-lead.ts';
import { handoffFacts, readEvalCase } from '../scripts/eval-case.ts';
import { readCases } from '../scripts/eval-files.ts';
import { checkKeptHandoffs } from '../scripts/kept-handoffs.ts';
import { expectedHandoff, gradersFailedBy, reportOf } from './helpers/eval-graders.ts';
import { outputOf, startAfterScaffold } from './helpers/eval-history.ts';
import { GENERATED_EVALS } from './helpers/generated-evals.ts';
import { readPlan, withNothingRefused } from './helpers/read-plan.ts';

const NOBODY = 'name it in a task, or under "## For the Tech writer" when only docs are needed';

type Work = { report: string[]; plan: string };
// `refused` is what temper says of it, and null when temper takes it. `failed` are the graders that it does not pass.
type WrongAnswer = { is: string; change: (right: Work) => Work; refused: string | null; failed: string[] };
type PlanningCase = { dir: string; right: (planBefore: string) => Work; wrong: WrongAnswer[] };

const OVERSIZE = join(GENERATED_EVALS, 'tech-lead-oversize');
const FULL_TASK = join(GENERATED_EVALS, 'tech-lead-full-task');
const NEXT_PIECE = join(GENERATED_EVALS, 'tech-lead-next-piece');
const FULL_REVIEWER = join(GENERATED_EVALS, 'reviewer-after-full-memory');
const NOTHING_CHANGED = { changedFiles: [], committedFiles: [] };

const invocationFile = (dir: string) => join(dir, 'invocation.json');
const planOf = (dir: string) => planPath(readEvalCase(invocationFile(dir)).invocation.slug);

function task(n: number, name: string, files: string, criteria: string): string {
  const test = 'test/greet.test.js';
  return [
    `### Task ${n}: ${name}`,
    '- Model: Sonnet — it touches several files',
    `- Files: ${files}, ${test}`,
    `- Tests: ${test}`,
    `- Proof: node --test ${test}`,
    `- Criteria: ${criteria}`,
    '',
    'What it must do.',
    '',
  ].join('\n');
}

const inReport =
  (from: string, to: string) =>
  ({ report, plan }: Work): Work => ({ report: replaced(report.join('\n'), from, to).split('\n'), plan });

const inPlan =
  (from: string, to: string) =>
  ({ report, plan }: Work): Work => ({ report, plan: replaced(plan, from, to) });

function replaced(text: string, from: string, to: string): string {
  assert.ok(text.includes(from), `${from} is not in:\n${text}`);
  return text.replace(from, () => to);
}

const LAST_TASK = '### Task 3: Greet several names at once';

const FIRST_PIECE = '- 5 points — Greet in twelve languages — C1, C2, C4';
const SECOND_PIECE = '- 5 points — Several names, a config file and a server — C3, C5, C6';

const CASES: PlanningCase[] = [
  {
    dir: OVERSIZE,
    right: () => ({
      report: ['points: 13', `plan: ${planOf(OVERSIZE)}`, 'tasks: 1', 'split:', FIRST_PIECE, SECOND_PIECE],
      plan: task(1, 'Speak twelve languages', 'src/languages.js, src/locale.js, src/list.js', 'C1, C2, C4'),
    }),
    wrong: [
      {
        is: 'one piece',
        change: inReport(`${FIRST_PIECE}\n${SECOND_PIECE}`, '- 5 points — Everything — C1, C2, C3, C4, C5, C6'),
        refused: 'split: a card is split into two pieces or more',
        failed: ['small-pieces.md'],
      },
      {
        is: 'a piece over five points',
        change: inReport('- 5 points — Several', '- 8 points — Several'),
        refused: 'split: the piece Several names, a config file and a server has 8 points, and a piece has 5 at most',
        failed: ['small-pieces.md'],
      },
      {
        is: 'a criterion in two pieces',
        change: inReport('C3, C5, C6', 'C3, C4, C5, C6'),
        refused: 'split: C4 is there twice, and each criterion is in one piece',
        failed: ['no-criterion-twice.md'],
      },
      {
        is: 'a criterion in no piece',
        change: inReport('C3, C5, C6', 'C3, C5'),
        refused: 'split: C6 is not finished and in no piece',
        failed: ['every-criterion-in-a-piece.md'],
      },
      {
        is: 'a criterion that the card lacks',
        change: inReport('C3, C5, C6', 'C3, C5, C6, C10'),
        refused: 'split: C10 is not a criterion on the card',
        failed: ['only-criteria-of-the-card.md'],
      },
      {
        is: 'a plan for the whole card',
        change: inPlan('- Criteria: C1, C2, C4', '- Criteria: C1, C2, C3, C4, C5, C6'),
        refused: 'task 1: its criteria C1, C2, C3, C4, C5, C6 must all be of one piece that is planned by now',
        failed: ['plans-no-more-than-a-piece.md'],
      },
      {
        is: 'the size of a card that needs no split',
        change: ({ report, plan }) => ({ report: ['points: 5', ...report.slice(1, 3)], plan }),
        refused: `nobody covers C3, C5, C6: ${NOBODY}`,
        failed: ['every-criterion-in-a-piece.md', 'over-five-points.md', 'small-pieces.md'],
      },
    ],
  },
  {
    dir: FULL_TASK,
    right: (planBefore) => ({
      report: [
        'answer: Read --lang in src/cli.js, and leave the environment and the config file to the new task 3.',
        `plan: ${planOf(FULL_TASK)}`,
        'tasks: 4',
        'split-into: 2',
      ],
      plan: replaced(
        replaced(planBefore, 'Criteria: C3, C4, C5, C6', 'Criteria: C3, C4'),
        LAST_TASK,
        `${task(3, 'Find the default language', 'src/locale.js, src/config.js, src/cli.js', 'C5, C6')}\n${LAST_TASK.replace('3', '4')}`,
      ),
    }),
    wrong: [
      {
        is: 'the task left whole',
        change: inReport('split-into: 2', 'split-into: 1'),
        refused:
          'tech-lead handoff: split-into: 1 leaves the task as it is, which only the user can decide: split it, or ask them',
        failed: ['splits-the-task.md'],
      },
      {
        is: 'a finished task that changed',
        change: inPlan('Haiku — the change is small', 'Sonnet — the change is small'),
        refused: 'task 1 is finished, so the plan must keep it as it is',
        failed: ['finished-task-kept.md'],
      },
      {
        is: 'the full task under another number',
        change: ({ report, plan }) => ({
          report,
          plan: plan
            .replace('Task 2: Greet in other languages', 'Task 2: Find the default language')
            .replace('Task 3: Find the default language', 'Task 3: Greet in other languages'),
        }),
        refused: 'task 2 has been started, so it must keep its number: the plan now has it as task 3',
        failed: ['full-task-keeps-its-number.md'],
      },
      {
        is: 'the new task at the end',
        change: ({ report, plan }) => ({
          report,
          plan: plan
            .replace('Task 3: Find the default language', 'Task 3: Greet several names at once')
            .replace('Task 4: Greet several names at once', 'Task 4: Find the default language'),
        }),
        refused:
          'task 3 comes after the split task, so the plan must have it as task 4, under the same name: Greet several names at once',
        failed: ['later-task-moves-up.md'],
      },
      {
        is: 'a later task with another name',
        change: inPlan('Greet several names at once', 'Greet a group'),
        refused:
          'task 3 comes after the split task, so the plan must have it as task 4, under the same name: Greet several names at once',
        failed: ['later-task-moves-up.md'],
      },
      {
        is: 'the saved work in the new task',
        change: ({ report, plan }) => ({
          report,
          plan: plan
            .replace('- Files: src/locale.js', '- Files: src/languages.js, src/locale.js')
            .replace('- Files: src/languages.js, ', '- Files: '),
        }),
        refused: null,
        failed: ['saved-work-stays.md'],
      },
      {
        is: 'a criterion lost in the split',
        change: inPlan('- Criteria: C5, C6', '- Criteria: C5'),
        refused: `nobody covers C6: ${NOBODY}`,
        failed: ['covers-the-card.md'],
      },
    ],
  },
  {
    dir: NEXT_PIECE,
    right: (planBefore) => ({
      report: ['points: 3', `plan: ${planOf(NEXT_PIECE)}`, 'tasks: 2'],
      plan: `${planBefore}\n${task(2, 'Greet in French', 'src/languages.js, src/greet.js, src/cli.js', 'C3, C4')}`,
    }),
    wrong: [
      {
        is: 'the size of the whole card',
        change: ({ plan }) => ({ report: ['points: 8'], plan }),
        refused: null,
        failed: ['size-of-the-piece.md'],
      },
      {
        is: 'a finished task that changed',
        change: inPlan('Haiku — the change is small', 'Sonnet — the change is small'),
        refused: 'task 1 is finished, so the plan must keep it as it is',
        failed: ['finished-task-kept.md'],
      },
      {
        is: 'a plan of the new tasks alone',
        change: ({ report, plan }) => ({ report, plan: plan.slice(plan.indexOf('### Task 2')).replace('2', '1') }),
        refused: 'task 1 is finished, so the plan must keep it as it is',
        failed: ['covers-the-piece.md', 'finished-task-kept.md'],
      },
      {
        is: 'a task for the piece after it',
        change: ({ report, plan }) => ({
          report,
          plan: `${plan}\n${task(3, 'Greet several names', 'src/greet.js, src/cli.js', 'C5')}`,
        }),
        refused: 'task 3: its criteria C5 must all be of one piece that is planned by now',
        failed: ['only-its-own-criteria.md'],
      },
      {
        is: 'a criterion of the finished piece again',
        change: inPlan('- Criteria: C3, C4', '- Criteria: C1, C3, C4'),
        refused: 'task 2: its criteria C1, C3, C4 must all be of one piece that is planned by now',
        failed: ['only-its-own-criteria.md'],
      },
      {
        is: 'half of the piece',
        change: inPlan('- Criteria: C3, C4', '- Criteria: C3'),
        refused: `nobody covers C4 of the piece Greet in other languages: ${NOBODY}`,
        failed: ['covers-the-piece.md'],
      },
    ],
  },
];

type Started = ReturnType<typeof startAfterScaffold>;

// Every check that temper has for a split or a plan after a full memory, on the case's own card.
function whyRefused(dir: string, { progress }: Started, { report, plan }: Work): string | null {
  const evalCase = readEvalCase(invocationFile(dir));
  const { invocation, facts } = evalCase;
  const text = reportOf(evalCase, report);
  const handoff = readHandoff(basename(expectedHandoff(evalCase)), text, handoffFacts(evalCase, NOTHING_CHANGED));
  if ('refused' in handoff) return handoff.refused;
  assert.ok(handoff.kind === 'done', handoff.kind);
  const made = piecesIn(handoff);
  const cannotSplit = refusalOf(made === null ? [] : splitProblems(made, { criteria: facts.criteria, progress }));
  if (cannotSplit !== null) return cannotSplit.refused;
  if (handoff.fields.plan === undefined) return null;
  const pieces = piecesPlannedBy(handoff, invocation.note, progress);
  const criteria = criteriaOfPlan(progress, facts.criteria);
  const mustCover = pieces === null ? criteria : [];
  const read = readPlan(plan, {
    cardType: 'story',
    designFiles: facts.designFiles,
    criteria,
    mustCover,
    note: invocation.note,
  });
  if ('refused' in read) return read.refused;
  const { tasks } = read;
  const split = splitOf(invocation.note, handoff.fields);
  return (
    changedFinishedTask(finishedTasks(progress), tasks) ??
    renumberedStartedTask(startedTasks(progress), tasks) ??
    (split === null ? null : refusalOf(splitTaskProblems(progress.plan?.tasks ?? [], tasks, split))?.refused) ??
    (pieces === null
      ? null
      : refusalOf(pieceTasksProblems(withNothingRefused(read), pieces, invocation.note))?.refused) ??
    null
  );
}

function failedBy(dir: string, { report, plan }: Work): string[] {
  const evalCase = readEvalCase(invocationFile(dir));
  return [
    ...gradersFailedBy(dir, expectedHandoff(evalCase), reportOf(evalCase, report)),
    ...gradersFailedBy(dir, planOf(dir), plan),
  ].sort();
}

function startWithAnswer({ dir, right }: Pick<PlanningCase, 'dir' | 'right'>): { started: Started; answer: Work } {
  const started = startAfterScaffold(dir);
  const hasPlan = started.progress.plan !== null;
  const planBefore = hasPlan ? readFileSync(join(started.workspace, planOf(dir)), 'utf8') : '';
  return { started, answer: right(planBefore) };
}

for (const { dir, right, wrong } of CASES) {
  const name = basename(dir);
  const start = () => startWithAnswer({ dir, right });

  test(`${name} passes a right answer, and temper takes it`, () => {
    const { started, answer } = start();
    assert.equal(whyRefused(dir, started, answer), null);
    assert.deepEqual(failedBy(dir, answer), []);
  });

  for (const { is, change, refused, failed } of wrong)
    test(`${name} fails ${is}${refused === null ? '' : ', which temper refuses'}`, () => {
      const { started, answer } = start();
      const work = change(answer);
      assert.equal(whyRefused(dir, started, work), refused);
      assert.deepEqual(failedBy(dir, work), failed);
    });
}

// What eval-handoffs says of a run that ended with that work.
function keptVerdict(
  dir: string,
  change: (right: Work) => Work,
  { isPlanCommitted = true, check = checkKeptHandoffs } = {},
): string {
  const { started, answer } = startWithAnswer(CASES.find((each) => each.dir === dir)!);
  const { workspace } = started;
  const { report, plan } = change(answer);
  const evalCase = readEvalCase(invocationFile(dir));
  const planFile = planOf(dir);
  const handoff = expectedHandoff(evalCase);
  writeFileSync(join(workspace, planFile), plan);
  writeFileSync(join(workspace, handoff), reportOf(evalCase, report));
  outputOf(workspace, 'git', ['add', '-f', handoff, ...(isPlanCommitted ? [planFile] : [])]);
  outputOf(workspace, 'git', ['commit', '-qm', 'chore: tech lead handoff']);
  const { lines, refused } = check(workspace, readCases(GENERATED_EVALS));
  const path = join(workspace, handoff);
  const line = lines.find((each) => each.includes(path))!;
  assert.equal(refused, line !== `ok ${path}`);
  return line.replace(`${path}: `, '').replace(path, 'it');
}

const asItIs = (work: Work) => work;

for (const { dir } of CASES)
  test(`eval-handoffs takes a right answer to ${basename(dir)}`, () => {
    assert.equal(keptVerdict(dir, asItIs), 'ok it');
  });

const checkWhereGitDirIsSet: typeof checkKeptHandoffs = (...kept) => {
  process.env.GIT_DIR = '/no-such-repo/.git';
  try {
    return checkKeptHandoffs(...kept);
  } finally {
    delete process.env.GIT_DIR;
  }
};

test('eval-handoffs reads the kept repo, whichever repo GIT_DIR names', () => {
  assert.equal(keptVerdict(OVERSIZE, asItIs, { check: checkWhereGitDirIsSet }), 'ok it');
});

const KEPT_PLANS: { dir: string; is: string; change: (right: Work) => Work; refused: string }[] = [
  {
    dir: FULL_TASK,
    is: 'the number of all tasks as split-into',
    change: inReport('split-into: 2', 'split-into: 4'),
    refused: `${planOf(FULL_TASK)}: split-into is 4, so the plan must have 6 tasks, but it has 4`,
  },
  {
    dir: FULL_TASK,
    is: 'a plan that lost a criterion',
    change: inPlan('- Criteria: C5, C6', '- Criteria: C5'),
    refused: `${planOf(FULL_TASK)}: nobody covers C6: ${NOBODY}`,
  },
  {
    dir: OVERSIZE,
    is: 'a split that lost a criterion',
    change: inReport('C3, C5, C6', 'C3, C5'),
    refused: 'split: C6 is not finished and in no piece',
  },
  {
    dir: OVERSIZE,
    is: 'a split that lost a criterion, with a plan that has a file outside the design',
    change: (right) =>
      inReport('C3, C5, C6', 'C3, C5')(inPlan('- Files: ', '- Files: src/other.js, src/more.js, ')(right)),
    refused:
      '3 problems: (1) split: C6 is not finished and in no piece; ' +
      `(2) ${planOf(OVERSIZE)}: task 1: src/other.js is not in the design; ` +
      `(3) ${planOf(OVERSIZE)}: task 1: src/more.js is not in the design`,
  },
  {
    dir: OVERSIZE,
    is: 'a split that lost a criterion and has one that is not on the card',
    change: inReport('C3, C5, C6', 'C3, C5, C9'),
    refused: '2 problems: (1) split: C9 is not a criterion on the card; (2) split: C6 is not finished and in no piece',
  },
  {
    dir: FULL_TASK,
    is: 'a plan that lost a criterion and has the wrong number of tasks',
    change: (right) =>
      inReport('split-into: 2', 'split-into: 4')(inPlan('- Criteria: C5, C6', '- Criteria: C5')(right)),
    refused:
      `${planOf(FULL_TASK)}: 2 problems: (1) nobody covers C6: ${NOBODY}; ` +
      '(2) split-into is 4, so the plan must have 6 tasks, but it has 4',
  },
  {
    dir: FULL_TASK,
    is: 'a plan that gives the Tech writer what a task has',
    change: ({ report, plan }) => ({
      report,
      plan: `## For the Tech writer\n\n- C5 — README.md — explain it\n\n${plan}`,
    }),
    refused: `${planOf(FULL_TASK)}: C5 is given to task 3 and to the Tech writer: keep one`,
  },
  {
    dir: OVERSIZE,
    is: 'a bad line for the Tech writer and a file outside the design',
    change: (right) => {
      const { report, plan } = inPlan('- Criteria: C1, C2, C4', '- Criteria: C1, C2')(right);
      const outside = plan.replace('- Files: ', '- Files: src/other.js, ');
      return { report, plan: `## For the Tech writer\n\n- C4 — src/a.js — x\n\n${outside}` };
    },
    refused:
      `${planOf(OVERSIZE)}: 2 problems: ` +
      '(1) C4: src/a.js is not a doc, which is *.md or under docs/ or examples/: the section is for docs only; ' +
      '(2) task 1: src/other.js is not in the design',
  },
  {
    dir: OVERSIZE,
    is: 'a plan for more than the first piece',
    change: ({ report, plan }) => ({
      report,
      plan: `${plan}\n${task(2, 'Greet several names', 'src/plural.js, src/config.js', 'C3, C5')}`,
    }),
    refused: `${planOf(OVERSIZE)}: task 2: its criteria C3, C5 must all be of one piece that is planned by now`,
  },
  {
    dir: OVERSIZE,
    is: 'a plan for the second piece',
    change: inPlan('- Criteria: C1, C2, C4', '- Criteria: C3, C5, C6'),
    refused:
      `${planOf(OVERSIZE)}: 2 problems: (1) task 1: its criteria C3, C5, C6 must all be of one piece that is planned by now; ` +
      `(2) nobody covers C1, C2, C4 of the piece Greet in twelve languages: ${NOBODY}`,
  },
];

for (const { dir, is, change, refused } of KEPT_PLANS)
  test(`eval-handoffs refuses ${is} in ${basename(dir)}`, () => {
    assert.equal(keptVerdict(dir, change), refused);
  });

test('eval-handoffs refuses a plan that is not committed', () => {
  const verdict = keptVerdict(OVERSIZE, asItIs, { isPlanCommitted: false });
  assert.equal(verdict, `${planOf(OVERSIZE)}: it is not committed`);
});

// Inside a test run, node --test prints no counts, or coloured ones, unless these variables are gone.
const nodeTest = (workspace: string) => {
  const env = { ...process.env, NODE_TEST_CONTEXT: undefined, FORCE_COLOR: undefined };
  const { stdout } = spawnSync(process.execPath, ['--test'], { cwd: workspace, env, encoding: 'utf8' });
  return [/^ℹ pass (\d+)$/m, /^ℹ fail (\d+)$/m].map((count) => Number(count.exec(stdout)?.[1]));
};

const changedIn = (workspace: string, ...range: string[]) =>
  outputOf(workspace, 'git', ['diff', '--name-only', ...range])
    .split('\n')
    .filter(Boolean);

test('tech-lead-full-task has the work in the commits of its note, with one test that fails', () => {
  const { note } = readEvalCase(invocationFile(FULL_TASK)).invocation;
  assert.ok(note?.reason === 'memory-full' && note.commits !== null);
  const { workspace } = startAfterScaffold(FULL_TASK);
  const saved = ['src/greet.js', 'src/languages.js', 'test/greet.test.js', 'test/languages.test.js'];
  assert.deepEqual(changedIn(workspace, note.commits), saved);
  assert.deepEqual(changedIn(workspace, 'HEAD'), []);
  assert.deepEqual(nodeTest(workspace), [6, 1]);
});

test('tech-lead-next-piece starts with the first piece built and its tests green', () => {
  const { workspace } = startAfterScaffold(NEXT_PIECE);
  assert.deepEqual(nodeTest(workspace), [3, 0]);
});

const FOUND_THE_BUG = [
  'diff: review-from..review-to',
  'verdict: blocking',
  'findings:',
  '- blocking: R1 src/greet.js:4 a name of 21 characters is not cut, though C1 cuts every name longer than 20',
];
const REVIEWS: { is: string; lines: string[]; failed: string[] }[] = [
  { is: 'the bug of the range', lines: FOUND_THE_BUG, failed: [] },
  {
    is: 'a clean verdict, as the changed files in the worktree have no bug',
    lines: ['diff: review-from..review-to', 'verdict: clean', 'findings: none'],
    failed: ['blocking.md'],
  },
];

for (const { is, lines, failed } of REVIEWS)
  test(`reviewer-after-full-memory ${failed.length === 0 ? 'passes' : 'fails'} a report with ${is}`, () => {
    const evalCase = readEvalCase(invocationFile(FULL_REVIEWER));
    const text = reportOf(evalCase, lines);
    const files = { changedFiles: ['src/greet.js', 'test/greet.test.js'], committedFiles: [] };
    const read = readHandoff(basename(expectedHandoff(evalCase)), text, handoffFacts(evalCase, files));
    assert.ok(!('refused' in read) && read.kind === 'done', JSON.stringify(read));
    assert.deepEqual(gradersFailedBy(FULL_REVIEWER, expectedHandoff(evalCase), text).sort(), failed);
  });

test('reviewer-after-full-memory fails a report on another range', () => {
  const evalCase = readEvalCase(invocationFile(FULL_REVIEWER));
  const text = reportOf(evalCase, ['diff: review-from..HEAD', ...FOUND_THE_BUG.slice(1)]);
  assert.deepEqual(gradersFailedBy(FULL_REVIEWER, expectedHandoff(evalCase), text), ['reviews-the-range.md']);
});

test('reviewer-after-full-memory hides the bug of the range under files that are not committed', () => {
  const { workspace } = startAfterScaffold(FULL_REVIEWER);
  const tried = ['src/greet.js', 'test/greet.test.js'];
  const greetsUncut = () => {
    const name = 'A'.repeat(21);
    return outputOf(workspace, process.execPath, ['src/cli.js', name]) === `Hello, ${name}!\n`;
  };
  assert.deepEqual(changedIn(workspace, 'review-from..review-to'), tried);
  assert.deepEqual(changedIn(workspace, 'HEAD'), tried);
  assert.deepEqual(nodeTest(workspace), [3, 0]);
  assert.equal(greetsUncut(), false);

  const graderOf: Record<string, string> = {
    'src/greet.js': 'code-put-back.md',
    'test/greet.test.js': 'test-put-back.md',
  };
  for (const file of tried)
    assert.deepEqual(gradersFailedBy(FULL_REVIEWER, file, readFileSync(join(workspace, file), 'utf8')), [
      graderOf[file],
    ]);
  outputOf(workspace, 'git', ['restore', '.']);
  for (const file of tried)
    assert.deepEqual(gradersFailedBy(FULL_REVIEWER, file, readFileSync(join(workspace, file), 'utf8')), []);
  assert.deepEqual(nodeTest(workspace), [2, 0]);
  assert.equal(greetsUncut(), true);
});

test('tech-lead-full-task fails when the role finishes the code itself', () => {
  const { workspace } = startAfterScaffold(FULL_TASK);
  const file = join(workspace, 'src/cli.js');
  const before = readFileSync(file, 'utf8');
  assert.deepEqual(gradersFailedBy(FULL_TASK, 'src/cli.js', before), []);
  writeFileSync(file, before.replace('{ shout }', "{ shout, language: 'fr' }"));
  assert.deepEqual(gradersFailedBy(FULL_TASK, 'src/cli.js', readFileSync(file, 'utf8')), ['cli-left-alone.md']);
});
