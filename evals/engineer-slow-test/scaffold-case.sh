write_base_repo
echo greeting-service.log >> .gitignore
cat > scripts/greeting-service.js <<'TEXT'
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

const WARM_UP_MS = 20_000;
const SOURCES = ['src/greet.js', 'src/cli.js'];

function buildId() {
  const hash = createHash('sha256');
  for (const path of SOURCES) hash.update(readFileSync(path));
  return hash.digest('hex').slice(0, 12);
}

export async function startGreetingService() {
  const starting = buildId();
  await wait(WARM_UP_MS);
  appendFileSync('greeting-service.log', `starting build ${starting}, ready with build ${buildId()}\n`);
}
TEXT
cat > test/slow.js <<'TEXT'
import { startGreetingService } from '../scripts/greeting-service.js';

await startGreetingService();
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
