import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Run } from '../lib/team/core/evidence.ts';
import type { LoggedExit } from '../lib/team/core/logged-commands.ts';
import { whatQaDidNotSee } from '../lib/team/core/qa-proof.ts';
import type { DoneHandoff } from '../lib/team/core/types.ts';

function refusalOf(result: 'pass' | 'fail', named: string, call: string, exit: LoggedExit = 'passed'): string | null {
  const fields = { criteria: [`C1 ${result} — ran \`${named}\` — saw it`] };
  const handoff = { kind: 'done', role: 'qa', task: 'card', round: 1, sessionId: 's1', proof: [], fields };
  const run: Run = { command: call, exit, folder: '/w', duringRun: null, problem: 'none' };
  const evidence = { runs: [run], screenshotsNotThere: [], screenshotsFromBefore: [] };
  const refusal = whatQaDidNotSee(handoff as unknown as DoneHandoff, { ...evidence, withoutSecrets: (text) => text });
  return refusal?.refused ?? null;
}

const X = 'npx greet Ada';
const EXIT = 'echo "exit $?"';

type Case = [what: string, named: string, call: string, exit?: LoggedExit];

const SHOWN: Case[] = [
  ['behind the folder', `${X}; ${EXIT}`, `cd /w/tem-19; ${X}; ${EXIT}; npx greet --tally; ${EXIT}`],
  ['with a folder that the call went to in another way', `cd /w && ${X}`, `cd /w; ${X}; ${EXIT}`],
  ['on a line of its own', X, `mkdir -p a b\nnpx greet Bob; ${EXIT}\n${X}; ${EXIT}\nnpx greet Eve`],
  ['with an error code that the call shows', `npx greet; ${EXIT}`, `${X}; ${EXIT}; npx greet; ${EXIT}`],
  ['without its file', `${X}; ${EXIT}`, `${X} > $d/c1.txt 2>&1; ${EXIT} >> "$d/c1.txt"; cat $d/c1.txt`],
  ['without its 2>&1', X, `${X} 2>&1; ${EXIT}`],
  ['without the mkdir', `d=qa; ${X} > $d/a.txt; cat $d/a.txt`, `d=qa; mkdir -p $d; ${X} > $d/a.txt; cat $d/a.txt`],
  ['with the mkdir', `mkdir -p qa; ${X}`, `cd /w; mkdir -p qa; ${X}; ${EXIT}`],
  ['with a signed text', `${X} "a; b"`, `echo "=== it's a && b ==="; ${X} "a; b"; ${EXIT}`],
  ['after an exit in a text', X, `echo exit "exit 1"; ${X}`],
  ['in a chain that passed', X, `npm ci && ${X} && echo ok`],
  ['after a folder, a value and a mkdir in its chain', X, `cd /w && d="a b" && mkdir -p $d && ${X}; ${EXIT}`],
  ['after a pattern and a heading in a call that passed', X, `echo === a ===; ls qa/*; ${X}; ${EXIT}`],
  ['after && and a line break', X, `cd /w &&\n  ${X};\n${EXIT}`],
  ['with output to nowhere, as the name says', `${X} 2>/dev/null`, `${X} 2>/dev/null; ${EXIT}`],
  ['a whole pipe', `${X} | tail`, `cd /w; ${X} | tail; ${EXIT}`],
  ['before a blank at the end', X, `cd /w; ${X}; `],
];

for (const [what, named, call, exit] of SHOWN)
  test(`QA may name a piece of a call: ${what}`, () => {
    assert.equal(refusalOf('pass', named, call, exit), null);
  });

const NOT_SPLIT: Case[] = [
  [
    'after a folder that a command gives',
    X,
    `cd "$(git rev-parse --show-toplevel)" && d=qa && mkdir -p $d && ${X}; ${EXIT}`,
  ],
  ['after a command in a text', X, `echo "$(echo "a; b")"; ${X}`],
  ['after a comment', X, `# don't stop; exit here\n${X} # it's quick\n${EXIT}`],
  ['after a loop', X, `for a in 1 2; do echo $a; done; ${X}`],
  ['after a here-document', X, `cat > a.txt <<'EOF'\nit's; exit\nEOF\n${X}`],
  ['after set -o pipefail', X, `set -o pipefail; npm test | tail; ${X}`],
  ['a whole pipe over two lines', X, `npm test |\n tail\n${X}`],
  ['a whole choice over two lines', `${X} || echo no`, `cd /w; ${X} ||\n  echo no; ${EXIT}`],
  ['with its words on two lines', `${X} --shout`, `cd /w; ${X} \\\n  --shout; ${EXIT}`],
  ['a whole choice', `${X} || echo no`, `cd /w; ${X} || echo no; ${EXIT}`],
  ['with its time limit, up to the end', `timeout 60 ${X}; ${EXIT}`, `cd /w; timeout 60 ${X}; ${EXIT}`],
  ['after a sourced file', X, `source .venv/bin/activate; ${X}`],
];

