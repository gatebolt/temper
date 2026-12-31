import assert from 'node:assert/strict';
import { test } from 'node:test';
import { docsOwnerProblems } from '../lib/team/core/decisions/docs-owner-checks.ts';
import { readAcceptedPlan, type Plan } from '../lib/team/core/plan.ts';
import type { DocsCriterion, Note } from '../lib/team/core/types.ts';
import { planWith } from './helpers/follow-card.ts';
import { PLAN_OF_THREE, TASK_1_FINISHED, taskFor } from './helpers/split-card.ts';
import { readPlan } from './helpers/read-plan.ts';

const AGAINST = {
  cardType: 'story',
  designFiles: null,
  criteria: ['C1', 'C2'],
  mustCover: ['C1', 'C2'],
  note: null,
} as const satisfies Parameters<typeof readPlan>[1];
const TASK_LINES = [
  '- Model: Sonnet — a new module',
  '- Files: lib/csv.ts',
  '- Tests: test/csv.test.ts',
  '- Proof: node --test test/csv.test.ts',
];
const TASK_1 = ['### Task 1: write it', ...TASK_LINES, '- Criteria: C1'].join('\n');
const COVERS_BOTH = TASK_1.replace('C1', 'C1, C2');
const HEADING = '## For the Tech writer';
const LINE = '- C2 — ./README.md — explain the export';
const EXPLAINED: DocsCriterion = { id: 'C2', file: 'README.md', what: 'explain the export' };
const X: DocsCriterion = { id: 'C2', file: 'README.md', what: 'x' };

const section = (...lines: string[]) => [HEADING, '', ...lines, ''].join('\n');
const planOf = (...parts: string[]) => parts.join('\n');

function docsCriteriaOf(markdown: string, read = readPlan(markdown, AGAINST)): readonly DocsCriterion[] {
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  assert.deepEqual(
    read.tasks.map(({ n }) => n),
    [1],
  );
  return read.docsCriteria;
}

for (const [what, lines, expected] of [
  ['one line', [LINE], [EXPLAINED]],
  [
    'a line for each of two files',
    [LINE, '- C2 — CHANGELOG.md — name the export'],
    [EXPLAINED, { id: 'C2', file: 'CHANGELOG.md', what: 'name the export' }],
  ],
  [
    'indented lines that go on with it',
    ['- C2 — README.md —', '  explain', '\t- the export'],
    [{ ...EXPLAINED, what: 'explain - the export' }],
  ],
  [
    'blank lines around it',
    ['', LINE, '', '', '- C2 — docs/__intro__.md — x'],
    [EXPLAINED, { id: 'C2', file: 'docs/__intro__.md', what: 'x' }],
  ],
  ['a file name with brackets', ['- C2 — docs/[slug].md — x'], [{ id: 'C2', file: 'docs/[slug].md', what: 'x' }]],
  ...['---', '***', '___', '----------', '- - -', '  ---'].map(
    (rule) =>
      [
        `the rule ${rule} below it and between two lines`,
        [LINE, rule, '- C2 — docs/a.md — x', '', rule],
        [EXPLAINED, { ...X, file: 'docs/a.md' }],
      ] as [string, string[], DocsCriterion[]],
  ),
  ['an en dash', ['- C2 – README.md – explain the export'], [EXPLAINED]],
  [
    'a dash in what to write',
    ['- C2 — docs/a.txt — explain it — with an example'],
    [{ id: 'C2', file: 'docs/a.txt', what: 'explain it — with an example' }],
  ],
] satisfies [string, string[], DocsCriterion[]][]) {
  test(`a plan may give a criterion to the Tech writer, with ${what}`, () => {
    assert.deepEqual(docsCriteriaOf(planOf(section(...lines), TASK_1)), expected);
  });
}

test('a plan without the section gives the Tech writer no criteria', () => {
  assert.deepEqual(docsCriteriaOf(COVERS_BOTH), []);
});

