import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLines } from '../lib/team/core/handoff-lines.ts';
import { startLines } from './helpers/handoff-text.ts';

function handoff(...lines: string[]): string {
  return lines.join('\n');
}

const START = startLines('engineer');
const HEADER = { from: 'engineer', to: 'watcher', about: 'the whole card, round 1' };
const STARTED = { header: HEADER, summary: 'Did the job.' };

test('readLines: a value key is a string and a key with items is a list', () => {
  const read = readLines(
    handoff(...START, 'commit: a1b2c3d', 'tests:', '- node --test — 3 pass', '- pnpm lint — clean', '', 'done'),
  );
  assert.deepEqual(read, {
    ...STARTED,
    fields: { commit: 'a1b2c3d', tests: ['node --test — 3 pass', 'pnpm lint — clean'] },
    questions: [],
    stuck: null,
  });
});

test('readLines: trailing spaces and blank lines around done are allowed', () => {
  const read = readLines(handoff(...START, 'commit: a1b2c3d  ', '', 'done  ', '', '  ', ''));
  assert.deepEqual(read, { ...STARTED, fields: { commit: 'a1b2c3d' }, questions: [], stuck: null });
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
    handoff(...START, 'question:', '- which database?', '- which port?', 'question: keep the old flag?', 'done'),
  );
  assert.deepEqual(read, {
    ...STARTED,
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
    handoff(...START, 'commit: a1b2c3d', `stuck: ${error[0]}`, ...error.slice(1), '', '', 'done', ''),
  );
  assert.deepEqual(read, {
    ...STARTED,
    fields: { commit: 'a1b2c3d' },
    questions: [],
    stuck: { error: error.join('\n') },
  });
});

test('readLines: an error may start on the line after stuck', () => {
  const read = readLines(handoff(...START, 'stuck:', 'Error: boom', 'done'));
  assert.deepEqual(read, { ...STARTED, fields: {}, questions: [], stuck: { error: 'Error: boom' } });
});

const REFUSED: [what: string, lines: string[], reason: string][] = [
  ['a key with no value and no items', ['commit:', 'done'], 'commit is empty'],
  ['a question with nothing', ['question:', '', 'done'], 'question is empty'],
  ['a stuck with no error', ['stuck: ', '', 'done'], 'stuck is empty'],
  ['a key with a value and items', ['tests: all', '- a', 'done'], 'tests has a value and items'],
  ['a key given twice', ['commit: a', 'commit: b', 'done'], 'commit is given twice'],
  ['a capitalised key', ['Commit: a1b2c3d', 'done'], 'keys are lowercase: Commit'],
  ['prose', ['I fixed it.', 'done'], 'not a key, item or blank line: I fixed it.'],
  ['a key with no space before its value', ['commit:a1b', 'done'], 'not a key, item or blank line: commit:a1b'],
  ['an indented item', ['tests:', '  - a', 'done'], 'not a key, item or blank line:   - a'],
  ['an item without a space', ['tests:', '-a', 'done'], 'not a key, item or blank line: -a'],
  ['an earlier done', ['done', 'commit: a', 'done'], 'not a key, item or blank line: done'],
];

for (const [what, lines, reason] of REFUSED) {
  test(`readLines: ${what} is refused`, () => {
    assert.deepEqual(readLines(handoff(...START, ...lines)), { refused: reason });
  });
}

test('readLines: an item under no key is refused', () => {
  assert.deepEqual(readLines(handoff('- a', 'done')), { refused: 'item under no key: - a' });
});
