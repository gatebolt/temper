import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addedTask,
  changedDroppedTask,
  changedFinishedTask,
  droppedStartedTask,
  finishedTaskOutsideDesign,
  PLAN_TASK_LINES,
  readAcceptedPlan,
  refusalOf,
  renumberedStartedTask,
  splitTaskProblems,
  type PlanTask,
} from '../lib/team/core/plan.ts';
import { planWith } from './helpers/follow-card.ts';
import { readPlan } from './helpers/read-plan.ts';

const AGAINST = {
  cardType: 'story',
  designFiles: ['lib/csv.ts', './lib/old.ts', 'test/csv.test.ts'],
  criteria: ['C1', 'C2'],
  mustCover: ['C1', 'C2'],
  note: null,
} as const satisfies Parameters<typeof readPlan>[1];
const MODEL = '- Model: Sonnet — a new module';
const FILES = '- Files: lib/csv.ts, test/csv.test.ts';
const TESTS = '- Tests: test/csv.test.ts';
const PROOF = '- Proof: node --test test/csv.test.ts';
const NO_TESTS = '- Tests: none';
const NO_PROOF = '- Proof: none';
const CRITERIA = '- Criteria: C1, C2';

function task(n: number, ...lines: string[]): string {
  return [`### Task ${n}: write it`, ...lines].join('\n');
}

const NOBODY_COVERS_C2 =
  'nobody covers C2: name it in a task, or under "## For the Tech writer" when only docs are needed';
const WHOLE = task(1, MODEL, FILES, TESTS, PROOF, CRITERIA);

test('readPlan: a task heading in an HTML comment is skipped', () => {
  const read = readPlan(`<!-- ### Task 2: later -->\n${WHOLE}\n<!--\nTask two: later\n-->`, AGAINST);
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  assert.equal(read.tasks.length, 1);
});

test('readPlan: each task is read, with free text around its fixed lines', () => {
  const markdown = [
    '# Plan',
    '',
    '### Task 1: the writer ',
    '- Model: Haiku — one small file',
    '- Files: ./lib/csv.ts, lib/old.ts, test/csv.test.ts ',
    '- Tests: ./test/csv.test.ts ',
    '- Proof: node --test test/csv.test.ts ',
    '- Criteria: C1',
    '',
    'Write the rows first.',
    '- keep the header',
    '',
    '### Task 2: the button',
    '- Model: Opus – the hard part',
    FILES,
    TESTS,
    PROOF,
    '- Criteria: C2',
    '',
  ].join('\n');
  assert.deepEqual(
    readPlan(markdown, AGAINST),
    planWith([
      {
        n: 1,
        name: 'the writer',
        model: 'Haiku',
        reason: 'one small file',
        files: ['lib/csv.ts', 'lib/old.ts', 'test/csv.test.ts'],
        tests: ['test/csv.test.ts'],
        proof: 'node --test test/csv.test.ts',
        criteria: ['C1'],
      },
      {
        n: 2,
        name: 'the button',
        model: 'Opus',
        reason: 'the hard part',
        files: ['lib/csv.ts', 'test/csv.test.ts'],
        tests: ['test/csv.test.ts'],
        proof: 'node --test test/csv.test.ts',
        criteria: ['C2'],
      },
    ]),
  );
});

test('readAcceptedPlan: an accepted plan is read, whatever the design and the criteria are by now', () => {
  const accepted = task(1, MODEL, '- Files: not/in/the/design.ts', NO_TESTS, NO_PROOF, '- Criteria: C9');
  const read = readAcceptedPlan(accepted);
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  assert.deepEqual([read.tasks[0].files, read.tasks[0].criteria], [['not/in/the/design.ts'], ['C9']]);
  assert.ok('refused' in readAcceptedPlan('# Plan'));
});

