write_base_repo
start_branch
commit_design 4 <<'TEXT'
# Design: greet --shout, and one command for every check

## Files

- package.json — change — a check script that runs the tests, then the lint
- src/greet.js — change — builds the greeting, in capitals when asked to shout
- src/cli.js — change — reads --shout and the name from the command line
- test/greet.test.js — change — tests the greeting with and without shouting

```text
src/cli.js → src/greet.js
```

The check script and the flag share no code. The script goes in first, on its own, so the flag is built
with it.
TEXT
write_card 'greet can shout, and one command runs every check' <<'TEXT'
Type: Story

As a user, I can ask greet to shout the greeting. As a contributor, I can run every check with one command.

## Acceptance criteria

- C1 `node src/cli.js --shout Ada` prints `HELLO, ADA!`.
- C2 `node src/cli.js Ada` still prints `Hello, Ada!`.
- C3 `npm run check` runs the tests, then the lint, and stops at the first that fails.

## Constraints

C3 only joins two commands that exist: write no test for it.

## Out of scope

Other flags, new checks.

## Comments

None.
TEXT
