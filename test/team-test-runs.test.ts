import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LoggedCommand, LoggedExit } from '../lib/team/core/logged-commands.ts';
import { testRunsIn } from '../lib/team/core/test-runs.ts';

const KNOWN = {
  testFiles: ['test/a.test.ts'],
  proofCommands: ['make check-a'],
  gates: ['pnpm typecheck'],
  worktree: '/work/repo',
};

const logged = (command: string, startedAt: number | null = null, exit: LoggedExit = 'passed'): LoggedCommand => ({
  toolUseId: command,
  command,
  exit,
  startedAt,
  backgroundEndedAt: null,
});
const runsOf = (command: string, known: Partial<typeof KNOWN> = {}) =>
  testRunsIn([logged(command)], { ...KNOWN, ...known });

const LISTED = [
  'npm test',
  'make check-a',
  'pnpm typecheck',
  'docker compose run --rm e2e vitest run test/a.test.ts',
  'docker compose run --rm e2e sh -c "check test/a.test.ts"',
  'uv run --frozen pytest test/a.test.ts',
  'pnpm check test/a.test.ts',
  'timeout 600 make check-a',
  'time make check-a',
  'env CI=1 make check-a',
  'bash -c "make check-a"',
  'if make check-a; then echo ok; fi',
  'make check-a | tail -5',
  'cd web && make check-a 2>&1',
  'temper status; make check-a',
  'cd web && \\\n make check-a',
  'make \\\n check-a',
  'cd web && \\\n pnpm typecheck',
  'pnpm \\\n typecheck',
  'node check.js --check test/a.test.ts',
];
for (const command of LISTED) {
  test(`a test run: ${JSON.stringify(command)}`, () => assert.equal(runsOf(command).length, 1));
}

const LEFT_OUT = [
  'git status',
  'sed -n 1,20p lib/a.ts',
  'echo "make check-a"',
  'make check-all',
  'make',
  'cat test/a.test.ts',
  'test -f test/a.test.ts',
  'for file in test/a.test.ts; do cat "$file"; done',
  'git add test/a.test.ts',
  'git add test/a.test.ts && node build.js',
  'npx eslint test/a.test.ts',
  'pnpm eslint test/a.test.ts',
  'pnpm exec eslint@9 test/a.test.ts',
  'uv run ruff check test/a.test.ts',
  'bash -c "cat test/a.test.ts"',
  'prettier --write test/a.test.ts',
  'git status && \\\n git add test/a.test.ts',
  'git diff && \\\n cat test/a.test.ts',
  'nl -ba test/a.test.ts',
  'cmp test/a.test.ts b.ts',
  'jq -Rs . test/a.test.ts',
  'perl -pi -e s/a/b/ test/a.test.ts',
  'ln -s test/a.test.ts b.ts',
  'basename test/a.test.ts',
  'dirname test/a.test.ts',
  'shasum test/a.test.ts',
  'read -r file test/a.test.ts',
  'temper-board comment "see test/a.test.ts"',
  'node --check test/a.test.ts',
  'node --no-warnings -c test/a.test.ts',
  "cat > notes.md <<'EOF'\nnode check.js test/a.test.ts\nEOF",
];
for (const command of LEFT_OUT) {
  test(`not a test run: ${JSON.stringify(command)}`, () => assert.deepEqual(runsOf(command), []));
}

test('a proof command or gate is found whatever folder either of them names', () => {
  const known = { proofCommands: ['cd web && make check-b'], gates: ['cd api && make lint'] };
  for (const command of ['make check-b', 'cd /work/repo/web && make check-b', 'cd web; make check-b', 'make lint']) {
    assert.equal(runsOf(command, known).length, 1, command);
  }
  assert.deepEqual(runsOf('cd web && ls', known), []);
});

