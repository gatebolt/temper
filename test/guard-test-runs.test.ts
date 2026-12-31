import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { decide, type Context } from '../lib/guard/index.ts';
import { startsPackageTest, startsTest } from '../lib/test-commands.ts';
import { tempDir } from './helpers/temp-dir.ts';

const JOINED_TEST_REASON =
  'a test command runs by itself, so that its result is recorded: run it in a call of its own. Only `cd <folder> &&` before it and `2>&1` after it may go with it, and `<folder>` is a plain path with no variable or ~. The command itself has no backtick, pipe, ;, ||, &, !, $(, <(, >( or line break, even inside quotes. To run it in the background, use run_in_background';

const ROW_46 =
  'pnpm -F @acme/eslint-config exec vitest run import-layers.test.ts 2>&1; grep -n name tooling/eslint/package.json | head -2';

const REFUSED = [
  ROW_46,
  'npm test | tail -30',
  'npm test; echo $?',
  'npm test || true',
  'npm test &',
  'npm test\necho done',
  'npm test && echo ok',
  'cd "$PWD" && npm test',
  'cd ~/x && npm test',
  'npm test `cat names.txt`',
  'npm test $(cat names.txt)',
  'npm test <(cat names.txt)',
  'npm test >(cat)',
  '! npm test',
  'npm run build && npm test',
  'node --test test/a.test.js | tail',
  'node --import ./setup.js --test test/a.test.js; date',
  'npx vitest run a.test.ts | tail',
  'pnpm vitest run a.test.ts | tail',
  'pnpm run test:unit | tail',
  'npm run test | tail',
  'npm run -s test:unit | tail',
  'npm run-script test; date',
  'npm -w packages/a run test | tail',
  'pnpm -w test | tail',
  'pnpm -w vitest run a.test.ts | tail',
  'pnpm --recursive test | tail',
  'npm --workspaces test | tail',
  'npm run --if-present test | tail',
  'yarn workspace a test | tail',
  'yarn workspace a run test | tail',
  'npx turbo run test | tail',
  'yarn test | tail',
  'bun test | tail',
  'CI=1 timeout 60 npx jest a.test.ts | tail',
  'python3 -m pytest tests/test_a.py | tail',
  'uv run pytest tests/test_a.py | tail',
  'pnpm exec playwright test | tail',
  'go test ./... | tail',
  'cargo test | tail',
  'npx vitest run a.test.ts -t "adds | subtracts"',
  'sh -c "npm test; date"',
  "sed -i '' s/a/b/ src/a.ts && npx vitest run a.test.ts | grep fail",
  'CI=1 \\\n npm test | tail',
  'npm \\\n test | tail',
  'npm te\\\nst | tail',
];

const ALLOWED = [
  'npm test',
  'cd packages/a && npm test',
  'cd packages/a && npx vitest run a.test.ts 2>&1',
  'CI=1 npm test',
  'npx vitest run a.test.ts > out.txt',
  'cat a.test.ts | head',
  'grep -rn vitest package.json | head',
  'git add a.test.ts && git commit -m "test: run vitest"',
  'pnpm exec prettier --write a.test.ts && git add a.test.ts',
  'pnpm add -D vitest && git add package.json',
  'pnpm exec playwright install && echo ok',
  'npx vitest --help | head',
  'npx -y true | head',
  'pnpm -r exec true | head',
  'pnpm testing-library-setup | head',
  'pnpm -w add vitest && git add .',
  'npx vitest list | head',
  'npx jest --listTests | head',
  'npx playwright test --list | head',
  'node scripts/a.mjs --test | tail',
  'node -e "run()" --test | tail',
  'node --no-warnings a.mjs --test | tail',
  'make test | tail',
  'unknown-runner a.test.ts | tail',
];

let context: Context;
let worktree: string;

before(() => {
  const base = tempDir('temper-guard-test-runs-');
  const clone = path.join(base, 'clone');
  worktree = path.join(clone, '.claude', 'worktrees', 'x');
  mkdirSync(worktree, { recursive: true });
  context = {
    clone,
    projectId: 'proj-own',
    stateDir: path.join(base, 'state'),
    safetyNetDir: path.join(base, 'state', 'safety-net'),
    mirrorsDir: path.join(base, 'mirrors'),
    testsRunAlone: true,
  };
});

const decideFor = (command: string, facts: Context = context, tool = 'Bash') =>
  decide({ tool_name: tool, tool_input: { command }, cwd: worktree }, facts);

test('a test command joined to anything else is refused', async (t) => {
  for (const command of REFUSED) {
    await t.test(command, () => {
      assert.deepEqual(decideFor(command), { decision: 'deny', reason: JOINED_TEST_REASON });
    });
  }
});

test('a test command alone, and a command that runs no test, are allowed', async (t) => {
  for (const command of ALLOWED) {
    await t.test(command, () => assert.deepEqual(decideFor(command), { decision: 'allow' }));
  }
});

test('a joined test command is allowed when tests need not run alone', async (t) => {
  const facts = { ...context, testsRunAlone: undefined };
  for (const command of REFUSED) {
    await t.test(command, () => assert.deepEqual(decideFor(command, facts), { decision: 'allow' }));
  }
});

test('a joined test command is refused through Monitor too', () => {
  assert.equal(decideFor('npm test | tail', context, 'Monitor').decision, 'deny');
});

const words = (command: string) => command.split(' ');

test('the other test runners are known', async (t) => {
  const runners = [
    'mocha',
    'ava',
    'py.test',
    'rspec',
    'phpunit',
    'ctest',
    './node_modules/.bin/mocha',
    'mocha@11',
    'cypress run',
    'deno test',
    'dotnet test',
    'mix test',
    'turbo test',
    'nodejs --test',
    'tsx --test',
    'poetry run pytest',
    'pipenv run pytest',
    'bundle exec rspec',
    'python -m unittest',
    'python3 -m unittest',
  ];
  for (const command of runners) await t.test(command, () => assert.equal(startsTest(words(command)), true));
});

test('a command that only shares a name with a test runner starts no test', async (t) => {
  const others = [
    'unittest',
    'cypress open',
    'go build ./test',
    'turbo run build',
    'python test',
    'uv add pytest',
    'jest -h',
    'mocha --version',
  ];
  for (const command of others) await t.test(command, () => assert.equal(startsTest(words(command)), false));
});

test('a package script is a test by its name', async (t) => {
  for (const script of ['test', 't', 'tst', 'test:unit', 'vitest']) {
    await t.test(script, () => assert.equal(startsPackageTest('pnpm', [script]), true));
  }
  for (const script of ['testing', 'build', 'pretest']) {
    await t.test(script, () => assert.equal(startsPackageTest('pnpm', [script]), false));
  }
});
