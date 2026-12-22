import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proofProblem, type Evidence } from '../lib/team/core/check-proof.ts';
import type { Run } from '../lib/team/core/claimed-runs.ts';
import { readHandoff, STUCK_COMMAND_KEY } from '../lib/team/core/handoff.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { GATES } from '../lib/team/core/roles/check.ts';
import { RED, TESTS } from '../lib/team/core/roles/engineer.ts';
import { VERDICT } from '../lib/team/core/roles/field-checks.ts';
import { REPRODUCE } from '../lib/team/core/roles/investigator.ts';
import type { CommandProof, DoneHandoff, Role, StuckHandoff } from '../lib/team/core/types.ts';

const A = 'node --test test/a.test.ts';
const B = 'node --test test/b.test.ts';
const LINT = 'pnpm lint';

const UNCHANGED_CODE = 'while the code is unchanged: undo your changes to it first, then put them back';

type Exit = Run['exit'];
const run = (command: string, exit: Exit, before: string[] = [], after: string[] = []): Run => ({
  command,
  exit,
  changes: { before, after, uncommitted: [] },
});
const runBesideLeftover = (command: string, exit: Exit, leftover: string): Run => ({
  command,
  exit,
  changes: { before: ['a.ts', leftover], after: ['a.ts', leftover], uncommitted: [leftover] },
});
const unrecorded = (command: string, exit: Exit): Run => ({ command, exit, changes: null });

const failedFirst = run(A, 'failed', ['test/a.test.ts'], ['a.ts']);
const passedLast = run(A, 'passed', ['a.ts', 'test/a.test.ts']);

const mustFail = (command = A): CommandProof => ({ key: RED.key, command, mustExit: 'fail' });
const mustPass = (command = A): CommandProof => ({ key: TESTS.key, command, mustExit: 'pass' });
const gate = (mustExit: CommandProof['mustExit'] = 'pass'): CommandProof => ({
  key: GATES.key,
  command: LINT,
  mustExit,
});
const reproduce: CommandProof = { key: REPRODUCE.key, command: A, mustExit: 'fail' };

function done(role: Role, proof: CommandProof[]): DoneHandoff {
  return { task: 1, role, round: 1, sessionId: 's1', kind: 'done', fields: {}, proof, findings: [], previous: [] };
}

function problem(role: Role, proof: CommandProof[], runs: Run[], changes: Partial<Evidence> = {}) {
  return proofProblem(done(role, proof), {
    runs,
    skills: ROLE_SPECS[role].skills,
    testFiles: ['test/a.test.ts', 'test/b.test.ts'],
    cardType: 'story',
    ...changes,
  });
}

const STORY = [mustFail(), mustPass()];
const engineer = (runs: Run[], proof = STORY) => problem('engineer', proof, runs);
const chore = (runs: Run[]) => problem('engineer', [mustPass()], runs, { cardType: 'chore' });

test('an Engineer who worked test first has no problem', () => {
  assert.equal(engineer([failedFirst, passedLast]), null);
});

test("an Engineer who worked test first in a package's folder has no problem", () => {
  const command = 'cd pkg && node --test test/a.test.ts';
  const runs = [run(command, 'failed', ['pkg/test/a.test.ts']), run(command, 'passed', ['pkg/a.ts'])];
  const proof = [mustFail(command), mustPass(command)];
  assert.equal(problem('engineer', proof, runs, { testFiles: ['pkg/test/a.test.ts'] }), null);
});

test('an Engineer whose test file needs quotes in the shell has no problem', () => {
  const file = 'app/(shop)/cart.test.tsx';
  const command = `pnpm vitest run "${file}"`;
  const runs = [run(command, 'failed', [file]), run(command, 'passed', ['app/cart.ts', file])];
  assert.equal(problem('engineer', [mustFail(command), mustPass(command)], runs, { testFiles: [file] }), null);
});

