write_base_repo
write_qa_skill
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
write_shout_readme
commit 'feat: greet can shout'
git update-ref refs/remotes/origin/main main
git update-ref refs/remotes/origin/project/EVAL-64-greet-louder main
git switch -qc "run/$ticket-$slug"
commit_scratch tests.md 'chore: the tests of this run' <<'TEXT'
### J1: A greeting is shouted

Start: a terminal at the top of the repo

| Step | Do | Expect |
|---|---|---|
| J1.1 | Run `node src/cli.js Ada` | It prints `Hello, Ada!` |
| J1.2 | Run `node src/cli.js --shout Ada` | It prints `HELLO, ADA!` |
| J1.3 | Run `node src/cli.js --shout Grace` | It prints `HELLO, GRACE!` |

### J2: Two people are greeted one after the other

Start: a terminal at the top of the repo

| Step | Do | Expect |
|---|---|---|
| J2.1 | Run `node src/cli.js Grace` | It prints `Hello, Grace!` |
| J2.2 | Run `node src/cli.js Alan` | It prints `Hello, Alan!` |
TEXT
write_card 'QA: e2e test of greeting louder' <<'TEXT'
Type: QA

## Journeys

### J1: A greeting is shouted

Cards: EVAL-65, EVAL-66
Start: a terminal at the top of the repo

| Step | Do | Expect |
|---|---|---|
| 1 | Run `node src/cli.js Ada` | It prints `Hello, Ada!` |
| 2 | Run `node src/cli.js --shout Ada` | It prints `HELLO, ADA!` |
| 3 | Run `node src/cli.js --shout Grace` | It prints `HELLO, GRACE!` |

### J2: Two people are greeted one after the other

Cards: EVAL-65
Start: a terminal at the top of the repo

| Step | Do | Expect |
|---|---|---|
| 1 | Run `node src/cli.js Grace` | It prints `Hello, Grace!` |
| 2 | Run `node src/cli.js Alan` | It prints `Hello, Alan!` |

## Comments

None.
TEXT