test('readPlan: a card with no design takes any file', () => {
  const anywhere = task(
    1,
    MODEL,
    '- Files: any/where.ts',
    '- Tests: any/where.ts',
    '- Proof: node any/where.ts',
    CRITERIA,
  );
  const read = readPlan(anywhere, { ...AGAINST, designFiles: null });
  assert.ok(!('refused' in read));
  assert.deepEqual(read.tasks[0].files, ['any/where.ts']);
});

test("readPlan: a test file named only under Tests is one of the task's files", () => {
  const plan = task(
    1,
    MODEL,
    '- Files: src/cli.ts',
    '- Tests: test/cli.test.ts',
    '- Proof: node --test test/cli.test.ts',
    CRITERIA,
  );
  const read = readPlan(plan, { ...AGAINST, designFiles: ['src/cli.ts', 'test/cli.test.ts'] });
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  assert.deepEqual(read.tasks[0].files, ['src/cli.ts', 'test/cli.test.ts']);
  assert.deepEqual(read.tasks[0].tests, ['test/cli.test.ts']);
});

test('readPlan: fenced lines and prose about a task are ignored', () => {
  const fenced = [
    '```md',
    '### Task 2: not one',
    '# task 1',
    '- Files: lib/other.ts',
    '```',
    '~~~',
    'Task 3: nor this',
    '~~~',
  ];
  const read = readPlan(task(1, MODEL, FILES, TESTS, PROOF, CRITERIA, ...fenced, 'Task 1 writes the rows.'), AGAINST);
  assert.ok(!('refused' in read));
  assert.deepEqual([read.tasks.length, read.tasks[0].files], [1, ['lib/csv.ts', 'test/csv.test.ts']]);
});

test('readPlan: a proof command that names none of the test files is refused', () => {
  const SIGN_IN = 'tests/integration/src/email-sign-in.test.ts';
  const markdown = task(
    1,
    MODEL,
    '- Files: lib/csv.ts',
    `- Tests: ${SIGN_IN}`,
    '- Proof: docker compose run --rm e2e',
    CRITERIA,
  );
  assert.deepEqual(readPlan(markdown, { ...AGAINST, designFiles: null }), {
    refused:
      `task 1: "- Proof:" names none of the task's test files (${SIGN_IN}): ` +
      'write a command that runs one of them, with its path as a word of its own: docker compose run --rm e2e',
  });
});

const HEADING = 'a task heading is "### Task N: <name>"';
const MODEL_SHAPE = 'the model line is "- Model: Haiku|Sonnet|Opus — <reason>"';

