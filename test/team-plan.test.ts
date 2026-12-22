import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPlan } from '../lib/team/core/plan.ts';
import type { CardType } from '../lib/team/core/types.ts';

const STORY: CardType = 'story';
const AGAINST = {
  cardType: STORY,
  designFiles: ['lib/csv.ts', './lib/old.ts', 'test/csv.test.ts'],
  criteria: ['C1', 'C2'],
};
const MODEL = '- Model: Sonnet — a new module';
const FILES = '- Files: lib/csv.ts, test/csv.test.ts';
const TESTS = '- Tests: test/csv.test.ts';
const CRITERIA = '- Criteria: C1, C2';
const NO_TESTS = '- Tests: none';

function task(n: number, ...lines: string[]): string {
  return [`### Task ${n}: write it`, ...lines].join('\n');
}

const WHOLE = task(1, MODEL, FILES, TESTS, CRITERIA);

test('readPlan: a task heading in an HTML comment is skipped', () => {
  const read = readPlan(`<!-- ### Task 2: later -->\n${WHOLE}\n<!--\nTask two: later\n-->`, AGAINST);
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  assert.equal(read.length, 1);
});

test('readPlan: each task is read, with free text around its fixed lines', () => {
  const markdown = [
    '# Plan',
    '',
    '### Task 1: the writer ',
    '- Model: Haiku — one small file',
    '- Files: ./lib/csv.ts, lib/old.ts, test/csv.test.ts ',
    '- Tests: ./test/csv.test.ts ',
    '- Criteria: C1',
    '',
    'Write the rows first.',
    '- keep the header',
    '',
    '### Task 2: the button',
    '- Model: Opus – the hard part',
    FILES,
    TESTS,
    '- Criteria: C2',
    '',
  ].join('\n');
  assert.deepEqual(readPlan(markdown, AGAINST), [
    {
      n: 1,
      name: 'the writer',
      model: 'Haiku',
      reason: 'one small file',
      files: ['lib/csv.ts', 'lib/old.ts', 'test/csv.test.ts'],
      tests: ['test/csv.test.ts'],
      criteria: ['C1'],
    },
    {
      n: 2,
      name: 'the button',
      model: 'Opus',
      reason: 'the hard part',
      files: ['lib/csv.ts', 'test/csv.test.ts'],
      tests: ['test/csv.test.ts'],
      criteria: ['C2'],
    },
  ]);
});

test('readPlan: a card with no design takes any file', () => {
  const read = readPlan(task(1, MODEL, '- Files: any/where.ts', '- Tests: any/where.ts', CRITERIA), {
    ...AGAINST,
    designFiles: null,
  });
  assert.ok(!('refused' in read));
  assert.deepEqual(read[0].files, ['any/where.ts']);
});

test("readPlan: a chore's task may change no test", () => {
  const read = readPlan(task(1, MODEL, FILES, NO_TESTS, CRITERIA), { ...AGAINST, cardType: 'chore' });
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  assert.deepEqual(read[0].tests, []);
});

for (const nearMiss of ['None', 'none.', 'none — a rename', 'none needed']) {
  test(`readPlan: "${nearMiss}" is refused with the line to write`, () => {
    const markdown = task(1, MODEL, FILES, `- Tests: ${nearMiss}`, CRITERIA);
    assert.deepEqual(readPlan(markdown, { ...AGAINST, cardType: 'chore' }), {
      refused: 'task 1: write "- Tests: none" exactly, with nothing after it',
    });
  });
}

test('readPlan: a test file whose name starts with none is a path', () => {
  const files = ['- Files: none.test.ts', '- Tests: none.test.ts'];
  const read = readPlan(task(1, MODEL, ...files, CRITERIA), { ...AGAINST, designFiles: null });
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  assert.deepEqual(read[0].tests, ['none.test.ts']);
});

test('readPlan: a task with no tests is refused on every card but a chore', () => {
  const markdown = `${WHOLE}\n${task(2, MODEL, FILES, NO_TESTS, CRITERIA)}`;
  for (const cardType of ['story', 'improvement', 'bug', 'spike'] as const) {
    assert.deepEqual(readPlan(markdown, { ...AGAINST, cardType }), {
      refused: `task 2: "- Tests: none" is only for a chore's task. List the test files it adds or changes`,
    });
  }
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
  const read = readPlan(task(1, MODEL, FILES, TESTS, CRITERIA, ...fenced, 'Task 1 writes the rows.'), AGAINST);
  assert.ok(!('refused' in read));
  assert.deepEqual([read.length, read[0].files], [1, ['lib/csv.ts', 'test/csv.test.ts']]);
});

const HEADING = 'a task heading is "### Task N: <name>"';
const MODEL_SHAPE = 'the model line is "- Model: Haiku|Sonnet|Opus — <reason>"';

