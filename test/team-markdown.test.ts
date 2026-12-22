import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withoutFencedBlocks } from '../lib/team/core/markdown.ts';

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
  test(`withoutFencedBlocks: ${what}`, () => {
    assert.deepEqual(withoutFencedBlocks(lines), kept);
  });
}

test('withoutFencedBlocks: a fence never closed is refused, naming the line that opened it', () => {
  assert.deepEqual(withoutFencedBlocks(['a', '```', 'b']), {
    refused: 'the code block opened on line 2 is never closed',
  });
});