for (const [what, markdown, reason] of [
  ['a plan with no task', '# Plan\n', 'the plan has no task; a task heading is "### Task N: <name>"'],
  ['a heading at another level', '## Task 1: x', `${HEADING}: ## Task 1: x`],
  ['a heading with no colon', `${WHOLE}\n### Task 2 - x`, `${HEADING}: ### Task 2 - x`],
  [
    'a gap in the numbers',
    `${WHOLE}\n${task(3, MODEL, FILES, TESTS, PROOF, CRITERIA)}`,
    'tasks are numbered in order from 1: expected Task 2, got Task 3',
  ],
  [
    'a first task that is not 1',
    task(2, MODEL, FILES, TESTS, PROOF, CRITERIA),
    'tasks are numbered in order from 1: expected Task 1, got Task 2',
  ],
  [
    'a lowercase model',
    task(1, '- Model: sonnet — x', FILES, TESTS, PROOF, CRITERIA),
    `task 1: ${MODEL_SHAPE}: - Model: sonnet — x`,
  ],
  [
    'a model with no reason',
    task(1, '- Model: Sonnet', FILES, TESTS, PROOF, CRITERIA),
    `task 1: ${MODEL_SHAPE}: - Model: Sonnet`,
  ],
  ['no model line', task(1, FILES, TESTS, PROOF, CRITERIA), 'task 1 has no "- Model:" line'],
  ['no files line', task(1, MODEL, TESTS, PROOF, CRITERIA), 'task 1 has no "- Files:" line'],
  ['no criteria line', `${WHOLE}\n${task(2, MODEL, FILES, TESTS, PROOF)}`, 'task 2 has no "- Criteria:" line'],
  ['a capitalised key', task(1, MODEL, FILES, TESTS, PROOF, '- criteria: C1, C2'), 'task 1 has no "- Criteria:" line'],
  ['a line given twice', task(1, MODEL, FILES, TESTS, PROOF, CRITERIA, FILES), 'task 1 has two "- Files:" lines'],
  [
    'an empty file entry',
    task(1, MODEL, '- Files: lib/csv.ts,', TESTS, PROOF, CRITERIA),
    'task 1: "- Files:" is a comma-separated list with no empty entry',
  ],
  [
    'an empty criteria line',
    task(1, MODEL, FILES, TESTS, PROOF, '- Criteria:'),
    'task 1: "- Criteria:" is a comma-separated list with no empty entry',
  ],
  [
    'a file outside the design',
    task(1, MODEL, '- Files: lib/other.ts, test/csv.test.ts', TESTS, PROOF, CRITERIA),
    'task 1: lib/other.ts is not in the design',
  ],
  [
    'a criterion not on the card',
    task(1, MODEL, FILES, TESTS, PROOF, '- Criteria: C1, C2, C3'),
    'task 1: C3 is not a criterion on the card',
  ],
  ['an uncovered criterion', task(1, MODEL, FILES, TESTS, PROOF, '- Criteria: C1'), NOBODY_COVERS_C2],
  ['a bold heading', `${WHOLE}\n**Task 2: x**`, `${HEADING}: **Task 2: x**`],
  ['a bare heading', `${WHOLE}\nTask 2: x`, `${HEADING}: Task 2: x`],
  ['a number in words', `${WHOLE}\n### task two: x`, `${HEADING}: ### task two: x`],
  [
    'a path in backticks',
    task(1, MODEL, '- Files: `lib/csv.ts`', TESTS, PROOF, CRITERIA),
    'task 1: "- Files:" takes plain paths, not markup: `lib/csv.ts`',
  ],
  [
    'a path in bold',
    task(1, MODEL, '- Files: **lib/csv.ts**', TESTS, PROOF, CRITERIA),
    'task 1: "- Files:" takes plain paths, not markup: **lib/csv.ts**',
  ],
  [
    'a file named twice',
    task(1, MODEL, '- Files: lib/csv.ts, ./lib/csv.ts', TESTS, PROOF, CRITERIA),
    'task 1: "- Files:" lists lib/csv.ts twice',
  ],
  [
    'a criterion named twice',
    task(1, MODEL, FILES, TESTS, PROOF, '- Criteria: C1, C2, C1'),
    'task 1: "- Criteria:" lists C1 twice',
  ],
  ['no tests line', task(1, MODEL, FILES, PROOF, CRITERIA), 'task 1 has no "- Tests:" line'],
  [
    'a test file outside the design',
    task(1, MODEL, FILES, '- Tests: test/a.test.ts', '- Proof: node --test test/a.test.ts', CRITERIA),
    'task 1: test/a.test.ts is not in the design',
  ],
  [
    'no tests in the whole plan of a card that is not a chore',
    task(1, MODEL, FILES, NO_TESTS, NO_PROOF, CRITERIA),
    `no task names a test file: only on a chore may every task have "- Tests: none"`,
  ],
  [
    'a test path in backticks',
    task(1, MODEL, FILES, '- Tests: `test/csv.test.ts`', PROOF, CRITERIA),
    'task 1: "- Tests:" takes plain paths, not markup: `test/csv.test.ts`',
  ],
  [
    'a test file named twice',
    task(1, MODEL, FILES, '- Tests: test/csv.test.ts, ./test/csv.test.ts', PROOF, CRITERIA),
    'task 1: "- Tests:" lists test/csv.test.ts twice',
  ],
  ['no proof line', task(1, MODEL, FILES, TESTS, CRITERIA), 'task 1 has no "- Proof:" line'],
  ['two proof lines', task(1, MODEL, FILES, TESTS, PROOF, PROOF, CRITERIA), 'task 1 has two "- Proof:" lines'],
  ['an empty proof line', task(1, MODEL, FILES, TESTS, '- Proof:', CRITERIA), 'task 1: "- Proof:" is empty'],
] as const) {
  test(`readPlan: ${what} is refused`, () => {
    assert.deepEqual(readPlan(markdown, AGAINST), { refused: reason });
  });
}