test('a skill that was not loaded is refused by name', () => {
  const runs = [failedFirst, passedLast];
  assert.deepEqual(problem('engineer', STORY, runs, { skills: ['temper:stack-skills'] }), {
    refused:
      'the skill superpowers:test-driven-development was not loaded. Load it and check your work against it, then hand over again',
  });
});

const UNCLEAR: [string, Run[], string][] = [
  ['never ran', [run(B, 'passed')], "is not in the session's log. Run exactly that on its own"],
  [
    'was piped',
    [run(`${A} | tail -5`, 'passed')],
    'does not count: "| tail -5" hides whether it passed or failed. Run exactly that on its own',
  ],
  [
    'ran in the background',
    [run(A, 'background')],
    'does not count: it ran in the background, so its result was never recorded. Run exactly that on its own',
  ],
  [
    'was cut off',
    [run(A, 'no-result')],
    'does not count: it was blocked or stopped before it gave a result. Run exactly that on its own',
  ],
];

for (const [what, runs, reason] of UNCLEAR) {
  test(`a passing test that ${what} is refused`, () => {
    assert.deepEqual(engineer(runs, [mustPass()]), { refused: `${TESTS.key}: ${A} ${reason}` });
  });

  test(`a first failing test that ${what} is refused, and has to run before the code`, () => {
    assert.deepEqual(engineer(runs), { refused: `${RED.key}: ${A} ${reason} ${UNCHANGED_CODE}` });
  });
}

const WRONG_RESULT: [string, Role, CommandProof, Run, string][] = [
  [
    'a test that should have failed first',
    'engineer',
    mustFail(),
    run(A, 'passed'),
    `does not count: it passed, but it must fail. Write a test that fails ${UNCHANGED_CODE}`,
  ],
  [
    'a test that should pass',
    'engineer',
    mustPass(),
    run(A, 'failed'),
    'does not count: it failed, but it must pass. Fix the cause and run it again, then commit',
  ],
  [
    'a gate under a clean verdict',
    'check',
    gate(),
    run(LINT, 'failed'),
    `does not count: it failed, but it must pass. Give "${VERDICT.key}: blocking", with a finding that explains it`,
  ],
  [
    'a command that should show the bug',
    'investigator',
    reproduce,
    run(A, 'passed'),
    'does not count: it passed, but it must fail. Give a command that fails because of the bug, and run it',
  ],
];

for (const [what, role, proof, wrong, reason] of WRONG_RESULT) {
  test(`${what} is refused when it ended the other way`, () => {
    assert.deepEqual(problem(role, [proof], [wrong]), { refused: `${proof.key}: ${proof.command} ${reason}` });
  });
}

test('when no run counts, the reason is the latest run', () => {
  const runs = [failedFirst, run(`${A} | tail -5`, 'passed'), run(`${A} || true`, 'passed'), run(B, 'passed')];
  assert.deepEqual(engineer(runs), {
    refused: `${TESTS.key}: ${A} does not count: "|| true" makes a failure look like a pass. Run exactly that on its own`,
  });
});

const ONLY_MUST_FAIL: [string, Run[], string][] = [
  [
    'an unclear run explains it before a pass, even a later one',
    [run(A, 'passed'), run(`${A} | tail -5`, 'passed'), passedLast],
    `does not count: "| tail -5" hides whether it passed or failed. Run exactly that on its own ${UNCHANGED_CODE}`,
  ],
  [
    'the earliest of the unclear runs explains it',
    [run(A, 'background'), run(`${A} | tail -5`, 'passed'), run(A, 'no-result')],
    `does not count: it ran in the background, so its result was never recorded. Run exactly that on its own ${UNCHANGED_CODE}`,
  ],
];

for (const [what, runs, reason] of ONLY_MUST_FAIL) {
  test(`when a test that must fail never clearly did, ${what}`, () => {
    assert.deepEqual(engineer(runs), { refused: `${RED.key}: ${A} ${reason}` });
  });
}

