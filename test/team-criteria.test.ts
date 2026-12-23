import assert from 'node:assert/strict';
import { test } from 'node:test';
import { criteriaOf } from '../lib/team/core/criteria.ts';

function card(...criteria: string[]): string {
  return ['As a user, I want to export.', '', '## Acceptance criteria', '', ...criteria, ''].join('\n');
}

test('the numbers of the criteria are read, ticked or not', () => {
  assert.deepEqual(criteriaOf(card('- [ ] C1: a', '- [x] C2: b')), ['C1', 'C2']);
});

test('only the checkboxes of the acceptance criteria section count', () => {
  const description = [
    '- [ ] before',
    card('Each one is tried by QA.', '- [ ] C1: a', '  - a detail of it'),
    '## Tasks',
    '- [ ] after',
  ].join('\n');
  assert.deepEqual(criteriaOf(description), ['C1']);
});

test('a description with Windows line ends is read', () => {
  assert.deepEqual(criteriaOf(card('- [ ] C1: a').replaceAll('\n', '\r\n')), ['C1']);
});

for (const [what, criteria, expected, line] of [
  ['a checkbox without a number', ['- [ ] C1: a', '- [ ] b'], 'C2', '- [ ] b'],
  ['a number with no text', ['- [ ] C1:'], 'C1', '- [ ] C1:'],
  ['a gap in the numbers', ['- [ ] C1: a', '- [ ] C3: c'], 'C2', '- [ ] C3: c'],
  ['a plain bullet', ['- [ ] C1: a', '- C2: b'], 'C2', '- C2: b'],
  ['a checkbox with no space in it', ['- [ ] C1: a', '- [] C2: b'], 'C2', '- [] C2: b'],
  ['a numbered list', ['- [ ] C1: a', '1. [ ] C2: b'], 'C2', '1. [ ] C2: b'],
  ['an indented checkbox out of order', ['- [ ] C1: a', '  - [ ] b'], 'C2', '- [ ] b'],
  ['a number given twice', ['- [ ] C1: a', '- [ ] C1: b'], 'C2', '- [ ] C1: b'],
] satisfies [string, string[], string, string][]) {
  test(`${what} is refused, naming the line`, () => {
    assert.deepEqual(criteriaOf(card(...criteria)), {
      refused: `the acceptance criteria are numbered in order from C1: expected "- [ ] ${expected}: <what>", got "${line}"`,
    });
  });
}

test('a card with no acceptance criteria section is refused', () => {
  assert.deepEqual(criteriaOf('Export to CSV.'), { refused: 'the card has no "## Acceptance criteria" section' });
});

test('an empty acceptance criteria section is refused', () => {
  assert.deepEqual(criteriaOf(card()), {
    refused: 'the "## Acceptance criteria" section has no "- [ ] C1: <what>" line',
  });
});
