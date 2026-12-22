import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shellCommands, withoutQuotes } from '../lib/team/core/shell-commands.ts';

type Read = [string[], string | null][];

const CASES: [string, string, Read][] = [
  [
    'every operator is kept with the command it follows',
    'a && b || c | d |& e ; f & g\nh',
    [
      [['a'], '&&'],
      [['b'], '||'],
      [['c'], '|'],
      [['d'], '|&'],
      [['e'], ';'],
      [['f'], '&'],
      [['g'], '\n'],
      [['h'], null],
    ],
  ],
  ['operators inside double quotes are text', 'a "b && c; d" e', [[['a', '"b && c; d"', 'e'], null]]],
  [
    'a backslash inside single quotes is text',
    String.raw`a 'b\' ; c`,
    [
      [['a', String.raw`'b\'`], ';'],
      [['c'], null],
    ],
  ],
  ['an escaped quote does not close its quotes', String.raw`a "b\" ; c"`, [[['a', String.raw`"b\" ; c"`], null]]],
  ['quotes nest inside a command in quotes', 'a "$(b "c ; d")"', [[['a', '"$(b "c ; d")"'], null]]],
  [
    'a command in brackets is one word',
    '(a; b) | c',
    [
      [['(a; b)'], '|'],
      [['c'], null],
    ],
  ],
  [
    'a command in curly brackets is one word',
    '{ a; { b & }; (c) } 2>&1 | d',
    [
      [['{ a; { b & }; (c) }'], '|'],
      [['d'], null],
    ],
  ],
  [
    'a curly bracket that starts no command is text',
    'a { b; c }',
    [
      [['a', '{', 'b'], ';'],
      [['c', '}'], null],
    ],
  ],
  ['a curly bracket that never closes takes the rest', '{ a; b', [[['{ a; b'], null]]],
  ['a backslash joins two lines', 'a \\\n  b', [[['a', 'b'], null]]],
  [
    'an operator joins what is on the next line',
    'a |\n  b',
    [
      [['a'], '|'],
      [['b'], null],
    ],
  ],
  ['output redirections are left out of the words', 'a 2>&1 b > "c d" &>> e', [[['a', 'b'], null]]],
  ['input from nowhere is left out of the words', 'a < /dev/null 0</dev/null b', [[['a', 'b'], null]]],
  ['input redirections are part of the command', 'a <b', [[['a', '<b'], null]]],
  ['output sent to a program is a redirection', 'a > >(b; c)', [[['a'], null]]],
  [
    "a heredoc's body is not read as commands",
    "a <<'END'\nit's; b\nEND\nc",
    [
      [['a', "<<'END'"], '\n'],
      [['c'], null],
    ],
  ],
  [
    'two heredocs, one indented, both end where they should',
    'a <<ONE <<-TWO\nx\nONE\ny\n\tTWO\nc',
    [
      [['a', '<<ONE', '<<-TWO'], '\n'],
      [['c'], null],
    ],
  ],
  ['a heredoc that never ends takes the rest', 'a << END\nb\nc', [[['a', '<< END'], '\n']]],
  [
    'a comment runs to the end of its line',
    "# don't\na # it's b\nc",
    [
      [['a'], '\n'],
      [['c'], null],
    ],
  ],
  ['a hash inside a word is text', 'a b#c', [[['a', 'b#c'], null]]],
  ['a quote that never closes takes the rest', 'a "b\nc', [[['a', '"b\nc'], null]]],
  ['a bracket too many is text', 'a ) b', [[['a', ')', 'b'], null]]],
  ['a backslash at the very end is text', 'a \\', [[['a', '\\'], null]]],
  ['operators alone are no command', ' ;; && \n', []],
  ['nothing is no command', '', []],
];

for (const [what, source, expected] of CASES) {
  test(what, () => {
    assert.deepEqual(
      shellCommands(source).map(({ words, operator }) => [words, operator]),
      expected,
    );
  });
}

test("a command's text is as it was typed, redirections and all", () => {
  assert.deepEqual(
    shellCommands('a  b 2>&1 | c').map(({ text }) => text),
    ['a  b 2>&1', 'c'],
  );
});

for (const [word, expected] of [
  ['"a b"', 'a b'],
  ['\'a \\ "b"\'', 'a \\ "b"'],
  [String.raw`"say \"a b\" \d"`, String.raw`say "a b" \d`],
  [String.raw`a\ \(b\)`, 'a (b)'],
  [String.raw`'it'\''s'`, "it's"],
  ['"never closed', 'never closed'],
]) {
  test(`${word} without its quotes is ${expected}`, () => assert.equal(withoutQuotes(word), expected));
}

test('text nested deeper than any call stack is still read', () => {
  assert.equal(shellCommands('('.repeat(200_000)).length, 1);
});