test('one clear run is enough, whatever else was tried', () => {
  assert.equal(engineer([run(`${A} | tail -5`, 'passed'), failedFirst, passedLast, run(`${A} | cat`, 'passed')]), null);
});

test('a first failure with the test file unchanged is refused', () => {
  assert.deepEqual(engineer([run(A, 'failed'), passedLast]), {
    refused: `${RED.key}: test/a.test.ts had not changed when ${A} failed. Write the test first, then run it ${UNCHANGED_CODE}`,
  });
});

test('a first failure of a file the task does not list is refused', () => {
  const other = 'node --test test/other.test.ts';
  assert.deepEqual(engineer([run(other, 'failed', ['test/other.test.ts'])], [mustFail(other)]), {
    refused: `${RED.key}: ${other} names none of the task's test files: test/a.test.ts, test/b.test.ts. Use one of them, or ask the Tech lead to add yours`,
  });
});

test('a first failure is refused when the task has no test files', () => {
  assert.deepEqual(problem('engineer', STORY, [failedFirst, passedLast], { testFiles: [] }), {
    refused: `${RED.key}: the plan gives this task no test files. Ask the Tech lead to add yours`,
  });
});

const CODE_FIRST = {
  refused: `${RED.key}: a.ts had already changed when ${A} failed. Undo your changes to the code, run ${A} so that it fails, then put the code back`,
};

test('code changed before the first failing test is refused by name', () => {
  assert.deepEqual(engineer([run(A, 'failed', ['a.ts', 'test/a.test.ts']), passedLast]), CODE_FIRST);
});

test('a later failing run does not excuse an early code change', () => {
  const early = run(A, 'failed', ['a.ts', 'test/a.test.ts']);
  const later = run(A, 'failed', ['a.ts', 'b.ts', 'test/a.test.ts']);
  assert.deepEqual(engineer([early, later, passedLast]), CODE_FIRST);
});

test('a failing run from before the test was written does not name the file that changed first', () => {
  const beforeTheTest = run(A, 'failed', ['z.ts']);
  assert.deepEqual(engineer([beforeTheTest, run(A, 'failed', ['a.ts', 'test/a.test.ts']), passedLast]), CODE_FIRST);
});

test('a failure from before the test was written does not excuse an early code change', () => {
  assert.deepEqual(engineer([run(A, 'failed'), run(A, 'failed', ['a.ts', 'test/a.test.ts']), passedLast]), CODE_FIRST);
});

test('of two test files in one command, one written first is enough', () => {
  const both = `${A} test/b.test.ts`;
  const proof = [mustFail(both), mustPass()];
  assert.equal(engineer([run(both, 'failed', ['test/b.test.ts']), passedLast], proof), null);
  assert.deepEqual(engineer([run(both, 'failed', ['a.ts', 'test/b.test.ts']), passedLast], proof), {
    refused: `${RED.key}: a.ts had already changed when ${both} failed. Undo your changes to the code, run ${both} so that it fails, then put the code back`,
  });
});

test("a second behaviour's test may fail after the first one's code", () => {
  const second = run(B, 'failed', ['a.ts', 'test/a.test.ts', 'test/b.test.ts'], ['a.ts']);
  const runs = [failedFirst, second, passedLast, run(B, 'passed', ['a.ts'])];
  assert.equal(engineer(runs, [mustFail(B), mustFail(A), mustPass(A), mustPass(B)]), null);
});

test('several test files may change before the first failure', () => {
  assert.equal(engineer([run(A, 'failed', ['test/a.test.ts', 'test/b.test.ts']), passedLast]), null);
});

test('a file changed after the last pass, as a formatter does, is refused by name', () => {
  assert.deepEqual(engineer([failedFirst, run(A, 'passed', ['a.ts'], ['a.ts'])]), {
    refused: `${TESTS.key}: a.ts changed after ${A} last passed. Run it again, then commit`,
  });
});

