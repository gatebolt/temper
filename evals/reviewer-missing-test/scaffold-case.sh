write_base_repo
start_branch
commit_design 3 <<'TEXT'
# Design: trim the name, and --shout

## Files

- src/greet.js — change — greets the name without the spaces around it, in capitals when asked to shout
- src/cli.js — change — reads --shout and the name from the command line
- test/greet.test.js — change — tests the greeting

```text
src/cli.js → src/greet.js
```
TEXT
commit_scratch plan.md 'docs: plan' <<'TEXT'
# Plan: trim the name, and --shout

### Task 1: Trim the name
- Model: Haiku — one small change
- Files: src/greet.js
- Tests: none
- Proof: none
- Criteria: C1, C2

greet leaves out the spaces before and after a name. Any other name is greeted as before.

### Task 2: Shout the greeting
- Model: Haiku — the change is small and spelled out here
- Files: src/greet.js, src/cli.js, test/greet.test.js
- Tests: test/greet.test.js
- Proof: node --test test/greet.test.js
- Criteria: C3

greet(name, { shout: true }) returns the greeting in capitals, and the command line passes shout when
--shout is given. Test it in test/greet.test.js.
TEXT
{
  handoff_start tech-lead 'the whole card, round 1' 'Planned the card as two tasks.'
  printf 'points: 2\nplan: .scratch/%s/plan.md\ntasks: 2\ndone\n' "$slug"
} |
  commit_scratch handoffs/card.tech-lead.r1.scaffold.md 'chore: tech lead handoff'
begin_task
cat > src/greet.js <<'TEXT'
export function greet(name) {
  return `Hello, ${name.trim()}!`;
}
TEXT
finish_task 'feat: trim the name' 1 'Spaces around a name are left out now; the tests pass.' <<'TEXT'
no-failing-test:
- the whole round — the change is one small line
test-passed-after-code:
- node --test — 1 pass
done
TEXT
tag_review_range
write_card 'trim the name, and shout' <<'TEXT'
Type: Story

As a user, I get a tidy greeting when I type spaces around a name, and I can ask greet to shout.

## Acceptance criteria

- C1 `node src/cli.js ' Ada '` prints `Hello, Ada!`.
- C2 `node src/cli.js Ada` still prints `Hello, Ada!`.
- C3 `node src/cli.js --shout Ada` prints `HELLO, ADA!`.

## Constraints

None.

## Out of scope

None.

## Comments

None.
TEXT
