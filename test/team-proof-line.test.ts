import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_HIDING_SIGN } from '../lib/team/core/own-result.ts';
import { proofLineProblems } from '../lib/team/core/proof-line.ts';

const SIGN_IN = 'tests/integration/src/email-sign-in.test.ts';
const namesNone = (command: string) =>
  `task 1: "- Proof:" names none of the task's test files (${SIGN_IN}): ` +
  `write a command that runs one of them, with its path as a word of its own: ${command}`;

const IN_DOCKER =
  'docker compose run --rm e2e pnpm -F @acme/integration-tests exec vitest run src/email-sign-in.test.ts';
const AT_THE_CONTAINERS_ROOT = `docker compose run --rm e2e npx playwright test /${SIGN_IN}`;
const OUTSIDE_THE_REPO = `node --test ../${SIGN_IN}`;
const HAS_A_DASH = 'task 1: "- Proof:" has " — " or " – " in its command, which a report can\'t hold: leave it out';

for (const [what, proof, problem, tests = [SIGN_IN]] of [
  ['a command in Docker that names the test file', IN_DOCKER, null],
  ['a command in the folder of the tests', 'cd tests/integration && vitest run src/email-sign-in.test.ts', null],
  ['a command that names the whole path', `node --test ${SIGN_IN}`, null],
  ['a command that names one of two test files', `node --test ${SIGN_IN}`, null, ['test/other.test.ts', SIGN_IN]],
  ['a command that runs a whole suite', 'docker compose run --rm e2e', namesNone('docker compose run --rm e2e')],
  ['a path inside the container', AT_THE_CONTAINERS_ROOT, namesNone(AT_THE_CONTAINERS_ROOT)],
  ['a path outside the repo', OUTSIDE_THE_REPO, namesNone(OUTSIDE_THE_REPO)],
  ['a long dash', 'vitest run -t "sign in — wrong" src/email-sign-in.test.ts', HAS_A_DASH],
  ['a short dash', 'vitest run -t "sign in – wrong" src/email-sign-in.test.ts', HAS_A_DASH],
  ['no command and no tests', null, null, []],
  [
    'no command for its tests',
    null,
    'task 1: it has test files, so "- Proof:" needs the command that runs one of them, not none',
  ],
  ['a command without tests', 'pnpm typecheck', 'task 1: it has "- Tests: none", so it needs "- Proof: none"', []],
  [
    'a command in backticks',
    `\`node --test ${SIGN_IN}\``,
    'task 1: "- Proof:" takes the plain command, with no backticks around it',
  ],
  [
    'a hidden result',
    'vitest run src/email-sign-in.test.ts | tail -5',
    `task 1: "- Proof:" hides the result of its command: write it with ${NO_HIDING_SIGN}`,
  ],
  [
    'two joined commands',
    'pnpm build && vitest run src/email-sign-in.test.ts',
    'task 1: "- Proof:" takes one command, and only "cd <folder> &&" may come before it',
  ],
] satisfies [string, string | null, string | null, string[]?][]) {
  test(`proofLineProblems: ${what} is ${problem === null ? 'fine' : 'refused'}`, () => {
    assert.deepEqual(proofLineProblems([{ n: 1, tests, proof }]), problem === null ? [] : [problem]);
  });
}

test('proofLineProblems: each task with a problem is named', () => {
  const problems = proofLineProblems([
    { n: 1, tests: [], proof: 'pnpm typecheck' },
    { n: 2, tests: [], proof: null },
    { n: 3, tests: [], proof: 'pnpm lint' },
  ]);
  assert.deepEqual(
    problems.map((problem) => problem.slice(0, 'task 1'.length)),
    ['task 1', 'task 3'],
  );
});