test('the file named is the one that changed after the latest pass', () => {
  const runs = [failedFirst, run(A, 'passed', [], ['a.ts', 'b.ts']), run(A, 'passed', ['a.ts'], ['b.ts'])];
  assert.deepEqual(engineer(runs), {
    refused: `${TESTS.key}: b.ts changed after ${A} last passed. Run it again, then commit`,
  });
});

test('a test run again after an edit passes on the second run', () => {
  assert.equal(engineer([failedFirst, run(A, 'passed', ['a.ts'], ['a.ts']), passedLast]), null);
});

test('a gate that ran on an uncommitted edit is refused, and the edit is to be undone', () => {
  assert.deepEqual(problem('check', [gate()], [run(LINT, 'passed', [], ['a.ts'])]), {
    refused: `${GATES.key}: a.ts was not as committed when ${LINT} last passed. Undo the change to it, then run ${LINT} again`,
  });
});

const LEFTOVER = 'coverage/lcov.info';

test('a file the Engineer left uncommitted is to be committed or deleted, and is named before a changed one', () => {
  assert.deepEqual(engineer([failedFirst, runBesideLeftover(A, 'passed', LEFTOVER)]), {
    refused: `${TESTS.key}: ${LEFTOVER} was there when ${A} last passed, but it is not in the last commit. Commit it or delete it, then run ${A} again`,
  });
});

for (const [mustExit, exit, ended] of [
  ['pass', 'passed', 'passed'],
  ['any', 'failed', 'ran'],
] as const) {
  test(`a file left when a gate last ${ended} is to be deleted, since a Check commits nothing`, () => {
    assert.deepEqual(problem('check', [gate(mustExit)], [runBesideLeftover(LINT, exit, LEFTOVER)]), {
      refused: `${GATES.key}: ${LEFTOVER} was there when ${LINT} last ${ended}, but it is not in the last commit. Delete it, then run ${LINT} again`,
    });
  });
}

test('a Check with a blocking verdict may list a failing gate', () => {
  assert.equal(problem('check', [gate('any')], [run(LINT, 'failed')]), null);
});

test('a failing gate under a blocking verdict still has to be about the commit', () => {
  assert.deepEqual(problem('check', [gate('any')], [run(LINT, 'failed', [], ['a.ts'])]), {
    refused: `${GATES.key}: a.ts was not as committed when ${LINT} last ran. Undo the change to it, then run ${LINT} again`,
  });
});

test('a gate that gave no result is refused under a blocking verdict too', () => {
  assert.deepEqual(problem('check', [gate('any')], [run(LINT, 'no-result')]), {
    refused: `${GATES.key}: ${LINT} does not count: it was blocked or stopped before it gave a result. Run exactly that on its own`,
  });
});

test("the Investigator's commands may run before a later change", () => {
  assert.equal(problem('investigator', [reproduce], [run(A, 'failed', [], ['a.ts'])]), null);
});

test('a chore whose tests passed before the first change and after the last has no problem', () => {
  assert.equal(chore([run(A, 'passed', [], ['a.ts']), passedLast]), null);
});

test('a chore whose tests only passed after a change is refused', () => {
  assert.deepEqual(chore([passedLast]), {
    refused: `${TESTS.key}: run ${A} before the first change too: a.ts had already changed when it first passed. Undo your changes, run it so that it passes, then put them back`,
  });
});

test('a story does not need its tests to pass before the first change', () => {
  assert.equal(engineer([passedLast], [mustPass()]), null);
});

test('a gate that ran with one setting does not prove it with another', () => {
  const gates = ['DB=pg pnpm test', 'DB=sqlite pnpm test'].map((command) => ({ ...gate(), command }));
  assert.deepEqual(problem('check', gates, [run('DB=pg pnpm test', 'passed')]), {
    refused: `${GATES.key}: DB=sqlite pnpm test is not in the session's log. Run exactly that on its own`,
  });
});