test('the section ends at the next heading of its own level or above', () => {
  for (const heading of ['# Plan', '## Notes'])
    assert.deepEqual(docsCriteriaOf(planOf(section(LINE), heading, '- keep it short', TASK_1)), [EXPLAINED]);
});

test('a section in a comment, or in a code block below a task, is not read', () => {
  assert.deepEqual(docsCriteriaOf(planOf('<!--', section('- C2'), '-->', COVERS_BOTH)), []);
  assert.deepEqual(docsCriteriaOf(planOf(COVERS_BOTH, '```', section('- C2'), '```')), []);
});

const SHAPE = 'a line for the Tech writer is "- <criterion> — <doc file> — <what>"';
const FENCED = `lines in a code block are not read: write "${HEADING}" and its lines without the fence`;
const ONE_PATH = 'takes one path without spaces, and a line of its own for each file';
const FROM_ROOT = 'takes a path from the root of the repo, such as docs/export.md';
const NOT_A_DOC = 'is not a doc, which is *.md or under docs/ or examples/';
const NOBODY = 'name it in a task, or under "## For the Tech writer" when only docs are needed';
const RIGHT_HEADING = `the heading for the Tech writer's criteria is "${HEADING}"`;

// With what an accepted plan still gives the Tech writer.
for (const [what, markdown, refused, kept] of [
  ['a line without what to write', planOf(section('- C2 — README.md'), TASK_1), `${SHAPE}: - C2 — README.md`, []],
  ['another list marker', planOf(section('* C2 — README.md — x'), TASK_1), `${SHAPE}: * C2 — README.md — x`, []],
  [
    'two files on one line',
    planOf(section('- C2 — README.md, CHANGELOG.md — x'), TASK_1),
    `for the Tech writer: C2 ${ONE_PATH}: README.md, CHANGELOG.md`,
    [],
  ],
  ...[
    ['README.md;CHANGELOG.md', ONE_PATH],
    ['README.md and CHANGELOG.md', ONE_PATH],
    ['docs/my guide.md', ONE_PATH],
    ['docs/../src/a.ts', FROM_ROOT],
    ['../README.md', FROM_ROOT],
    ['/README.md', FROM_ROOT],
    ['docs/', 'takes a file, not a folder'],
    ['docs', 'takes a file, not a folder'],
    ['[README.md](README.md)', 'takes a plain path, not markup'],
    ['[the readme](README.md)', 'takes a plain path, not markup'],
    ['__README.md__', 'takes a plain path, not markup'],
    ['**README.md**', 'takes a plain path, not markup'],
  ].map(
    ([path, why]) =>
      [
        `the file ${path}`,
        planOf(section(`- C2 — ${path} — x`), TASK_1),
        `for the Tech writer: C2 ${why}: ${path}`,
        [],
      ] as [string, string, string, DocsCriterion[]],
  ),
  ...[
    'These need no code.',
    'C3 — README.md — x',
    '-C3 — README.md — x',
    '• C3 — README.md — x',
    '> C3 — README.md — x',
    '| C3 | README.md | x |',
    '### Notes',
    '--',
  ].map(
    (line) =>
      [
        `the other line ${line}`,
        planOf(section('- C2 — README.md — x', '', line), TASK_1),
        `${SHAPE}: ${line}`,
        [X],
      ] as [string, string, string, DocsCriterion[]],
  ),
  [
    'an indented line for another criterion under an item',
    planOf(section('- C2 — README.md — x', ' - C1 — README.md — x'), TASK_1),
    `${SHAPE}:  - C1 — README.md — x`,
    [X],
  ],
  [
    'an indented line under no item',
    planOf(section('- C2 — README.md — x', '', '  and more'), TASK_1),
    `${SHAPE}:   and more`,
    [X],
  ],
  ['its lines in a code block', planOf(section('```text', '- C2 — README.md — x', '```'), TASK_1), FENCED, []],
  [
    'its lines in two code blocks, one of them under an item',
    planOf(section('- C2 — README.md — x', '  ```', '  - C2 — a.md — x', '  ```', '', '```', 'x', '```'), TASK_1),
    FENCED,
    [X],
  ],
  [
    'the whole section in a code block, as the rules show it',
    planOf('```text', section('- C2 — README.md — x'), '```', COVERS_BOTH),
    FENCED,
    [],
  ],
  [
    'a line that names no criterion',
    planOf(section('- docs — a.md — x'), COVERS_BOTH),
    `${SHAPE}: - docs — a.md — x`,
    [],
  ],
  [
    'a code file',
    planOf(section('- C2 — src/a.ts — x'), TASK_1),
    `C2: src/a.ts ${NOT_A_DOC}: the section is for docs only`,
    [],
  ],
  [
    'a path in backticks',
    planOf(section('- C2 — `README.md` — x'), TASK_1),
    'for the Tech writer: C2 takes a plain path, not markup: `README.md`',
    [],
  ],
  [
    'the same criterion and file twice',
    planOf(section('- C2 — README.md — x', '- C2 — ./README.md — y'), TASK_1),
    'for the Tech writer: C2 — README.md is there twice',
    [X],
  ],
  [
    'the section below a task',
    planOf(TASK_1, '', section('- C2 — README.md — x')),
    `"${HEADING}" goes above the first task`,
    [X],
  ],
  [
    'the section twice',
    planOf(section('- C2 — README.md — x'), section('- C2 — CHANGELOG.md — x'), TASK_1),
    `"${HEADING}" is there twice`,
    [X, { ...X, file: 'CHANGELOG.md' }],
  ],
  [
    'the section above a task and below it',
    planOf(section('- C2 — README.md — x'), TASK_1, section('- C2 — CHANGELOG.md — x')),
    `"${HEADING}" is there twice`,
    [X, { ...X, file: 'CHANGELOG.md' }],
  ],
  [
    'the section with no line',
    planOf(section(), COVERS_BOTH),
    `"${HEADING}" has no line: write one, or leave the section out`,
    [],
  ],
  [
    'the section with only a rule',
    planOf(section('---'), COVERS_BOTH),
    `"${HEADING}" has no line: write one, or leave the section out`,
    [],
  ],
  ...[
    '### For the tech writer',
    '**For the Tech writer**',
    '## For the Tech writer:',
    '## **For the Tech writer**',
  ].map(
    (heading) =>
      [
        `the heading ${heading}`,
        planOf(heading, '- C2 — README.md — x', TASK_1),
        `${RIGHT_HEADING}: ${heading}`,
        [],
      ] as [string, string, string, DocsCriterion[]],
  ),
  [
    'a criterion that is not on the card',
    planOf(section('- C2 — README.md — x', '- C9 — README.md — x'), TASK_1),
    'for the Tech writer: C9 is not a criterion on the card',
    [X, { ...X, id: 'C9' }],
  ],
  ['a criterion that nobody covers', TASK_1, `nobody covers C2: ${NOBODY}`, []],
] satisfies [string, string, string, DocsCriterion[]][]) {
  test(`a plan with ${what} is refused, but not once it was accepted`, () => {
    assert.deepEqual(readPlan(markdown, AGAINST), { refused });
    assert.deepEqual(docsCriteriaOf(markdown, readAcceptedPlan(markdown)), kept);
  });
}