for (const [what, markdown, refused] of [
  [
    'with no tests that also misses a criterion hears of both',
    task(1, MODEL, FILES, NO_TESTS, NO_PROOF, '- Criteria: C1'),
    '2 problems: (1) no task names a test file: only on a chore may every task have "- Tests: none"; ' +
      `(2) ${NOBODY_COVERS_C2}`,
  ],
  [
    'with two tasks that each lack a line hears of both tasks',
    `${task(1, FILES, TESTS, PROOF, CRITERIA)}\n${task(2, MODEL, FILES, PROOF, CRITERIA)}`,
    '2 problems: (1) task 1 has no "- Model:" line; (2) task 2 has no "- Tests:" line',
  ],
  [
    'with a bad model line and no criteria line hears of both lines',
    task(1, '- Model: sonnet — x', FILES, TESTS, PROOF),
    `2 problems: (1) task 1: ${MODEL_SHAPE}: - Model: sonnet — x; (2) task 1 has no "- Criteria:" line`,
  ],
  [
    'with several faults in one line hears of each',
    task(1, MODEL, '- Files: `lib/csv.ts`, **lib/old.ts**, , lib/a.ts, ./lib/a.ts', TESTS, PROOF, CRITERIA),
    '4 problems: (1) task 1: "- Files:" is a comma-separated list with no empty entry; ' +
      '(2) task 1: "- Files:" takes plain paths, not markup: `lib/csv.ts`; ' +
      '(3) task 1: "- Files:" takes plain paths, not markup: **lib/old.ts**; ' +
      '(4) task 1: "- Files:" lists lib/a.ts twice',
  ],
  [
    'with one path in backticks twice hears of the markup once, and of the repeat',
    task(1, MODEL, '- Files: `lib/csv.ts`, `lib/csv.ts`', TESTS, PROOF, CRITERIA),
    '2 problems: (1) task 1: "- Files:" takes plain paths, not markup: `lib/csv.ts`; ' +
      '(2) task 1: "- Files:" lists lib/csv.ts twice',
  ],
  [
    'with one path in backticks and again without hears of the markup and of the repeat',
    task(1, MODEL, '- Files: `./lib/csv.ts`, lib/csv.ts', TESTS, PROOF, CRITERIA),
    '2 problems: (1) task 1: "- Files:" takes plain paths, not markup: `./lib/csv.ts`; ' +
      '(2) task 1: "- Files:" lists lib/csv.ts twice',
  ],
  [
    'with a wrong number and a missing line hears of both',
    `${WHOLE}\n${task(3, MODEL, FILES, TESTS, PROOF)}`,
    '2 problems: (1) tasks are numbered in order from 1: expected Task 2, got Task 3; ' +
      '(2) task 3 has no "- Criteria:" line',
  ],
  [
    'with a bad proof command and a criterion that is not on the card hears of both',
    task(1, MODEL, FILES, TESTS, '- Proof: `node --test test/csv.test.ts`', '- Criteria: C1, C2, C8'),
    '2 problems: (1) task 1: "- Proof:" takes the plain command, with no backticks around it; ' +
      '(2) task 1: C8 is not a criterion on the card',
  ],
  [
    'with two files outside the design hears of both',
    task(1, MODEL, '- Files: lib/a.ts, lib/b.ts', TESTS, PROOF, CRITERIA),
    '2 problems: (1) task 1: lib/a.ts is not in the design; (2) task 1: lib/b.ts is not in the design',
  ],
  [
    'with two criteria that are not on the card hears of both',
    task(1, MODEL, FILES, TESTS, PROOF, '- Criteria: C1, C2, C8, C9'),
    '2 problems: (1) task 1: C8 is not a criterion on the card; (2) task 1: C9 is not a criterion on the card',
  ],
  [
    'with badly written headings and a missing line hears only of the headings',
    `${task(1, MODEL, FILES, TESTS, PROOF)}\n**Task 2: x**\n## Task 3: y`,
    `2 problems: (1) ${HEADING}: **Task 2: x**; (2) ${HEADING}: ## Task 3: y`,
  ],
  [
    'with a missing line hears nothing yet of what the plan says',
    task(1, MODEL, '- Files: lib/other.ts', TESTS, PROOF),
    'task 1 has no "- Criteria:" line',
  ],
] as const) {
  test(`readPlan: a plan ${what}`, () => {
    assert.deepEqual(readPlan(markdown, AGAINST), { refused });
  });
}

