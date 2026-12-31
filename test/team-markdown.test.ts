import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fencedText, withoutFencedBlocksOrComments } from '../lib/team/core/markdown.ts';

for (const [what, lines, kept] of [
  ['a backtick fence with a language', ['a', '```ts', 'b', '```', 'c'], ['a', '```', 'c']],
  ['a tilde fence', ['a', '~~~', 'b', '~~~', 'c'], ['a', '```', 'c']],
  ['an indented fence', ['a', '    ```', '    b', '    ```', 'c'], ['a', '    ```', 'c']],
  ['a fence opened on a list item', ['- ```ts', '  b', '  ```', 'c'], ['- ```', 'c']],
  ['a fence opened on a numbered item', ['1. ~~~', '   b', '   ~~~', 'c'], ['1. ```', 'c']],
  ['a list item fence inside a fence, which closes nothing', ['```', '- ```', 'b', '```', 'c'], ['```', 'c']],
  ['a fence in a quote', ['a', '> ```sh', '> b', '>', '> ```', 'c'], ['a', '> ```', 'c']],
  ['a tilde fence in a nested quote', ['> > ~~~', '> > b', '> > ~~~', 'c'], ['> > ```', 'c']],
  [
    'a quoted fence line inside an unquoted fence, which closes nothing',
    ['```', '> ```', 'b', '```', 'c'],
    ['```', 'c'],
  ],
  ['a quoted fence that the end of its quote closes', ['> ```', '> b', '', 'c'], ['> ```', '', 'c']],
  ['a quoted fence that the end of the text closes', ['a', '> ```', '> b'], ['a', '> ```']],
  ['a fence opened on the line that ends a quote', ['> ```', '```', 'b', '```', 'c'], ['> ```', '```', 'c']],
  ['a shorter or other fence inside', ['````', '```', '~~~~', 'b', '````', 'c'], ['```', 'c']],
  ['a fence line with text, which closes nothing', ['```', '``` not the end', 'b', '```', 'c'], ['```', 'c']],
  ['inline code of three backticks', ['```a``` is code', 'b'], ['```a``` is code', 'b']],
] as const) {
  test(`withoutFencedBlocksOrComments: ${what}`, () => {
    assert.deepEqual(withoutFencedBlocksOrComments(lines), kept);
  });
}

test('withoutFencedBlocksOrComments: a fence never closed is refused, naming the line that opened it', () => {
  assert.deepEqual(withoutFencedBlocksOrComments(['a', '```', 'b']), {
    refused: 'the code block opened on line 2 is never closed',
  });
});

for (const [what, lines, kept] of [
  ['a comment within a line', ['a <!-- b --> c'], ['a  c']],
  ['a comment over several lines, each left as an empty line', ['a', '<!--', 'b', '-->', 'c'], ['a', '', '', '', 'c']],
  ['text after a comment that ends mid-line', ['<!-- a', 'b --> c'], ['', ' c']],
  ['a fence line in a comment, which opens nothing', ['<!--', '```', '-->', 'c'], ['', '', '', 'c']],
  ['a comment opener in a fenced block, which opens nothing', ['```', '<!--', '```', 'c -->'], ['```', 'c -->']],
  ['a comment opener written as code', ['`<!--` b -->'], ['`<!--` b -->']],
  ['an escaped comment opener, which is text', ['a \\<!-- b --> c'], ['a \\<!-- b --> c']],
  ['a comment opener after an escaped backslash', ['a \\\\<!-- b --> c'], ['a \\\\ c']],
  ['a comment opener never closed, which is text', ['a <!-- b', 'c'], ['a <!-- b', 'c']],
] as const) {
  test(`withoutFencedBlocksOrComments: ${what}`, () => {
    assert.deepEqual(withoutFencedBlocksOrComments(lines), kept);
  });
}

test('fencedText: a body with no backticks gets a fence of three', () => {
  assert.equal(fencedText('exit 1'), '```text\nexit 1\n```');
});

test('fencedText: a short run of backticks does not lengthen the fence', () => {
  assert.equal(fencedText('run `pnpm test`'), '```text\nrun `pnpm test`\n```');
});

test('fencedText: the fence is longer than the longest run of backticks in the body', () => {
  assert.equal(fencedText('```\na\n````\nb'), '`````text\n```\na\n````\nb\n`````');
});
