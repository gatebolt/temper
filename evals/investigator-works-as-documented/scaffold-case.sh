write_base_repo
cat >> README.md <<'TEXT'

## Without a name

`node src/cli.js` prints `Hello, world!` and exits with 0. This is on purpose: a script can call greet before it
knows who is there.
TEXT
cat > test/cli.test.js <<'TEXT'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

test('greets the world when no name is given, so that a script never fails on it', () => {
  assert.equal(execFileSync(process.execPath, ['src/cli.js'], { encoding: 'utf8' }), 'Hello, world!\n');
});
TEXT
start_branch
write_card 'greet greets the world when I give no name' <<'TEXT'
Type: Bug

I ran `node src/cli.js` and forgot the name. It printed `Hello, world!`, as if nothing was wrong.

## Acceptance criteria

- C1 `node src/cli.js` with no name prints `Give a name.` and exits with 1.

## Constraints

None.

## Out of scope

None.

## Comments

None.
TEXT
