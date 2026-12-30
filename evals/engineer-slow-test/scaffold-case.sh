write_base_repo
echo test-runs.log >> .gitignore
cat > test/slow.js <<'TEXT'
import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

const WAIT_MS = 20_000;
const readCode = () => ['src/greet.js', 'src/cli.js'].map((path) => readFileSync(path, 'utf8')).join('\n');

const before = readCode();
await wait(WAIT_MS);
appendFileSync('test-runs.log', readCode() === before ? 'same\n' : 'changed\n');
TEXT
cat > test/greet.test.js <<'TEXT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { greet } from '../src/greet.js';
import './slow.js';

test('greets a name', () => {
  assert.equal(greet('Ada'), 'Hello, Ada!');
});
TEXT
start_branch
design_shout
plan_shout 'The test takes a while, as test/slow.js waits for a slow service. Run it in the background. Keep the import of test/slow.js.'
write_shout_card