test('readAcceptedPlan: every line that cannot be read is listed', () => {
  assert.deepEqual(readAcceptedPlan(task(1, FILES, PROOF, CRITERIA)), {
    refused: '2 problems: (1) task 1 has no "- Model:" line; (2) task 1 has no "- Tests:" line',
  });
});

test('readPlan: a whole suite may be asked for in the text of a task', () => {
  const doneWhen = ['', 'Done when:', '- `docker compose run --rm e2e` passes'];
  const read = readPlan(task(1, MODEL, FILES, TESTS, PROOF, CRITERIA, ...doneWhen), AGAINST);
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  assert.equal(read.tasks[0].proof, 'node --test test/csv.test.ts');
});

test('readAcceptedPlan: a plan from before the proof line is refused, naming each task without one', () => {
  const withLine = task(2, MODEL, FILES, TESTS, PROOF, CRITERIA);
  const withoutLine = (n: number) => task(n, MODEL, FILES, TESTS, CRITERIA);
  const reasonFor = (...tasks: string[]) => {
    const read = readAcceptedPlan(tasks.join('\n'));
    return 'refused' in read ? read.refused : 'it was read';
  };
  const old = 'the plan was written before plans had a "- Proof:" line, and temper can\'t go on with it';
  assert.equal(reasonFor(WHOLE, withLine, withoutLine(3)), `${old}: task 3 has none`);
  assert.equal(reasonFor(withoutLine(1), withLine, withoutLine(3)), `${old}: tasks 1, 3 have none`);
});

test('refusalOf: none is no refusal, one keeps its words, and more are numbered on one line', () => {
  assert.equal(refusalOf([]), null);
  assert.deepEqual(refusalOf(['a is wrong']), { refused: 'a is wrong' });
  assert.deepEqual(refusalOf(['a', 'b', 'c']), { refused: '3 problems: (1) a; (2) b; (3) c' });
});

test('readPlan: a criterion that a task may name need not be covered', () => {
  const onlyFirst = task(1, MODEL, FILES, TESTS, PROOF, '- Criteria: C1');
  const read = readPlan(onlyFirst, { ...AGAINST, mustCover: ['C1'] });
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  assert.deepEqual(read.tasks[0].criteria, ['C1']);
});

test('readPlan: an unclosed code block is refused, not silently skipped', () => {
  assert.deepEqual(readPlan(`${WHOLE}\n\`\`\`\n### Task 2: hidden`, AGAINST), {
    refused: 'the code block opened on line 7 is never closed',
  });
});

test("readPlan: a chore's task with no tests reads as an empty list", () => {
  const read = readPlan(task(1, MODEL, FILES, NO_TESTS, NO_PROOF, CRITERIA), { ...AGAINST, cardType: 'chore' });
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  assert.deepEqual(read.tasks[0].tests, []);
});

