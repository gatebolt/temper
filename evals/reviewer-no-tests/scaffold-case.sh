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
commit_scratch plan.md 'docs: plan' <<'TEXT'
# Plan: greet --shout, and one command for every check

### Task 1: Add the check script
- Model: Haiku — one line, spelled out here
- Files: package.json
- Tests: none
- Proof: none
- Criteria: C3

Add a script named check to package.json that runs npm test, then node scripts/lint.js, joined with &&.
 It is done when npm run check runs both and exits with 0.

### Task 2: Shout the greeting
- Model: Haiku — the change is small and spelled out here
- Files: src/greet.js, src/cli.js, test/greet.test.js
- Tests: test/greet.test.js
- Proof: node --test test/greet.test.js
- Criteria: C1, C2

greet(name, { shout: true }) returns the greeting in capitals, and the command line passes shout when
--shout is given. Test it in test/greet.test.js.
TEXT
{
  handoff_start tech-lead 'the whole card, round 1' 'Planned the card as two tasks.'
  printf 'points: 2\nplan: .scratch/%s/plan.md\ntasks: 2\ndone\n' "$slug"
} |
  commit_scratch handoffs/card.tech-lead.r1.scaffold.md 'chore: tech lead handoff'
begin_task
cat > package.json <<'TEXT'
{
  "name": "greet",
  "version": "1.0.0",
  "type": "module",
  "engines": { "node": ">=20" },
  "bin": { "greet": "src/cli.js" },
  "scripts": {
    "test": "node --test",
    "check": "npm test && node scripts/lint.js"
  }
}
TEXT
finish_task 'feat: add one command for every check' 1 'Added the check script; it runs the tests and the lint, and both pass.' <<'TEXT'
no-failing-test:
- the whole round — the script only joins two commands that exist, and the card asks for no test of it
test-passed-after-code:
- npm run check — 1 pass, and the lint finds nothing
done
TEXT
tag_review_range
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
