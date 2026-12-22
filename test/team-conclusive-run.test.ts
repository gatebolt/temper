import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchRun, runsSeveralCommands, turnsResultRound, unclearOperator } from '../lib/team/core/conclusive-run.ts';
import { shellCommands } from '../lib/team/core/shell-commands.ts';

const TEST = 'node --test test/a.test.ts';
const HIDDEN_BY_TAIL = '"| tail -5" hides whether it passed or failed';
const IN_BACKGROUND = 'it ran in the background, so its result was never recorded';

const CONCLUSIVE: [string, string, string?][] = [
  ['the command alone', TEST],
  ['more spaces between words', 'node  --test \t test/a.test.ts '],
  ['a line broken with a backslash', 'node --test \\\n  test/a.test.ts'],
  ['a change of folder before it', `cd packages/app && ${TEST}`],
  ['a quoted folder before it', `cd "my app" && ${TEST}`],
  ['a folder worked out by a command', `cd $(git rev-parse --show-toplevel) && ${TEST}`],
  ['a variable before it', `CI=1 NAME="a b" ${TEST}`],
  ['a folder and a variable before it', `cd app && CI=1 ${TEST}`],
  ['no input', `${TEST} < /dev/null`],
  ['no input, written without a space', `${TEST} </dev/null 2>&1`],
  ['errors sent to the output', `${TEST} 2>&1`],
  ['output sent to a file', `${TEST} > out.txt`],
  ['output sent to a program', `${TEST} > >(tee out.txt; true)`],
  ['errors thrown away', `${TEST} 2>/dev/null`],
  ['all output added to a file', `${TEST} &>> out.txt`],
  ['a semicolon and a newline with nothing after', `${TEST};\n`],
  ['a comment on the line before', `# don't stop\n${TEST}`],
  ['a comment after it', `${TEST} # it's the first run`],
  ['operators inside quotes', 'node --test -t "a && b; c" x.test.ts', 'node --test -t "a && b; c" x.test.ts'],
  ['a written folder that the log leaves out', TEST, `cd app && ${TEST}`],
  ['a written variable that the log leaves out', TEST, `CI=1 ${TEST}`],
  ['a written redirection that the log leaves out', TEST, `${TEST} 2>&1`],
  ['a written group in curly brackets', `{ ${TEST}; }`, `{ ${TEST}; }`],
  ['a written command of two parts', 'cd app && pnpm lint && pnpm test', 'pnpm lint && pnpm test'],
];

for (const [what, logged, written = TEST] of CONCLUSIVE) {
  test(`conclusive: ${what}`, () => assert.equal(matchRun(written, logged), 'conclusive'));
}

const SAME_FOLDER: [string, string][] = [
  ['packages/b', 'packages/b'],
  ['packages/b', '/work/app/packages/b'],
  ['/work/app/packages/b', 'packages/b'],
  ['packages/b', './packages/b/'],
  ['./packages/b/', 'packages/b'],
  ['"packages/b"', 'packages/b'],
  ['packages/b', '/work/app && cd packages/b'],
  ['/work/b', '/tmp && cd /work/b'],
  ['/', '/'],
];

for (const [written, logged] of SAME_FOLDER) {
  test(`conclusive: written in ${written}, run in ${logged}`, () => {
    assert.equal(matchRun(`cd ${written} && ${TEST}`, `cd ${logged} && ${TEST}`), 'conclusive');
  });
}

const OTHER_FOLDER: [string, string][] = [
  ['packages/b', 'packages/a'],
  ['packages/b', 'packages/bb'],
  ['b', 'packages/bb'],
  ['packages/b', 'packages'],
  ['packages/b', 'packages/b && cd test'],
  ['/', '/work'],
];

for (const [written, logged] of OTHER_FOLDER) {
  test(`other command: written in ${written}, run in ${logged}`, () => {
    assert.equal(matchRun(`cd ${written} && ${TEST}`, `cd ${logged} && ${TEST}`), 'other-command');
  });
}

const SAME_SETTINGS: [string, string][] = [
  ['DB=pg', 'DB=pg'],
  ['DB=pg', 'DB="pg"'],
  ['DB=pg', 'CI=1'],
  ['DB=pg', 'DB=sqlite DB=pg'],
];

for (const [written, logged] of SAME_SETTINGS) {
  test(`conclusive: written with ${written}, run with ${logged}`, () => {
    assert.equal(matchRun(`${written} ${TEST}`, `${logged} ${TEST}`), 'conclusive');
  });
}

const OTHER_SETTINGS: [string, string][] = [
  ['DB=pg', 'DB=sqlite'],
  ['DB=pg', 'CI=1 DB=sqlite'],
  ['DB=pg', 'DB='],
];

for (const [written, logged] of OTHER_SETTINGS) {
  test(`other command: written with ${written}, run with ${logged}`, () => {
    assert.equal(matchRun(`${written} ${TEST}`, `${logged} ${TEST}`), 'other-command');
  });
}

