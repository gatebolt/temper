import assert from 'node:assert/strict';
import { test } from 'node:test';
import { designFilesIn, fileOutsideDesign, readDesign } from '../lib/team/core/design.ts';

const EXISTING = new Set(['lib/old.ts', 'Makefile']);
const SHAPE = 'a file line is "<path> — new|change — <job>"';
const WRITE_ONE = 'write one that lists each file as "- <path> — new|change — <job>"';

function filesSection(...lines: string[]): string {
  return ['# Export CSV', '', '## Files', '', ...lines, ''].join('\n');
}

test('readDesign: file lines are read, and a plain paragraph beside them is prose', () => {
  const markdown = filesSection(
    'The export is built in one module - nothing else moves.',
    '`src/a.ts`: stays as it is.',
    '',
    'lib/csv.ts — new — writes the rows',
    './lib/old.ts – change – calls the writer  ',
  );
  assert.deepEqual(readDesign(markdown, EXISTING), [
    { path: 'lib/csv.ts', change: 'new', job: 'writes the rows' },
    { path: 'lib/old.ts', change: 'change', job: 'calls the writer' },
  ]);
});

test('designFilesIn: the files of an accepted design are read, whatever the repo has by now', () => {
  const design = filesSection('- lib/old.ts — new — it is there since', '- ./lib/gone.ts — change — it is gone');
  assert.deepEqual(designFilesIn(design), ['lib/old.ts', 'lib/gone.ts']);
  assert.ok('refused' in designFilesIn('# Export CSV'));
});

for (const marker of ['- ', '* ', '1. ']) {
  test(`readDesign: a file line written as a "${marker.trim()}" list item is read`, () => {
    assert.deepEqual(readDesign(filesSection(`${marker}lib/csv.ts — new — writes the rows`), EXISTING), [
      { path: 'lib/csv.ts', change: 'new', job: 'writes the rows' },
    ]);
  });
}

test('readDesign: a list item under another heading is prose, before the files or after them', () => {
  const markdown = [
    '## Decisions',
    '- lib/b.ts — new — was not needed',
    filesSection('- lib/a.ts — new — a'),
    '## Interfaces',
    '- `src/greet.ts`: unchanged. The command calls the existing `welcome(name)`.',
  ].join('\n');
  assert.deepEqual(readDesign(markdown, EXISTING), [{ path: 'lib/a.ts', change: 'new', job: 'a' }]);
});

test('readDesign: the files under a smaller heading in the section are read', () => {
  const markdown = filesSection('### Code', '- lib/a.ts — new — a', '### Tests', '- test/a.test.ts — new — tests a');
  assert.deepEqual(readDesign(markdown, EXISTING), [
    { path: 'lib/a.ts', change: 'new', job: 'a' },
    { path: 'test/a.test.ts', change: 'new', job: 'tests a' },
  ]);
});

test('readDesign: a file line in an HTML comment or a code block is skipped', () => {
  const markdown = filesSection(
    '- lib/csv.ts — new — writes the rows',
    '<!-- - lib/b.ts — new — x -->',
    '<!--',
    '- lib/c.ts new',
    '-->',
    '```',
    '- lib/x.ts : new',
    '```',
    '~~~',
    '- lib/y.ts — new — y',
    '~~~',
  );
  assert.deepEqual(readDesign(markdown, EXISTING), [{ path: 'lib/csv.ts', change: 'new', job: 'writes the rows' }]);
});

for (const [what, markdown, reason] of [
  ['no Files section', '- lib/a.ts — new — a', `the design has no "## Files" section; ${WRITE_ONE}`],
  [
    'two Files sections',
    filesSection('- lib/a.ts — new — a') + filesSection('- lib/b.ts — new — b'),
    `the design has more than one "## Files" section; ${WRITE_ONE}`,
  ],
  ['no file in its Files section', filesSection('some prose'), `the design lists no file; ${SHAPE}`],
  [
    'a change of a missing file',
    filesSection('- lib/csv.ts — change — x'),
    'lib/csv.ts is marked change, but the repo had no such file before this card',
  ],
  [
    'a new file that exists',
    filesSection('- ./Makefile — new — x'),
    'Makefile is marked new, but the repo already has it',
  ],
  [
    'a path listed twice',
    filesSection('- lib/csv.ts — new — x', '- ./lib/csv.ts — new — y'),
    'lib/csv.ts is listed twice',
  ],
  [
    'an unclosed code block',
    filesSection('- lib/a.ts — new — a', '```', '- lib/b.ts — new — b'),
    'the code block opened on line 6 is never closed',
  ],
] as const) {
  test(`readDesign: a design with ${what} is refused`, () => {
    assert.deepEqual(readDesign(markdown, EXISTING), { refused: reason });
  });
}

for (const line of [
  'lib/csv.ts — added — writes',
  'lib/csv.ts — New — writes',
  'lib/csv.ts — new',
  'lib/csv.ts - new — writes',
  'lib/csv.ts — new - writes',
  '`lib/csv.ts` — new — writes',
  '**lib/csv.ts** — new — writes',
  'lib/x.ts—new—job',
  'lib/x.ts : new — w',
  'lib/my file.ts — new — w',
  'lib/b.ts',
  '`src/greet.ts`: unchanged.',
]) {
  test(`readDesign: the list item "${line}" is refused, not dropped`, () => {
    const markdown = filesSection('- lib/a.ts — new — a', `- ${line}`);
    assert.deepEqual(readDesign(markdown, EXISTING), { refused: `${SHAPE}: ${line}` });
  });
}

for (const row of ['| lib/x.ts — new — j', '| lib/x.ts | new | j |', '| Path | Change | Job |']) {
  test(`readDesign: the table row "${row}" is refused, not dropped`, () => {
    const markdown = filesSection('- lib/a.ts — new — a', '', row);
    assert.deepEqual(readDesign(markdown, EXISTING), { refused: `${SHAPE}: ${row}` });
  });
}

test('fileOutsideDesign: the first file the design does not list, written with or without ./', () => {
  assert.equal(fileOutsideDesign(['lib/a.ts', 'lib/b.ts'], ['./lib/a.ts']), 'lib/b.ts');
  assert.equal(fileOutsideDesign(['lib/a.ts'], ['./lib/a.ts']), undefined);
  assert.equal(fileOutsideDesign(['lib/a.ts'], null), undefined);
});