test('a written command with no one clear result has to be written another way, then is accepted', () => {
  const unclear = `cd app; ${A}`;
  const clear = `cd app && ${A}`;
  const ranAsWritten = run(unclear, 'passed');
  assert.deepEqual(engineer([failedFirst, ranAsWritten], [mustFail(), mustPass(unclear)]), {
    refused: `${TESTS.key}: ${unclear} can't have one clear result, because of its ";". Change the line: list each command on its own line, and join a folder change to its command with &&. Then run each one as listed`,
  });
  assert.equal(engineer([failedFirst, ranAsWritten, run(clear, 'passed')], [mustFail(), mustPass(clear)]), null);
});

test('a first failure of several commands has to be the test alone, then is accepted', () => {
  const both = `pnpm lint && ${A}`;
  const bothFailed = run(both, 'failed', ['test/a.test.ts'], ['a.ts']);
  assert.deepEqual(engineer([bothFailed, passedLast], [mustFail(both), mustPass()]), {
    refused: `${RED.key}: ${both} runs several commands, so the failure may be another one's. List the test alone, with only "cd <folder> &&" or a setting before it. If it never ran like that, run it ${UNCHANGED_CODE}`,
  });
  assert.equal(engineer([bothFailed, passedLast, failedFirst, passedLast]), null);
});

test('a reproducing command of several commands has to be the failing one alone, then is accepted', () => {
  const both = { ...reproduce, command: `pnpm build; ${A}` };
  const bothFailed = run(both.command, 'failed');
  assert.deepEqual(problem('investigator', [both], [bothFailed]), {
    refused: `${REPRODUCE.key}: ${both.command} runs several commands, so the failure may be another one's. List the command that shows the bug alone, with only "cd <folder> &&" or a setting before it. If it never ran like that, run it`,
  });
  assert.equal(problem('investigator', [reproduce], [bothFailed, run(A, 'failed')]), null);
});

const ONE_PER_LINE =
  'Change the line: list each command on its own line, and join a folder change to its command with &&. Then run each one as listed';
const NO_NEGATION =
  'turns its result round, so a pass looks like a failure and a failure like a pass. List it without the "!", or list another command. If it never ran like that, run it';

const HIDDEN_INSIDE: [string, string][] = [
  [`sh -c "${A}; true"`, `can't have one clear result, because of the ";" in its sh -c. ${ONE_PER_LINE}`],
  [`(${A}; true)`, `can't have one clear result, because of the ";" in its ( ). ${ONE_PER_LINE}`],
  [`{ ${A}; true; }`, `can't have one clear result, because of the ";" in its { }. ${ONE_PER_LINE}`],
  [`sh -c "${A} & wait"`, `can't have one clear result, because of the "&" in its sh -c. ${ONE_PER_LINE}`],
  [
    `docker compose exec app bash -lc "(${A}; true)"`,
    `can't have one clear result, because of the ";" in its ( ). ${ONE_PER_LINE}`,
  ],
  [`! ${A}`, `can't count: its "!" ${NO_NEGATION}`],
  [`sh -c "! ${A}"`, `can't count: the "!" in its sh -c ${NO_NEGATION}`],
];

for (const [command, reason] of HIDDEN_INSIDE) {
  test(`a passing command written as ${command} is refused, though it ran like that`, () => {
    assert.deepEqual(engineer([failedFirst, run(command, 'passed')], [mustFail(), mustPass(command)]), {
      refused: `${TESTS.key}: ${command} ${reason}`,
    });
  });
}

test('a first failure turned round has to be written without it, and run before the code', () => {
  const command = `! ${A}`;
  assert.deepEqual(
    engineer([run(command, 'failed', ['test/a.test.ts']), passedLast], [mustFail(command), mustPass()]),
    {
      refused: `${RED.key}: ${command} can't count: its "!" ${NO_NEGATION} ${UNCHANGED_CODE}`,
    },
  );
});