for (const [what, markdown, reason] of [
  ['a plan with no task', '# Plan\n', 'the plan has no task; a task heading is "### Task N: <name>"'],
  ['a heading at another level', '## Task 1: x', `${HEADING}: ## Task 1: x`],
  ['a heading with no colon', `${WHOLE}\n### Task 2 - x`, `${HEADING}: ### Task 2 - x`],
  ['a gap in the numbers', `${WHOLE}\n${task(3)}`, 'tasks are numbered in order from 1: expected Task 2, got Task 3'],
  ['a first task that is not 1', task(2), 'tasks are numbered in order from 1: expected Task 1, got Task 2'],
  ['a lowercase model', task(1, '- Model: sonnet — x', FILES, CRITERIA), `task 1: ${MODEL_SHAPE}: - Model: sonnet — x`],
  ['a model with no reason', task(1, '- Model: Sonnet', FILES, CRITERIA), `task 1: ${MODEL_SHAPE}: - Model: Sonnet`],
  ['no model line', task(1, FILES, CRITERIA), 'task 1 has no "- Model:" line'],
  ['no files line', task(1, MODEL, CRITERIA), 'task 1 has no "- Files:" line'],
  ['no criteria line', `${WHOLE}\n${task(2, MODEL, FILES, TESTS)}`, 'task 2 has no "- Criteria:" line'],
  ['a capitalised key', task(1, MODEL, FILES, TESTS, '- criteria: C1, C2'), 'task 1 has no "- Criteria:" line'],
  ['a line given twice', task(1, MODEL, FILES, TESTS, CRITERIA, FILES), 'task 1 has two "- Files:" lines'],
  [
    'an empty file entry',
    task(1, MODEL, '- Files: lib/csv.ts,', CRITERIA),
    'task 1: "- Files:" is a comma-separated list with no empty entry',
  ],
  [
    'an empty criteria line',
    task(1, MODEL, FILES, TESTS, '- Criteria:'),
    'task 1: "- Criteria:" is a comma-separated list with no empty entry',
  ],
  [
    'a file outside the design',
    task(1, MODEL, '- Files: lib/other.ts, test/csv.test.ts', TESTS, CRITERIA),
    'task 1: lib/other.ts is not in the design',
  ],
  [
    'a criterion not on the card',
    task(1, MODEL, FILES, TESTS, '- Criteria: C1, C3'),
    'task 1: C3 is not a criterion on the card',
  ],
  ['an uncovered criterion', task(1, MODEL, FILES, TESTS, '- Criteria: C1'), 'no task covers C2'],
  ['a bold heading', `${WHOLE}\n**Task 2: x**`, `${HEADING}: **Task 2: x**`],
  ['a bare heading', `${WHOLE}\nTask 2: x`, `${HEADING}: Task 2: x`],
  ['a number in words', `${WHOLE}\n### task two: x`, `${HEADING}: ### task two: x`],
  [
    'a path in backticks',
    task(1, MODEL, '- Files: `lib/csv.ts`', CRITERIA),
    'task 1: "- Files:" takes plain paths, not markup: `lib/csv.ts`',
  ],
  [
    'a path in bold',
    task(1, MODEL, '- Files: **lib/csv.ts**', CRITERIA),
    'task 1: "- Files:" takes plain paths, not markup: **lib/csv.ts**',
  ],
  [
    'a file named twice',
    task(1, MODEL, '- Files: lib/csv.ts, ./lib/csv.ts, test/csv.test.ts', TESTS, CRITERIA),
    'task 1: "- Files:" lists lib/csv.ts twice',
  ],
  [
    'a criterion named twice',
    task(1, MODEL, FILES, TESTS, '- Criteria: C1, C2, C1'),
    'task 1: "- Criteria:" lists C1 twice',
  ],
  ['no tests line', task(1, MODEL, FILES, CRITERIA), 'task 1 has no "- Tests:" line'],
  [
    'a test file missing from the files',
    task(1, MODEL, FILES, '- Tests: test/a.test.ts', CRITERIA),
    'task 1: test/a.test.ts is under "- Tests:" but not "- Files:"',
  ],
  [
    'a test path in backticks',
    task(1, MODEL, FILES, '- Tests: `test/csv.test.ts`', CRITERIA),
    'task 1: "- Tests:" takes plain paths, not markup: `test/csv.test.ts`',
  ],
  [
    'a test file named twice',
    task(1, MODEL, FILES, '- Tests: test/csv.test.ts, ./test/csv.test.ts', CRITERIA),
    'task 1: "- Tests:" lists test/csv.test.ts twice',
  ],
  [
    'an empty tests line',
    task(1, MODEL, FILES, '- Tests:', CRITERIA),
    'task 1: "- Tests:" is a comma-separated list with no empty entry',
  ],
  [
    'none beside a test file',
    task(1, MODEL, FILES, '- Tests: none, test/csv.test.ts', CRITERIA),
    'task 1: "- Tests: none" stands alone: remove none, or the paths beside it',
  ],
] as const) {
  test(`readPlan: ${what} is refused`, () => {
    assert.deepEqual(readPlan(markdown, AGAINST), { refused: reason });
  });
}

test('readPlan: an unclosed code block is refused, not silently skipped', () => {
  assert.deepEqual(readPlan(`${WHOLE}\n\`\`\`\n### Task 2: hidden`, AGAINST), {
    refused: 'the code block opened on line 6 is never closed',
  });
});