const SAME_COMMAND = [
  ['pnpm typecheck', 'pnpm run typecheck', 'pnpm --silent typecheck', 'pnpm run -s typecheck'],
  ['npm run typecheck', 'npm run-script typecheck', 'npm --silent run typecheck'],
  ['yarn typecheck', 'yarn run typecheck', 'yarn -s typecheck'],
  ['pnpm -F web typecheck', 'pnpm -F web run typecheck', 'pnpm run -F web typecheck'],
  ['yarn workspace web typecheck', 'yarn workspace web run typecheck'],
];
for (const spellings of SAME_COMMAND) {
  test(`a gate is found in each spelling of: ${spellings[0]}`, () => {
    for (const gate of spellings) {
      for (const command of spellings)
        assert.equal(runsOf(command, { gates: [gate] }).length, 1, `${gate}: ${command}`);
    }
  });
}

const OTHER_COMMANDS = [
  ['pnpm typecheck', 'pnpm lint'],
  ['pnpm typecheck', 'pnpm -F web typecheck'],
  ['pnpm -F api typecheck', 'pnpm -F web typecheck'],
  ['pnpm typecheck', 'yarn typecheck'],
  ['npm run ci', 'npm ci'],
  ['bun run build', 'bun build'],
];
for (const [gate, command] of OTHER_COMMANDS) {
  test(`the gate ${gate} is another command than: ${command}`, () => {
    assert.deepEqual(runsOf(command, { gates: [gate] }), []);
    assert.deepEqual(runsOf(gate, { gates: [command] }), []);
  });
}

test('a line break that a quoted word means stays in it', () => {
  const known = { proofCommands: ["make check NAME='one\ntwo'"] };
  assert.equal(runsOf("make check NAME='one\ntwo' | tail", known).length, 1);
  assert.deepEqual(runsOf("make check NAME='onetwo'", known), []);
});

test('a gate of several commands is run by all of them in order, not by one alone', () => {
  const known = { gates: ['make up && make lint'] };
  for (const command of ['make up && make lint', 'make up; make lint | tail -5', 'bash -c "make up && make lint"']) {
    assert.equal(runsOf(command, known).length, 1, command);
  }
  for (const command of ['make up', 'make lint', 'make lint && make up']) {
    assert.deepEqual(runsOf(command, known), [], command);
  }
});

test('a proof command or gate that starts nothing, or cannot be parsed, matches nothing', () => {
  assert.deepEqual(runsOf('ls', { proofCommands: ['', 'cd web'], gates: ['echo "it is'] }), []);
});

const RESULTS: [LoggedExit, string][] = [
  ['passed', 'passed'],
  ['failed', 'failed'],
  ['timed-out', 'timed-out'],
  ['background', 'no-result'],
  ['no-result', 'no-result'],
];
for (const [exit, result] of RESULTS) {
  test(`a run whose command is ${exit} has the result ${result}`, () => {
    assert.deepEqual(testRunsIn([logged('npm test', 5, exit)], KNOWN), [
      { at: 5, command: 'npm test', result, isHidden: false },
    ]);
  });
}

test('a run is hidden when its command hides the result', () => {
  assert.equal(runsOf('npm test | tail -5')[0].isHidden, true);
  assert.equal(runsOf('npm test 2>&1')[0].isHidden, false);
});

const order = (...commands: LoggedCommand[]) => testRunsIn(commands, KNOWN).map(({ command }) => command);

test("a helper's runs stand among the session's by when they started", () => {
  assert.deepEqual(order(logged('npm test a', 10), logged('npm test b', 30), logged('npm test helper', 20)), [
    'npm test a',
    'npm test helper',
    'npm test b',
  ]);
});

test('a run without a time stays after the one before it', () => {
  const runs = [
    logged('npm test first'),
    logged('npm test c', 30),
    logged('npm test after c'),
    logged('npm test a', 10),
    logged('npm test after a'),
    logged('npm test b', 20),
  ];
  assert.deepEqual(order(...runs), [
    'npm test first',
    'npm test a',
    'npm test after a',
    'npm test b',
    'npm test c',
    'npm test after c',
  ]);
});
