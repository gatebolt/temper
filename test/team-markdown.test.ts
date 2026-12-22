import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withoutFencedBlocks } from '../lib/team/core/markdown.ts';

for (const [what, lines, kept] of [
  ['a backtick fence with a language', ['a', '```ts', 'b', '```', 'c'], ['a', 'c']],
  ['a tilde fence', ['a', '~~~', 'b', '~~~', 'c'], ['a', 'c']],
  ['an indented fence', ['a', '    ```', '    b', '    ```', 'c'], ['a', 'c']],
  ['a shorter or other fence inside', ['````', '```', '~~~~', 'b', '````', 'c'], ['c']],
  ['a fence line with text, which closes nothing', ['```', '``` not the end', 'b', '```', 'c'], ['c']],
  ['a fence never closed', ['a', '```', 'b'], ['a']],
  ['inline code of three backticks', ['```a``` is code', 'b'], ['```a``` is code', 'b']],
] as const) {
  test(`withoutFencedBlocks: ${what}`, () => {
    assert.deepEqual(withoutFencedBlocks(lines), kept);
  });
}