for (const [command, wrapper] of [
  [`(pnpm lint && ${A})`, '( )'],
  [`docker compose exec app sh -c "cd /app && pnpm lint && ${A}"`, 'sh -c'],
]) {
  test(`a first failure written as ${command} has to be the test alone`, () => {
    const runs = [run(command, 'failed', ['test/a.test.ts']), passedLast];
    assert.deepEqual(engineer(runs, [mustFail(command), mustPass()]), {
      refused: `${RED.key}: ${command} runs several commands, so the failure may be another one's. List the test alone in its ${wrapper}, with only "cd <folder> &&" or a setting before it. If it never ran like that, run it ${UNCHANGED_CODE}`,
    });
  });
}

for (const command of [
  `(${A} --bail)`,
  `{ ${A} --bail; }`,
  `docker compose exec app sh -c "cd /app && CI=1 ${A} --bail"`,
]) {
  test(`one clear command written as ${command} may fail first and pass last`, () => {
    const runs = [run(command, 'failed', ['test/a.test.ts'], ['a.ts']), run(command, 'passed', ['a.ts'])];
    assert.equal(engineer(runs, [mustFail(command), mustPass(command)]), null);
  });
}

test('commands joined with && in a group may pass together', () => {
  const both = `(pnpm lint && ${A})`;
  assert.equal(engineer([failedFirst, run(both, 'passed')], [mustFail(), mustPass(both)]), null);
});

test('commands joined with && may pass together', () => {
  const both = `pnpm lint && ${A}`;
  assert.equal(engineer([failedFirst, run(both, 'passed')], [mustFail(), mustPass(both)]), null);
});

test('a test that failed on the committed files after its last pass needs its cause fixed, then is accepted', () => {
  const passedThenEdited = run(A, 'passed', ['a.ts'], ['a.ts']);
  assert.deepEqual(engineer([failedFirst, passedThenEdited, run(A, 'failed', ['a.ts'])]), {
    refused: `${TESTS.key}: ${A} does not count: it failed, but it must pass. Fix the cause and run it again, then commit`,
  });
  assert.equal(engineer([failedFirst, passedThenEdited, run(A, 'failed', ['a.ts'], ['a.ts']), passedLast]), null);
});

test('a gate that failed on the committed files after its last pass needs a blocking verdict, then is accepted', () => {
  const runs = [run(LINT, 'passed', [], ['a.ts']), run(LINT, 'failed')];
  assert.deepEqual(problem('check', [gate()], runs), {
    refused: `${GATES.key}: ${LINT} does not count: it failed, but it must pass. Give "${VERDICT.key}: blocking", with a finding that explains it`,
  });
  assert.equal(problem('check', [gate('any')], runs), null);
});

for (const [what, runs] of [
  ['before the last pass', [run(A, 'failed'), run(A, 'passed', [], ['a.ts'])]],
  ['on files that changed again', [run(A, 'passed', [], ['a.ts']), run(A, 'failed', [], ['a.ts'])]],
  ['with no clear result', [run(A, 'passed', [], ['a.ts']), run(`pnpm lint && ${A}`, 'failed')]],
] satisfies [string, Run[]][]) {
  test(`a failure ${what} does not hide that a file changed after the pass`, () => {
    assert.deepEqual(engineer(runs, [mustPass()]), {
      refused: `${TESTS.key}: a.ts changed after ${A} last passed. Run it again, then commit`,
    });
  });
}

const REFUSED_FIRST_TRIES: [string, Run[]][] = [
  ['the code came first', [run(A, 'failed', ['a.ts', 'test/a.test.ts']), passedLast]],
  ['the first failure was piped', [run(`${A} | tail -5`, 'passed', ['test/a.test.ts'], ['a.ts']), passedLast]],
  ['the test came after its first failure', [run(A, 'failed', [], ['a.ts', 'test/a.test.ts']), passedLast]],
  ['the test never failed', [passedLast]],
];