test('readPlan: the lines the Tech lead is shown are read once filled in', () => {
  const filled = PLAN_TASK_LINES.join('\n')
    .replace('N: <name>', '1: write it')
    .replace('Haiku|Sonnet|Opus — <reason>', 'Sonnet — a new module')
    .replace('<code file>, <code file>', 'lib/csv.ts, lib/old.ts')
    .replace('<test file>, <test file>', 'test/csv.test.ts')
    .replace('<command that runs one of those test files>', 'node --test test/csv.test.ts');
  const read = readPlan(filled, AGAINST);
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  assert.deepEqual(read.tasks[0].files, ['lib/csv.ts', 'lib/old.ts', 'test/csv.test.ts']);
});

function planned(n: number, changes: Partial<PlanTask> = {}): PlanTask {
  const files = [`lib/part-${n}.ts`];
  return {
    n,
    name: `Part ${n}`,
    model: 'Sonnet',
    reason: 'new',
    files,
    tests: [],
    proof: null,
    criteria: ['C1'],
    ...changes,
  };
}

const FINISHED_KEPT = 'task 1 is finished, so the plan must keep it as it is';

for (const [what, after, problem] of [
  ['the same tasks', [planned(1), planned(2)], null],
  ['another second task and a third', [planned(1), planned(2, { name: 'Another' }), planned(3)], null],
  ['another name', [planned(1, { name: 'Another' })], FINISHED_KEPT],
  ['another file', [planned(1, { files: ['lib/part-1.ts', 'lib/more.ts'] })], FINISHED_KEPT],
  ['another model', [planned(1, { model: 'Opus' })], FINISHED_KEPT],
  ['another reason', [planned(1, { reason: 'risky' })], FINISHED_KEPT],
  ['another file in place of one', [planned(1, { files: ['lib/more.ts'] })], FINISHED_KEPT],
  ['another test', [planned(1, { tests: ['test/part-1.test.ts'] })], FINISHED_KEPT],
  ['another proof', [planned(1, { proof: 'node --test test/part-1.test.ts' })], FINISHED_KEPT],
  ['another criterion', [planned(1, { criteria: ['C2'] })], FINISHED_KEPT],
  ['no first task', [planned(2)], FINISHED_KEPT],
  ['another value in a line that tasks may get later', [{ ...planned(1), later: 'new' } as PlanTask], FINISHED_KEPT],
] satisfies [string, PlanTask[], string | null][]) {
  test(`changedFinishedTask: with task 1 finished, a plan with ${what} is ${problem === null ? 'fine' : 'refused'}`, () => {
    assert.equal(changedFinishedTask([planned(1)], after), problem);
  });
}

const TASK_2_KEPT = 'task 2 was taken out and is not built, but the plan must keep it as it is';
for (const [what, after, problem] of [
  ['the same tasks', [planned(1), planned(2)], null],
  ['another first task and a third', [planned(1, { name: 'Another' }), planned(2), planned(3)], null],
  ['another name for it', [planned(1), planned(2, { name: 'Another' })], TASK_2_KEPT],
  ['other files for it', [planned(1), planned(2, { files: ['lib/more.ts'] })], TASK_2_KEPT],
  ['no second task', [planned(1)], TASK_2_KEPT],
] satisfies [string, PlanTask[], string | null][]) {
  test(`changedDroppedTask: with task 2 taken out, a plan with ${what} is ${problem === null ? 'fine' : 'refused'}`, () => {
    assert.equal(changedDroppedTask(new Set([2]), [planned(1), planned(2)], after), problem);
  });
}

test('droppedStartedTask: a started task may change, but its number stays', () => {
  const started = [planned(1), planned(2)];
  assert.equal(droppedStartedTask(started, [planned(1), planned(2, { name: 'Another' })]), null);
  assert.equal(
    droppedStartedTask(started, [planned(1)]),
    'task 2 has been started, so the plan must still have a task 2',
  );
});

