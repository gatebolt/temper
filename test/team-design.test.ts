import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDesign } from '../lib/team/core/design.ts';

const EXISTING = new Set(['lib/old.ts', 'Makefile']);
const SHAPE = 'a file line is "<path> — new|change — <job>"';

test('readDesign: file lines are read and every other line is ignored', () => {
  const markdown = [
    '# Export CSV',
    '',
    'The export is built in one module - nothing else moves.',
    '    export --> writer',
    'lib/csv.ts — new — writes the rows',
    './lib/old.ts – change – calls the writer  ',
    '',
  ].join('\n');
  assert.deepEqual(readDesign(markdown, EXISTING), [
    { path: 'lib/csv.ts', change: 'new', job: 'writes the rows' },
    { path: 'lib/old.ts', change: 'change', job: 'calls the writer' },
  ]);
});

for (const [what, line] of [
  ['another change word', 'lib/csv.ts — added — writes'],
  ['a capitalised change word', 'lib/csv.ts — New — writes'],
  ['no job', 'lib/csv.ts — new'],
  ['a hyphen for the first dash', 'lib/csv.ts - new — writes'],
  ['a hyphen for the second dash', 'lib/csv.ts — new - writes'],
  ['a list dash before the path', '- lib/csv.ts — new — writes'],
  ['backticks around the path', '`lib/csv.ts` — new — writes'],
] as const) {
  test(`readDesign: ${what} is refused`, () => {
    const markdown = `lib/a.ts — new — a\n${line}\n`;
    assert.deepEqual(readDesign(markdown, EXISTING), { refused: `${SHAPE}: ${line}` });
  });
}

for (const [what, markdown, reason] of [
  ['a design with no file', '# Export CSV\nsome prose\n', 'the design lists no file; a file line is "<path> — new|change — <job>"'],
  ['a change of a missing file', 'lib/csv.ts — change — x', 'lib/csv.ts is marked change, but the repo has no such file'],
  ['a new file that exists', './Makefile — new — x', 'Makefile is marked new, but the repo already has it'],
  ['a path listed twice', 'lib/csv.ts — new — x\n./lib/csv.ts — new — y', 'lib/csv.ts is listed twice'],
] as const) {
  test(`readDesign: ${what} is refused`, () => {
    assert.deepEqual(readDesign(markdown, EXISTING), { refused: reason });
  });
}