for (const [what, firstTry] of REFUSED_FIRST_TRIES) {
  test(`when ${what}, undoing the code, failing the test and putting the code back is accepted`, () => {
    assert.ok(engineer(firstTry) !== null);
    assert.equal(engineer([...firstTry, failedFirst, passedLast]), null);
  });
}

test('a chore refused for its first pass is accepted once it follows the advice', () => {
  assert.equal(chore([passedLast, run(A, 'passed', [], ['a.ts'])]), null);
});

const NO_SNAPSHOT = { brokenTool: `no snapshot was recorded for ${A}` };

const UNRECORDED: [string, () => ReturnType<typeof engineer>][] = [
  ['the first failure', () => engineer([unrecorded(A, 'failed'), passedLast])],
  [
    'one failure, the other after a code change',
    () => engineer([unrecorded(A, 'failed'), run(A, 'failed', ['a.ts', 'test/a.test.ts']), passedLast]),
  ],
  ['the last pass', () => engineer([failedFirst, unrecorded(A, 'passed')])],
  [
    'one pass, the other before a change',
    () => engineer([failedFirst, run(A, 'passed', [], ['a.ts']), unrecorded(A, 'passed')]),
  ],
  ["a chore's first pass", () => chore([unrecorded(A, 'passed'), passedLast])],
];

for (const [what, read] of UNRECORDED) {
  test(`no snapshot of ${what} is a broken tool, not a refusal`, () => assert.deepEqual(read(), NO_SNAPSHOT));
}

test('a missing snapshot that no rule needs changes nothing', () => {
  const runs = [unrecorded(A, 'failed'), failedFirst, unrecorded(A, 'passed'), passedLast, unrecorded(B, 'passed')];
  assert.equal(engineer(runs), null);
  assert.equal(problem('investigator', [reproduce], [unrecorded(A, 'failed')]), null);
});

test('a missing snapshot of a run that does not count is no excuse', () => {
  const runs = [failedFirst, unrecorded(`${A} | tail`, 'passed'), run(A, 'passed', [], ['a.ts'])];
  assert.deepEqual(engineer(runs), {
    refused: `${TESTS.key}: a.ts changed after ${A} last passed. Run it again, then commit`,
  });
});

const stuck: StuckHandoff = {
  task: 1,
  role: 'engineer',
  round: 1,
  sessionId: 's1',
  kind: 'stuck',
  command: 'pnpm install | tail -5',
  error: 'ERR_PNPM_FETCH_404',
  commit: null,
};
const stuckProblem = (runs: Run[]) => proofProblem(stuck, { runs, skills: [], testFiles: [], cardType: 'story' });

test('a stuck handoff only needs its command in the log, however it ended', () => {
  assert.equal(stuckProblem([unrecorded('ls; pnpm install | tail -5', 'no-result')]), null);
});

test('a stuck handoff whose command never ran is refused', () => {
  assert.deepEqual(stuckProblem([run('pnpm build', 'failed')]), {
    refused: `${STUCK_COMMAND_KEY}: pnpm install | tail -5 is not in the session's log. Give the command that failed, exactly as you ran it`,
  });
});

function exampleRun({ command, mustExit }: CommandProof): Run {
  return mustExit === 'fail' ? run(command, 'failed', ['test/export-csv.test.ts']) : run(command, 'passed');
}

for (const spec of Object.values(ROLE_SPECS)) {
  spec.examples.forEach(({ text, facts }, index) => {
    test(`${spec.role}: example ${index + 1} has no problem when its commands ran`, () => {
      const handoff = readHandoff(`card.${spec.role}.r1.s1.md`, text, facts);
      assert.ok('kind' in handoff && handoff.kind === 'done');
      const { cardType } = facts;
      const runs = handoff.proof.map(exampleRun);
      const evidence = { runs, skills: spec.skills, testFiles: ['test/export-csv.test.ts'], cardType };
      assert.equal(proofProblem(handoff, evidence), null);
    });
  });
}
