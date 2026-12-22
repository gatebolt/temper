import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';

const SUMMARY = 'Designed the export in two files. Ruling: kept the comma as the separator.';
const EXPECTED =
  'summary: expected "summary: <one plain sentence: what you did and how it came out, then each ruling on the same line>" right after about';
const HEADER_LINES = ['from: architect', 'to: watcher', 'about: the whole card, round 1'];
const QUESTION_HEADER_LINES = ['from: architect', 'to: user', 'about: the whole card, round 1'];

function readArchitect(lines: readonly string[]): ReturnType<typeof readHandoff> {
  return readHandoff('card.architect.r1.s1.md', [...lines, 'done'].join('\n'), STORY_FACTS);
}

for (const [kind, header, rest] of [
  ['done', HEADER_LINES, ['design: d.md', 'files: 2']],
  ['stuck', HEADER_LINES, ['command: pnpm test', 'stuck: boom']],
  ['question', QUESTION_HEADER_LINES, ['question: which port?']],
] satisfies [string, string[], string[]][]) {
  test(`a ${kind} handoff gives its summary, rulings too`, () => {
    const read = readArchitect([...header, `summary: ${SUMMARY}`, ...rest]);
    assert.deepEqual('kind' in read && [read.kind, read.summary], [kind, SUMMARY]);
  });

  for (const [what, summaryLines] of [
    ['no summary', []],
    ['an empty summary', ['summary:']],
    [
      'the placeholder left as its summary',
      ['summary: <one plain sentence: what you did and how it came out, then each ruling on the same line>'],
    ],
    ['a summary written as a list', ['summary:', '- designed it', '- kept the comma']],
    ['a summary with items under it', ['summary: designed it', '- kept the comma']],
  ] satisfies [string, string[]][]) {
    test(`a ${kind} handoff with ${what} is refused`, () => {
      assert.deepEqual(readArchitect([...header, ...summaryLines, ...rest]), {
        refused: `architect handoff: ${EXPECTED}`,
      });
    });
  }
}

test('a summary below the other keys is refused', () => {
  assert.deepEqual(readArchitect([...HEADER_LINES, 'design: d.md', 'files: 2', `summary: ${SUMMARY}`]), {
    refused: `architect handoff: ${EXPECTED}`,
  });
});

test('a summary given twice is refused', () => {
  const lines = [...HEADER_LINES, `summary: ${SUMMARY}`, 'design: d.md', 'files: 2', 'summary: again'];
  assert.deepEqual(readArchitect(lines), { refused: 'architect handoff: summary is given twice' });
});

for (const { role, examples } of Object.values(ROLE_SPECS)) {
  test(`${role}: every example has its own summary as its fourth line`, () => {
    const fourthLines = examples.map(({ text }) => text.split('\n')[3]);
    for (const line of fourthLines) assert.match(line, /^summary: \S.*\.$/);
    assert.equal(new Set(fourthLines).size, examples.length);
  });
}