test('each bad line of the section is listed together with the task lines that cannot be read', () => {
  const noModel = TASK_1.replace(`${TASK_LINES[0]}\n`, '');
  assert.deepEqual(readPlan(planOf(section('- C2 — README.md', '- C2 — src/a.ts — x'), noModel), AGAINST), {
    refused: `3 problems: (1) task 1 has no "- Model:" line; (2) ${SHAPE}: - C2 — README.md; (3) C2: src/a.ts ${NOT_A_DOC}: the section is for docs only`,
  });
});

const THREE = { ...AGAINST, criteria: ['C1', 'C2', 'C3'], mustCover: ['C1', 'C2', 'C3'] };
const CODE_LINE = '- C2 — src/a.ts — x';
const CODE_PROBLEM = `C2: src/a.ts ${NOT_A_DOC}: the section is for docs only`;

test('a problem of the section comes first, and hides no other problem of the plan', () => {
  const outside = { ...THREE, designFiles: ['test/csv.test.ts'] };
  assert.deepEqual(readPlan(planOf(section(CODE_LINE), TASK_1), outside), {
    refused: `3 problems: (1) ${CODE_PROBLEM}; (2) task 1: lib/csv.ts is not in the design; (3) nobody covers C3: ${NOBODY}`,
  });
});

