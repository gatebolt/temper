import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileOutsideDesign, readDesign } from '../lib/team/core/design.ts';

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

for (const marker of ['- ', '* ']) {
  test(`readDesign: a file line written as a "${marker.trim()}" list item is read`, () => {
    assert.deepEqual(readDesign(`${marker}lib/csv.ts — new — writes the rows\n`, EXISTING), [
      { path: 'lib/csv.ts', change: 'new', job: 'writes the rows' },
    ]);
  });
}

test('readDesign: a file line in an HTML comment is skipped', () => {
  const markdown = 'lib/csv.ts — new — writes the rows\n<!-- lib/b.ts — new — x -->\n<!--\nlib/c.ts new\n-->\n';
  assert.deepEqual(readDesign(markdown, EXISTING), [{ path: 'lib/csv.ts', change: 'new', job: 'writes the rows' }]);
});

for (const [what, line] of [
  ['another change word', 'lib/csv.ts — added — writes'],
  ['a capitalised change word', 'lib/csv.ts — New — writes'],
  ['no job', 'lib/csv.ts — new'],
  ['a hyphen for the first dash', 'lib/csv.ts - new — writes'],
  ['a hyphen for the second dash', 'lib/csv.ts — new - writes'],
  ['backticks around the path', '`lib/csv.ts` — new — writes'],
] as const) {
  test(`readDesign: ${what} is refused`, () => {
    const markdown = `lib/a.ts — new — a\n${line}\n`;
    assert.deepEqual(readDesign(markdown, EXISTING), { refused: `${SHAPE}: ${line}` });
  });
}

for (const [what, markdown, reason] of [
  [
    'a design with no file',
    '# Export CSV\nsome prose\n',
    'the design lists no file; a file line is "<path> — new|change — <job>"',
  ],
  [
    'a change of a missing file',
    'lib/csv.ts — change — x',
    'lib/csv.ts is marked change, but the repo has no such file',
  ],
  ['a new file that exists', './Makefile — new — x', 'Makefile is marked new, but the repo already has it'],
  ['a path listed twice', 'lib/csv.ts — new — x\n./lib/csv.ts — new — y', 'lib/csv.ts is listed twice'],
] as const) {
  test(`readDesign: ${what} is refused`, () => {
    assert.deepEqual(readDesign(markdown, EXISTING), { refused: reason });
  });
}

for (const line of [
  'lib/x.ts—new—job',
  'lib/x.ts -- new -- w',
  'lib/x.ts : new — w',
  'lib/x.ts, new, w',
  'lib/x.ts  (new) — w',
  'lib/my file.ts — new — w',
  '| lib/x.ts — new — j',
  '**lib/x.ts** — new — w',
  'README.md — added — w',
  '`README.md` — added — w',
  'Makefile - Change - w',
  'lib/b.ts new — b',
  'lib/b.ts change b',
  '`lib/b.ts` new b',
  'lib/b.ts → new → b',
]) {
  test(`readDesign: the mistyped file line "${line}" is refused, not dropped`, () => {
    assert.deepEqual(readDesign(`lib/a.ts — new — a\n${line}\n`, EXISTING), { refused: `${SHAPE}: ${line}` });
  });
}

test('readDesign: prose with a dash and fenced lines are ignored', () => {
  const markdown = [
    'Note — the writer is shared',
    'CLI — the entry point',
    '- api —> db',
    'See https://example.com — the format',
    'A new module, e.g. a writer — nothing else.',
    '```',
    'foo — bar',
    'lib/x.ts : new',
    '```',
    '~~~',
    'lib/y.ts — new — y',
    '~~~',
    'lib/a.ts — new — a',
  ].join('\n');
  assert.deepEqual(readDesign(markdown, EXISTING), [{ path: 'lib/a.ts', change: 'new', job: 'a' }]);
});

const SKILL_PROSE = '  `.claude/skills/qa/SKILL.md` is test tooling, outside the card.';

for (const line of [SKILL_PROSE, '`src/a.ts` stays as it is.']) {
  test(`readDesign: the sentence "${line.trim()}" that starts with a path is prose`, () => {
    assert.deepEqual(readDesign(`lib/a.ts — new — a\n${line}\n`, EXISTING), [
      { path: 'lib/a.ts', change: 'new', job: 'a' },
    ]);
  });
}

test('readDesign: a design whose Decisions section names a path in a sentence reads fine', () => {
  const markdown = ['## Files', '- lib/a.ts — new — a', '## Decisions', SKILL_PROSE].join('\n');
  assert.deepEqual(readDesign(markdown, EXISTING), [{ path: 'lib/a.ts', change: 'new', job: 'a' }]);
});

test('readDesign: an unclosed code block is refused, not silently skipped', () => {
  assert.deepEqual(readDesign('lib/a.ts — new — a\n```\nlib/b.ts — new — b\n', EXISTING), {
    refused: 'the code block opened on line 2 is never closed',
  });
});

test('fileOutsideDesign: the first file the design does not list, written with or without ./', () => {
  assert.equal(fileOutsideDesign(['lib/a.ts', 'lib/b.ts'], ['./lib/a.ts']), 'lib/b.ts');
  assert.equal(fileOutsideDesign(['lib/a.ts'], ['./lib/a.ts']), undefined);
  assert.equal(fileOutsideDesign(['lib/a.ts'], null), undefined);
});
