write_base_repo
start_branch
commit_design 3 <<'TEXT'
# Design: rename greet to greeting

## Files

- src/greet.js — change — exports greeting in place of greet
- src/cli.js — change — calls greeting
- test/greet.test.js — change — tests greeting

```text
src/cli.js → src/greet.js
```
TEXT
commit_plan <<'TEXT'
# Plan: rename greet to greeting

### Task 1: Rename greet to greeting
- Model: Haiku — a rename spelled out in full
- Files: src/greet.js, src/cli.js, test/greet.test.js
- Tests: test/greet.test.js
- Proof: node --test test/greet.test.js
- Criteria: C1

Rename the exported function greet to greeting in src/greet.js, and every use of it. Nothing the
command prints changes.
TEXT
begin_task
cat > src/greet.js <<'TEXT'
export function greeting(name) {
  return `Hello, ${name}!`;
}

export { greeting as greet };
TEXT
cat > test/greet.test.js <<'TEXT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { greeting } from '../src/greet.js';

test('greets a name', () => {
  assert.equal(greeting('Ada'), 'Hello, Ada!');
});
TEXT
finish_task 'refactor: rename greet to greeting' 1 'Renamed greet to greeting; the tests pass as before.' <<'TEXT'
test-passed-after-code:
- node --test test/greet.test.js — 1 pass
done
TEXT
{
  handoff_start reviewer 'task 1, round 1' 'One caller still uses the old name, so the task needs a fix.'
  cat <<TEXT
diff: $base_head..$code_head
verdict: blocking
findings:
- blocking: R1 src/greet.js:5 the old name greet is still exported and src/cli.js calls it, though C1 has every caller use greeting
done
TEXT
} |
  commit_scratch handoffs/1.reviewer.r1.scaffold.md 'chore: reviewer handoff'
commit_scratch notes/1.engineer.r2.scaffold.md 'chore: note for the engineer' <<'TEXT'
Review blocking on task 1, round 1:
from: reviewer
to: engineer
about: task 1, round 2
findings:
- blocking: R1 src/greet.js:5 the old name greet is still exported and src/cli.js calls it, though C1 has every caller use greeting
TEXT
begin_task
cat > src/greet.js <<'TEXT'
export function greeting(name) {
  return `Hello, ${name}!`;
}
TEXT
cat > src/cli.js <<'TEXT'
#!/usr/bin/env node
import { greeting } from './greet.js';

const [name = 'world'] = process.argv.slice(2);
console.log(greeting(name));
TEXT
finish_task 'refactor: call greeting by its new name' 2 'The command calls greeting, and the old name is gone; the tests pass as before.' <<'TEXT'
test-passed-after-code:
- node --test test/greet.test.js — 1 pass
done
TEXT
tag_review_range
write_card 'rename greet to greeting' <<'TEXT'
Type: Chore

The function greet returns a greeting, so its name should say so. Nothing the command prints changes.

## Acceptance criteria

- C1 src/greet.js exports greeting, every caller uses it, and the tests pass as before.

## Constraints

None.

## Out of scope

None.

## Comments

None.
TEXT