for (const [what, markdown, refused] of [
  [
    'a line for two criteria',
    planOf(section('- C2, C3 — README.md — x'), TASK_1),
    `${SHAPE}: - C2, C3 — README.md — x`,
  ],
  [
    'a code block in the section',
    planOf(section('```', '- C2 — README.md — x', '- C3 — README.md — x', '```'), TASK_1),
    FENCED,
  ],
  [
    'the whole section in a code block',
    planOf('```', section('- C2 — README.md — x', '- C3 — README.md — x'), '```', TASK_1),
    FENCED,
  ],
  [
    'a wrong heading',
    planOf('### For the Tech writer', '- C2 — README.md — x', '- C3 — README.md — x', TASK_1),
    `${RIGHT_HEADING}: ### For the Tech writer`,
  ],
] satisfies [string, string, string][]) {
  test(`${what} is one problem, and what it names is not said to be uncovered`, () => {
    assert.deepEqual(readPlan(markdown, THREE), { refused });
  });
}

test('what a refused line only mentions in what to write is still uncovered', () => {
  assert.deepEqual(readPlan(planOf(section(`${CODE_LINE}, unlike C3`), TASK_1), THREE), {
    refused: `2 problems: (1) ${CODE_PROBLEM}; (2) nobody covers C3: ${NOBODY}`,
  });
});

test('the lines under a wrong heading are read too, so a second problem there is said at once', () => {
  assert.deepEqual(readPlan(planOf('### For the Tech writer', CODE_LINE, TASK_1), AGAINST), {
    refused: `2 problems: (1) ${RIGHT_HEADING}: ### For the Tech writer; (2) ${CODE_PROBLEM}`,
  });
});

test('a badly written task heading ends the section, so its lines are not called lines for the Tech writer', () => {
  const badHeading = TASK_1.replace('### Task 1: write it', '**Task 1: write it**');
  assert.deepEqual(readPlan(planOf(section(LINE), badHeading), AGAINST), {
    refused: 'a task heading is "### Task N: <name>": **Task 1: write it**',
  });
});

const docsFor = (...ids: string[]) => ids.map((id) => ({ ...X, id }));
const KNOWN = ['C1', 'C2', 'C3', 'C4'];
const NOTHING_BUILT = { plan: null, events: [] };
const FIRST_FINISHED = { plan: planWith(PLAN_OF_THREE), events: TASK_1_FINISHED };
const ABOUT_CARD: Note = {
  from: 'check',
  to: 'tech-lead',
  about: { role: 'check', task: 'card', round: 1 },
  reason: 'question',
  questions: ['And C4?'],
};
const ownerProblems = (
  after: Plan,
  progress: Parameters<typeof docsOwnerProblems>[1]['progressBeforePlan'],
  note: Note | null = null,
) =>
  docsOwnerProblems(after, { nameable: KNOWN, note, pieces: null, isSplitWrong: false, progressBeforePlan: progress });

