import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLines } from '../lib/team/core/handoff-lines.ts';

const HEADER_LINES = ['from: engineer', 'to: watcher', 'about: task 2, round 1'];
const header = { from: 'engineer', to: 'watcher', about: 'task 2, round 1' };

function handoff(...lines: string[]): string {
  return lines.join('\n');
}

test('readLines: a value key is a string and a key with items is a list', () => {
  const read = readLines(
    handoff(...HEADER_LINES, 'commit: a1b2c3d', 'tests:', '- node --test — 3 pass', '- pnpm lint — clean', '', 'done'),
  );
  assert.deepEqual(read, {
    header,
    fields: { commit: 'a1b2c3d', tests: ['node --test — 3 pass', 'pnpm lint — clean'] },
    questions: [],
    stuck: null,
  });
});

test('readLines: trailing spaces and blank lines around done are allowed', () => {
  const read = readLines(handoff(...HEADER_LINES, 'commit: a1b2c3d  ', '', 'done  ', '', '  ', ''));
  assert.deepEqual(read, { header, fields: { commit: 'a1b2c3d' }, questions: [], stuck: null });
});

for (const [what, text] of [
  ['nothing', ''],
  ['another last line', handoff('done', 'commit: a1b2c3d')],
  ['an indented done', handoff('commit: a1b2c3d', '  done')],
  ['a stuck error and no done', handoff('stuck: pnpm test', 'Error: boom')],
]) {
  test(`readLines: ${what} is refused for the missing done line`, () => {
    assert.deepEqual(readLines(text), { refused: 'no done line at the end' });
  });
}

test('readLines: question items and question values are collected in order, outside the fields', () => {
  const read = readLines(
    handoff(...HEADER_LINES, 'question:', '- which database?', '- which port?', 'question: keep the old flag?', 'done'),
  );
  assert.deepEqual(read, {
    header,
    fields: {},
    questions: ['which database?', 'which port?', 'keep the old flag?'],
    stuck: null,
  });
});

test('readLines: everything from stuck to the final done is the error, kept exactly', () => {
  const error = [
    'pnpm test failed',
    'Error: boom',
    '- at foo (x.js:1)',
    'cause: x',
    '',
    'done',
    'Commit: no',
    '    indented  ',
  ];
  const read = readLines(
    handoff(...HEADER_LINES, 'commit: a1b2c3d', `stuck: ${error[0]}`, ...error.slice(1), '', '', 'done', ''),
  );
  assert.deepEqual(read, { header, fields: { commit: 'a1b2c3d' }, questions: [], stuck: { error: error.join('\n') } });
});

test('readLines: an error may start on the line after stuck', () => {
  const read = readLines(handoff(...HEADER_LINES, 'stuck:', 'Error: boom', 'done'));
  assert.deepEqual(read, { header, fields: {}, questions: [], stuck: { error: 'Error: boom' } });
});

for (const [what, toLines, to] of [
  ['with items', ['to:', '- architect', '- tech-lead'], ['architect', 'tech-lead']],
  ['with a value and items', ['to: architect', '- tech-lead'], ['architect', 'tech-lead']],
  ['with nothing', ['to:'], []],
] satisfies [string, string[], string[]][]) {
  test(`readLines: a header line ${what} is kept as a list, for the header check to refuse`, () => {
    const read = readLines(handoff('from: engineer', ...toLines, 'about: task 2, round 1', 'done'));
    assert.deepEqual('header' in read && read.header.to, to);
  });
}

const HEADER_FIRST = 'a handoff starts with from, to, about';

const REFUSED: [what: string, lines: string[], reason: string][] = [
  ['a key with no value and no items', [...HEADER_LINES, 'commit:', 'done'], 'commit is empty'],
  ['a question with nothing', [...HEADER_LINES, 'question:', '', 'done'], 'question is empty'],
  ['a stuck with no error', [...HEADER_LINES, 'stuck: ', '', 'done'], 'stuck is empty'],
  ['a key with a value and items', [...HEADER_LINES, 'tests: all', '- a', 'done'], 'tests has a value and items'],
  ['a key given twice', [...HEADER_LINES, 'commit: a', 'commit: b', 'done'], 'commit is given twice'],
  ['a capitalised key', ['Commit: a1b2c3d', 'done'], 'keys are lowercase: Commit'],
  ['prose', ['I fixed it.', 'done'], 'not a key, item or blank line: I fixed it.'],
  ['a key with no space before its value', ['commit:a1b', 'done'], 'not a key, item or blank line: commit:a1b'],
  ['an indented item', ['tests:', '  - a', 'done'], 'not a key, item or blank line:   - a'],
  ['an item without a space', ['tests:', '-a', 'done'], 'not a key, item or blank line: -a'],
  ['an item under no key', ['- a', 'done'], 'item under no key: - a'],
  ['no header', ['commit: a1b2c3d', 'done'], HEADER_FIRST],
  ['a stuck handoff with no header', ['stuck: boom', 'done'], HEADER_FIRST],
  ['a header with a line missing', ['from: engineer', 'to: watcher', 'commit: a1b2c3d', 'done'], HEADER_FIRST],
  ['a header in another order', ['to: watcher', 'from: engineer', 'about: task 2, round 1', 'done'], HEADER_FIRST],
  ['a question before the header', ['question: why?', ...HEADER_LINES, 'done'], HEADER_FIRST],
  ['a header line given twice', [...HEADER_LINES, 'to: user', 'done'], 'to is given twice'],
  ['an earlier done', ['done', 'commit: a', 'done'], 'not a key, item or blank line: done'],
];

for (const [what, lines, reason] of REFUSED) {
  test(`readLines: ${what} is refused`, () => {
    assert.deepEqual(readLines(handoff(...lines)), { refused: reason });
  });
}