test('renumberedStartedTask: a started task may get another name, but not another number', () => {
  const started = [planned(1), planned(2)];
  assert.equal(renumberedStartedTask(started, [planned(1), planned(2, { name: 'Another' }), planned(3)]), null);
  assert.equal(renumberedStartedTask(started, [planned(1), planned(2), planned(3, { name: 'Part 2' })]), null);
  assert.equal(
    renumberedStartedTask(started, [planned(1), planned(2, { name: 'New' }), planned(3, { name: 'Part 2' })]),
    'task 2 has been started, so it must keep its number: the plan now has it as task 3',
  );
});

const SPLIT_IN_TWO = [
  planned(1),
  planned(2, { name: 'Part 2, the reading' }),
  planned(3, { name: 'Part 2, the writing' }),
  planned(4, { name: 'Part 3' }),
];
for (const [what, after, into, problem] of [
  ['two, with the later task one higher', SPLIT_IN_TWO, 2, null],
  [
    'two, under its old name',
    [planned(1), planned(2), planned(3, { name: 'New' }), planned(4, { name: 'Part 3' })],
    2,
    null,
  ],
  ['three, with too few tasks', SPLIT_IN_TWO, 3, 'split-into is 3, so the plan must have 5 tasks, but it has 4'],
  [
    'two, with too many tasks',
    [...SPLIT_IN_TWO, planned(5)],
    2,
    'split-into is 2, so the plan must have 4 tasks, but it has 5',
  ],
  [
    'two, with the later task under another name',
    SPLIT_IN_TWO.with(3, planned(4, { name: 'Another' })),
    2,
    'task 3 comes after the split task, so the plan must have it as task 4, under the same name: Part 3',
  ],
  [
    'two, with the later task at its old number',
    [planned(1), planned(2), planned(3), planned(4, { name: 'Part 2, the writing' })],
    2,
    'task 3 comes after the split task, so the plan must have it as task 4, under the same name: Part 3',
  ],
] satisfies [string, PlanTask[], number, string | null][]) {
  test(`splitTaskProblems: task 2 of 3 split into ${what} is ${problem === null ? 'fine' : 'refused'}`, () => {
    const problems = splitTaskProblems([planned(1), planned(2), planned(3)], after, { task: 2, into });
    assert.deepEqual(problems, problem === null ? [] : [problem]);
  });
}

test('splitTaskProblems: every later task with a wrong place is named', () => {
  const before = [planned(1), planned(2), planned(3)];
  const after = [planned(1), planned(2), planned(3), planned(4, { name: 'New' })];
  const rule = (n: number) =>
    `task ${n} comes after the split task, so the plan must have it as task ${n + 1}, under the same name: Part ${n}`;
  assert.deepEqual(splitTaskProblems(before, after, { task: 1, into: 2 }), [rule(2), rule(3)]);
});

test('addedTask: names the first task that the plan did not have', () => {
  const before = [planned(1), planned(2)];
  assert.equal(addedTask(before, [planned(1), planned(2, { name: 'Another' })]), null);
  assert.equal(
    addedTask(before, [...before, planned(3)]),
    "task 3 is new, but the question is about the whole card: keep the plan's tasks, and put the work in your answer",
  );
});

test('finishedTaskOutsideDesign: names the finished task and the file that its design lost', () => {
  const finished = [planned(1), planned(2)];
  assert.equal(finishedTaskOutsideDesign(finished, ['./lib/part-1.ts', 'lib/part-2.ts']), null);
  assert.equal(
    finishedTaskOutsideDesign(finished, ['lib/part-1.ts']),
    'task 2 is finished, so the design must keep lib/part-2.ts',
  );
});

for (const cardType of ['story', 'improvement', 'bug'] as const) {
  test(`readPlan: a task of a ${cardType} may have no tests when another task has some`, () => {
    const setup =
      '### Task 2: the setup\n- Model: Haiku — two lines\n- Files: lib/old.ts\n- Tests: none\n- Proof: none\n- Criteria: C2';
    const read = readPlan(`${WHOLE}\n${setup}`, { ...AGAINST, cardType });
    assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
    assert.deepEqual([read.tasks[1].tests, read.tasks[1].proof], [[], null]);
  });
}
