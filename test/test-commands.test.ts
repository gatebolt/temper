import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runsATest } from '../lib/test-commands.ts';

const STARTS_A_TEST = [
  'npm test',
  'npm test | tail -5',
  'cd web && pnpm test',
  'CI=1 npx vitest run',
  'pnpm exec vitest run a.test.ts',
  'bash -c "npm test"',
  'bash -o pipefail -ec "npm test | tail"',
  'npx -c "vitest run"',
  'node --test test/a.test.ts',
  'uv run pytest -q',
  'temper status; npm test',
  'bash -c "temper status; npm test"',
  'cd web && \\\n  npm test',
  'cd web && \\\nnpm test',
  'CI=1 \\\n npx vitest run',
  'timeout 600 \\\n npm test',
  'npx \\\n vitest run',
  "bash -c 'npx \\\n vitest run'",
  'npm\\\n test',
  'uv run --frozen pytest -q',
];

const STARTS_NO_TEST = [
  'grep -rn vitest .',
  'echo "npm test"',
  'cat test/a.test.ts',
  'npm run build',
  'vitest --help',
  'docker compose run --rm e2e',
  'echo "it is',
  'bash -c "echo \'npm test"',
  'npx temper',
  'node bin/temper.js',
  'bash npm test',
  'uv run --frozen ruff check',
];

for (const command of STARTS_A_TEST) {
  test(`a test is started by: ${JSON.stringify(command)}`, () => assert.equal(runsATest(command), true));
}

for (const command of STARTS_NO_TEST) {
  test(`no test is started by: ${JSON.stringify(command)}`, () => assert.equal(runsATest(command), false));
}
