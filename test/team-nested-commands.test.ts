import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandLevels } from '../lib/team/core/nested-commands.ts';

type Level = [wrapper: string | null, commands: string[]];

const CASES: [string, string, Level[]][] = [
  ['a plain command has one level', 'npm test && ls', [[null, ['npm test', 'ls']]]],
  [
    'a group in round brackets',
    '(npm test; true)',
    [
      [null, ['(npm test; true)']],
      ['( )', ['npm test', 'true']],
    ],
  ],
  [
    'a group in curly brackets',
    '{ npm test; true; }',
    [
      [null, ['{ npm test; true; }']],
      ['{ }', ['npm test', 'true']],
    ],
  ],
  [
    'a group behind a word of the shell',
    'time (npm test; true) 2>&1',
    [
      [null, ['time (npm test; true) 2>&1']],
      ['( )', ['npm test', 'true']],
    ],
  ],
  [
    'groups and scripts at any depth, the outermost first',
    `(cd app && { sh -c 'bash -c "a; b"'; })`,
    [
      [null, [`(cd app && { sh -c 'bash -c "a; b"'; })`]],
      ['( )', ['cd app', `{ sh -c 'bash -c "a; b"'; }`]],
      ['{ }', [`sh -c 'bash -c "a; b"'`]],
      ['sh -c', ['bash -c "a; b"']],
      ['bash -c', ['a', 'b']],
    ],
  ],
  [
    'quotes inside a script keep what they hold together',
    String.raw`sh -c "vitest -t \"a; b\" x"`,
    [
      [null, [String.raw`sh -c "vitest -t \"a; b\" x"`]],
      ['sh -c', ['vitest -t "a; b" x']],
    ],
  ],
];

for (const [what, source, expected] of CASES) {
  test(`commandLevels: ${what}`, () => {
    assert.deepEqual(
      commandLevels(source).map(({ wrapper, commands }) => [wrapper, commands.map(({ text }) => text)]),
      expected,
    );
  });
}

for (const [before, wrapper] of [
  ['sh -c', 'sh -c'],
  ['zsh -c', 'zsh -c'],
  ['/bin/bash -c', 'bash -c'],
  ['bash -lc', 'bash -c'],
  ['bash -e -c', 'bash -c'],
  ['bash -c -e', 'bash -c'],
  ['bash -eo pipefail -c', 'bash -c'],
  ['CI=1 timeout 60 sh -c', 'sh -c'],
  ['docker compose exec app sh -c', 'sh -c'],
  ['docker compose exec bash bash -c', 'bash -c'],
] as const) {
  test(`commandLevels: the script after ${before} is read`, () => {
    const [, script] = commandLevels(`${before} "npm test; true" extra`);
    assert.equal(script.wrapper, wrapper);
    assert.deepEqual(
      script.commands.map(({ text }) => text),
      ['npm test', 'true'],
    );
  });
}

for (const source of [
  'node --test -t "(a; b)" x.test.ts',
  'node --test "sh -c x; true"',
  'sh run.sh -c "npm test; true"',
  'bash --norc "npm test; true"',
  'pnpm fresh -c "npm test; true"',
  'echo $(npm test; true)',
]) {
  test(`commandLevels: ${source} holds no command of its own`, () => assert.equal(commandLevels(source).length, 1));
}