for (const [what, named, call, exit] of NOT_SPLIT)
  test(`only the whole of an unusual call counts: ${what}`, () => {
    assert.match(refusalOf('pass', named, call, exit) ?? 'accepted', /^criteria: C1 ran: /);
    if (!/[`\n]/.test(call)) assert.equal(refusalOf('pass', call, call, exit), null);
  });

const NOT_SHOWN: Case[] = [
  ['in a call that failed later on', X, `${X}; npm test`, 'failed'],
  ['last, in a call that failed', 'npx greet', `${X}; ${EXIT}; npx greet`, 'failed'],
  ['in a call at which zsh gave up', X, `npm test; status=$?; ${X}; echo $status`, 'failed'],
  ['in a call that no shell can read', X, `${X}; done`, 'failed'],
  ['after bye, which ends zsh', X, `bye; ${X}`],
  ['in a text with an escaped quote', X, `echo $'a\\'; ${X}; b' "'"`],
  ['after an exit in a variable', X, `a=exit; $a; ${X}`],
  ['after an exit in quotes', X, `"exit" 0; ${X}`],
  ['after an exit behind a redirection', X, `2>&1 exit 0; ${X}`],
  ['after an exit behind &>', X, `&> a.txt exit 0; ${X}`],
  ['after an exit behind time -p', X, `time -p exit 0; ${X}`],
  ['after an exit behind -, as zsh has it', X, `- exit; ${X}`],
  ['after set -n, which only reads', X, `set -n; ${X}`],
  ['after an exit behind a value', X, `A=1 exit 0; ${X}`],
  ['after an exit behind a longer value', X, `A+=1 B[0]=2 exit 0; ${X}`],
  ['in a pipe', X, `${X} | tail; ${EXIT}`],
  ['at the end of a pipe', X, `echo a | ${X}; ${EXIT}`],
  ['at the end of a pipe over two lines', X, `echo a |\n${X}\n${EXIT}`],
  ['after ||', X, `npm test || ${X}`],
  ['before ||', X, `${X} || true; ${EXIT}`],
  ['after || in a chain that passed', X, `npm ci || npm i && ${X}; ${EXIT}`],
  ['before a || that saved its chain', X, `npm ci && ${X} && npm test || true`],
  ['ended by &', X, `${X} & sleep 1; ${EXIT}`],
  ['ended by & on a line of its own', `${X} &`, `${X} &\nsleep 1`],
  ['in a chain that was sent to the background', X, `npm ci && ${X} & sleep 1`],
  ['under a time limit that is not named', X, `timeout 60 ${X}; ${EXIT}`],
  ['with a time limit whose exit code is not named', `timeout 60 ${X}`, `timeout 60 ${X}; ${EXIT}`],
  ['with a time limit in a block', `(timeout 60 ${X})`, `(timeout 60 ${X}); ${EXIT}`],
  ['in double quotes', X, `echo "a; ${X}; b"`],
  ['in single quotes', X, `echo 'a\n${X}\nb'`],
  ['in quotes within a command in quotes', X, `echo "$(echo "a; ${X}; b")"`],
  ['in a value within quotes', X, `echo "\${a:-"b; ${X}; c"}"`],
  ['in a value', X, `echo \${a:-b; ${X}; c}`],
  ['in backticks', X, `echo \`a; ${X}; b\``],
  ['in $( )', X, `echo $(a; ${X}; b)`],
  ['in ( )', X, `(a; ${X}; b)`],
  ['in { }', X, `{ a; ${X}; b; }`],
  ['in a comment', X, `echo a # b; ${X}; c`],
  ['in a comment on a line of its own', `# ${X}`, `# ${X}\necho a`],
  ['in a here-document', X, `cat > a.md <<EOF\n${X}\nEOF`],
  ['in a here-document whose end is indented', X, `cat <<EOF\n\tEOF\n${X}\nEOF`],
  ['in a loop', X, `for a in 1 2; do\n${X}\ndone`],
  ['in a condition', X, `if false; then ${X}; fi; ${EXIT}`],
  ['in a case', X, `case a in\n(b)\n${X}\nesac`],
  ['in a function that nobody called', X, `f() {\n${X}\n}\necho a`],
  ['in a test', X, `[[ a && ${X} && b ]]`],
  ['a part of a statement', 'npx greet', `${X}; ${EXIT}`],
  ['two statements that do not touch', `${X}; npm test`, `${X}; npm ci; npm test`],
  ['two statements in another order', `npm test; ${X}`, `${X}; npm test`],
  ['joined in another way', `npm ci && ${X}`, `npm ci; ${X}`],
  ['with its output thrown away', X, `${X} > /dev/null 2>&1; ${EXIT}`],
  ['after exit', X, `npm ci; exit 0; ${X}`],
  ['after an exit within the name', `exit 0; ${X}`, `cd /w; exit 0; ${X}`],
  ['after an exit when something fails', X, `npm ci || exit 1; ${X}`],
  ['after an exit in a block', X, `if a; then exit; fi; ${X}`],
  ['after an exit in { }', X, `[ -f a ] || { echo no; exit 1; }\n${X}`],
  ['after return', X, `return; ${X}`],
  ['after exec', X, `exec npm ci; ${X}`],
  ['after set -e', X, `set -euo pipefail; npm ci; ${X}`],
  ['after a chain that may have stopped', X, `npm ci && ${X}; ${EXIT}`],
  ['after a value from a command that may have failed', X, `a=$(npm ci) && ${X}; ${EXIT}`],
  ['after a value from a command in quotes', X, `a="$(npm ci)" && ${X}; ${EXIT}`],
  ['after a pipe that starts with cd', X, `cd a | npm ci && ${X}; ${EXIT}`],
  ['with a value put in by a loop', 'npx greet Ada', 'for a in Ada Bob; do npx greet $a; done'],
  ['in a call that timed out', X, `${X}; sleep 100`, 'timed-out'],
  ['in a call that was cut off', X, `${X}; sleep 100`, 'no-result'],
  ['in a call that ran in the background', X, `${X}; sleep 100`, 'background'],
  ['in a call whose end went to the background', X, `${X}; sleep 100 &`],
];

for (const [what, named, call, exit] of NOT_SHOWN)
  test(`a piece of a call is no proof of a pass: ${what}`, () => {
    assert.match(refusalOf('pass', named, call, exit) ?? 'accepted', /^criteria: C1 /);
  });

for (const exit of ['failed', 'timed-out', 'no-result', 'background'] as const)
  test(`a failure may be shown by a piece of a call that ended as ${exit}`, () => {
    assert.equal(refusalOf('fail', X, `npm ci && ${X}; sleep 100`, exit), null);
  });

test('a failure is not shown by words in a text', () => {
  assert.match(refusalOf('fail', X, `echo "a; ${X}; b"`) ?? 'accepted', /^criteria: C1 ran: /);
});

test('a piece that nobody saw end is refused with the reason', () => {
  assert.match(refusalOf('pass', X, `${X}; sleep 100`, 'timed-out') ?? 'accepted', /nobody saw `npx greet Ada` end/);
});

for (const [what, call, exit] of [
  ['may not have been reached', `npm ci && ${X}; ${EXIT}`, 'passed'],
  ['ran in a call that failed', `${X}; npm test`, 'failed'],
] as const)
  test(`a piece that ${what} is refused with both ways on: the whole call, or the command alone`, () => {
    const waysOn = `but "${call}" is: when you judged by that, name the whole call exactly as you gave it to Bash, or run \`${X}\` now in a call of its own`;
    assert.ok(refusalOf('pass', X, call, exit)?.endsWith(waysOn));
    assert.equal(refusalOf('pass', call, call, exit), null);
  });

for (const [what, call] of [
  ['a value with many signs', `A=${'--define=alpha'.repeat(60)} x && ${X}; ${EXIT}`],
  ['many blanks', `echo a${' '.repeat(5_000)}b && ${X}; ${EXIT}`],
])
  test(`a long call is judged at once: ${what}`, { timeout: 2_000 }, () => {
    const start = performance.now();
    assert.match(refusalOf('pass', X, call) ?? 'accepted', /^criteria: C1 ran: /);
    assert.ok(performance.now() - start < 500);
  });