for (const [what, after, progress, problems] of [
  ['of its own is fine', planWith([taskFor(1, 'C1')], docsFor('C2')), NOTHING_BUILT, []],
  [
    'that a task has too is refused',
    planWith([taskFor(1, 'C1', 'C2')], docsFor('C2')),
    NOTHING_BUILT,
    ['C2 is given to task 1 and to the Tech writer: keep one'],
  ],
  [
    'that two tasks have too is refused once, naming both',
    planWith([taskFor(1, 'C2'), taskFor(2, 'C2')], [...docsFor('C2'), { ...X, file: 'CHANGELOG.md' }]),
    NOTHING_BUILT,
    ['C2 is given to task 1 and task 2 and to the Tech writer: keep one'],
  ],
  [
    'that a finished task has can only leave the section',
    planWith(PLAN_OF_THREE, docsFor('C1')),
    FIRST_FINISHED,
    [`C1 is in task 1, which is finished, so take it out of "${HEADING}"`],
  ],
  [
    'that was taken out of a finished task can only leave the section too',
    planWith([taskFor(1, 'C2'), ...PLAN_OF_THREE.slice(1)], docsFor('C1')),
    FIRST_FINISHED,
    [`C1 is in task 1, which is finished, so take it out of "${HEADING}"`],
  ],
  [
    'that is not on the card is left to the check of the plan',
    planWith([taskFor(1, 'C9')], docsFor('C9')),
    NOTHING_BUILT,
    [],
  ],
] satisfies [string, Plan, Parameters<typeof ownerProblems>[1], string[]][]) {
  test(`a criterion for the Tech writer ${what}`, () => {
    assert.deepEqual(ownerProblems(after, progress), problems);
  });
}

test('an answer about the whole card gives the Tech writer no criterion that the plan before did not', () => {
  const progress = { ...FIRST_FINISHED, plan: planWith(PLAN_OF_THREE.slice(0, 2), docsFor('C3')) };
  const after = planWith(PLAN_OF_THREE.slice(0, 2), docsFor('C1', 'C3', 'C4'));
  const isNew =
    'is new for the Tech writer, but the question is about the whole card: take it out of "## For the Tech writer". If a task had it, name it there again; if not, put that work in your answer';
  assert.deepEqual(ownerProblems(after, progress, ABOUT_CARD), [`C1 ${isNew}`, `C4 ${isNew}`]);
  const aboutTask: Note = { ...ABOUT_CARD, about: { ...ABOUT_CARD.about, task: 2 } };
  assert.deepEqual(ownerProblems(planWith(after.tasks, docsFor('C3', 'C4')), progress, aboutTask), []);
});

test('an answer about the whole card gives the Tech writer no new file for a criterion that is theirs', () => {
  const progress = { ...FIRST_FINISHED, plan: planWith(PLAN_OF_THREE.slice(0, 2), docsFor('C3')) };
  const files = ['README.md', 'CHANGELOG.md', 'docs/export.md'];
  const after = planWith(
    PLAN_OF_THREE.slice(0, 2),
    files.map((file) => ({ ...X, id: 'C3', file })),
  );
  const isNew =
    'is new for the Tech writer, but the question is about the whole card: take it out of "## For the Tech writer". If a task had it, name it there again; if not, put that work in your answer';
  assert.deepEqual(ownerProblems(after, progress, ABOUT_CARD), [
    `C3 — CHANGELOG.md ${isNew}`,
    `C3 — docs/export.md ${isNew}`,
  ]);
  const aboutTask: Note = { ...ABOUT_CARD, about: { ...ABOUT_CARD.about, task: 2 } };
  assert.deepEqual(ownerProblems(after, progress, aboutTask), []);
});

test('an answer about the whole card with a criterion that nobody covers is not told to cover it in the plan', () => {
  assert.deepEqual(readPlan(TASK_1, { ...AGAINST, note: ABOUT_CARD }), {
    refused:
      'nobody covers C2, but the question is about the whole card: keep what the plan had for it, or else put the plan back as it was, and put that work in your answer',
  });
});