const OTHER_COMMANDS: [string, string, string?][] = [
  ['a longer last word', 'node --test test/a.test.tsx'],
  ['one more word', `${TEST} test/b.test.ts`],
  ['input from a file', `${TEST} < answers.txt`],
  ['a longer first word', `x${TEST}`],
  ['the command inside quotes', `echo "${TEST}"`],
  ['the command inside a comment', `ls # ${TEST}`],
  ['the command inside a file being written', `cat > run.sh <<'EOF'\n${TEST}\nEOF`],
  ['the command inside an indented file', `cat > run.sh <<-EOF\n\t${TEST}\n\tEOF\nls`],
  ['a turned-round result', `! ${TEST}`],
  ['a command that captures its output', `out=$(${TEST})`],
  ['a quote that never closes', `echo "\n${TEST}`],
  ['a command that ran only half of what was written', 'pnpm lint', 'pnpm lint; pnpm test'],
  ['two commands joined in another way', 'pnpm lint; pnpm test', 'pnpm lint && pnpm test'],
  ['a program that gets output in the background', `ls &>(${TEST})`],
  ['nothing at all', ''],
  ['nothing written', TEST, ''],
];

for (const [what, logged, written = TEST] of OTHER_COMMANDS) {
  test(`other command: ${what}`, () => assert.equal(matchRun(written, logged), 'other-command'));
}

const INCONCLUSIVE: [string, string, string, string?][] = [
  ['a pipe', `${TEST} | tail -5`, HIDDEN_BY_TAIL],
  ['a pipe after a redirection', `${TEST} 2>&1 | tail -5`, HIDDEN_BY_TAIL],
  ['a pipe that goes on over the line', `${TEST} |\n  tail -5`, HIDDEN_BY_TAIL],
  ['a pipe that takes the errors too', `${TEST} |& tail -5`, '"|& tail -5" hides whether it passed or failed'],
  ['a command after it', `${TEST}; echo done`, '"; echo done" ran after it, so its result was replaced'],
  [
    'a command after it when it passes',
    `${TEST} && echo ok`,
    '"&& echo ok" came after it, so the result may not be its own',
  ],
  ['a command on the next line', `${TEST}\necho done`, '"echo done" ran after it, so its result was replaced'],
  ['an ignored failure', `${TEST} || true`, '"|| true" makes a failure look like a pass'],
  ['the background', `${TEST} &`, IN_BACKGROUND],
  ['the background, waited for', `${TEST} & wait`, IN_BACKGROUND],
  ['a command before it', `pnpm build && ${TEST}`, '"pnpm build" ran before it, so a failure may not be its own'],
  [
    'a command after the folder',
    `cd app && ls -a && ${TEST}`,
    '"ls -a" ran before it, so a failure may not be its own',
  ],
  ['a folder change that may fail', `cd app; ${TEST}`, '"cd app" ran before it, so a failure may not be its own'],
  [
    'a file written before it',
    `cat > a.ts <<'EOF'\nit's; "\nEOF\n${TEST}`,
    `"cat > a.ts <<'EOF'" ran before it, so a failure may not be its own`,
  ],
  [
    'a written folder change with a command after it',
    `cd app && ${TEST}`,
    `"&& ${TEST}" came after it, so the result may not be its own`,
    'cd app',
  ],
  [
    'a written command that hides its own result',
    `${TEST}; true`,
    '"; true" ran after it, so its result was replaced',
    `${TEST}; true`,
  ],
];

for (const [what, logged, inconclusive, written = TEST] of INCONCLUSIVE) {
  test(`inconclusive: ${what}`, () => assert.deepEqual(matchRun(written, logged), { inconclusive }));
}

for (const before of [
  String.raw`echo 'a\'`,
  String.raw`echo "a\" && b"`,
  `echo '" && b'`,
  'echo ":( && b"',
  'echo "$(echo "a && b")"',
  'cd a b',
]) {
  test(`the quoting in ${before} is read as the shell reads it`, () => {
    assert.deepEqual(matchRun(TEST, `${before} && ${TEST}`), {
      inconclusive: `"${before}" ran before it, so a failure may not be its own`,
    });
  });
}

test('a file being written ends at its delimiter, even one after a space', () => {
  assert.deepEqual(matchRun(TEST, `cat << EOF\nit's\nEOF\n${TEST}`), {
    inconclusive: '"cat << EOF" ran before it, so a failure may not be its own',
  });
});

const WRITTEN: [string, string | null, boolean][] = [
  [TEST, null, false],
  [`${TEST};`, null, false],
  [`cd app && CI=1 ${TEST} 2>&1`, null, false],
  ['node --test -t "a; b && c" x.test.ts', null, false],
  [`pnpm lint && ${TEST}`, null, true],
  [`cd app; ${TEST}`, ';', true],
  [`pnpm lint && ${TEST}; true`, ';', true],
  [`${TEST} &`, '&', false],
];

for (const [written, operator, several] of WRITTEN) {
  test(`written as ${written}: ${operator ?? 'nothing'} makes it unclear, ${several ? 'several commands' : 'one command'}`, () => {
    assert.equal(unclearOperator(shellCommands(written)), operator);
    assert.equal(runsSeveralCommands(shellCommands(written)), several);
  });
}

for (const [written, isTurnedRound] of [
  [`! ${TEST}`, true],
  [`cd app && ! ${TEST}`, true],
  [`!(${TEST})`, true],
  [`time -p ! ${TEST}`, true],
  [TEST, false],
  ['[ ! -f a.txt ]', false],
  ['node --test "! a"', false],
] as const) {
  test(`written as ${written}: its result is ${isTurnedRound ? 'turned round' : 'its own'}`, () => {
    assert.equal(turnsResultRound(shellCommands(written)), isTurnedRound);
  });
}
