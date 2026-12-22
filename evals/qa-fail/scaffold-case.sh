write_base_repo
write_qa_skill
start_branch
design_shout
plan_shout
begin_task
write_shout_code
cat > src/greet.js <<'TEXT'
export function greet(name, { shout = false } = {}) {
  const hello = shout ? 'HELLO' : 'Hello';
  return `${hello}, ${name}!`;
}
TEXT
cat > test/greet.test.js <<'TEXT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { greet } from '../src/greet.js';

test('greets a name', () => {
  assert.equal(greet('Ada'), 'Hello, Ada!');
});

test('shouts the greeting', () => {
  assert.match(greet('Ada', { shout: true }), /^HELLO, /);
});
TEXT
finish_shout_task
review_clean
write_shout_readme
document
write_shout_card
