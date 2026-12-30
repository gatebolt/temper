import assert from 'node:assert/strict';
import { test } from 'node:test';
import { docsOwnerProblems } from '../lib/team/core/decisions/docs-owner-checks.ts';
import { readAcceptedPlan, readPlan, type Plan } from '../lib/team/core/plan.ts';
import type { DocsCriterion, Note } from '../lib/team/core/types.ts';
import { planWith } from './helpers/follow-card.ts';
import { PLAN_OF_THREE, TASK_1_FINISHED, taskFor } from './helpers/split-card.ts';

const AGAINST = {
  cardType: 'story',
  designFiles: null,
  criteria: ['C1', 'C2'],
  mustCover: ['C1', 'C2'],
} as const satisfies Parameters<typeof readPlan>[1];
const TASK_LINES = ['- Model: Sonnet — a new module', '- Files: lib/csv.ts', '- Tests: test/csv.test.ts'];
const TASK_1 = ['### Task 1: write it', ...TASK_LINES, '- Criteria: C1'].join('\n');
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
  ['free text beside the line', ['These need no code.', '', LINE, 'That is all.'], [EXPLAINED]],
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
  assert.deepEqual(docsCriteriaOf(TASK_1.replace('C1', 'C1, C2')), []);
});

test('the section ends at the next heading, so a list under that one is not read', () => {
  assert.deepEqual(docsCriteriaOf(planOf(section(LINE), '#### Notes', '- keep it short', TASK_1)), [EXPLAINED]);
});

test('a section in a code block or a comment is not read', () => {
  const hidden = ['```', section('- C2'), '```', '<!--', section('- C2'), '-->'];
  assert.deepEqual(docsCriteriaOf(planOf(...hidden, TASK_1.replace('C1', 'C1, C2'))), []);
});

const SHAPE = 'a line for the Tech writer is "- <criterion> — <doc file> — <what>"';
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
    `${SHAPE}: - C2 — README.md, CHANGELOG.md — x`,
    [],
  ],
  ['a line that names no criterion', planOf(section('- docs — a.md — x'), TASK_1), `${SHAPE}: - docs — a.md — x`, []],
  ['a code file', planOf(section('- C2 — src/a.ts — x'), TASK_1), `C2: src/a.ts ${NOT_A_DOC}: give C2 to a task`, []],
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
    planOf(section('Nothing.'), TASK_1),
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
    refused: `3 problems: (1) task 1 has no "- Model:" line; (2) ${SHAPE}: - C2 — README.md; (3) C2: src/a.ts ${NOT_A_DOC}: give C2 to a task`,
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
const ownerProblems = (
  after: Plan,
  progress: Parameters<typeof docsOwnerProblems>[1]['progress'],
  note: Note | null = null,
) => docsOwnerProblems(after, { known: KNOWN, note, pieces: null, progress });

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
  const about = { role: 'check', task: 'card', round: 1 } as const;
  const note: Note = { from: 'check', to: 'tech-lead', about, reason: 'question', questions: ['And C4?'] };
  const progress = { ...FIRST_FINISHED, plan: planWith(PLAN_OF_THREE.slice(0, 2), docsFor('C3')) };
  const after = planWith(PLAN_OF_THREE.slice(0, 2), docsFor('C1', 'C3', 'C4'));
  const isNew =
    'is new for the Tech writer, but the question is about the whole card: leave the plan as it is, and put the work in your answer';
  assert.deepEqual(ownerProblems(after, progress, note), [`C1 ${isNew}`, `C4 ${isNew}`]);
  const aboutTask: Note = { ...note, about: { ...about, task: 2 } };
  assert.deepEqual(ownerProblems(planWith(after.tasks, docsFor('C3', 'C4')), progress, aboutTask), []);
});
