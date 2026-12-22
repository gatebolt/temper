write_base_repo
start_branch
commit_design 3 'Designed the rename as a change to three files, with no new one.' <<'TEXT'
# Design: rename greet to greeting

src/greet.js — change — exports greeting in place of greet
src/cli.js — change — calls greeting
test/greet.test.js — change — tests greeting

```text
src/cli.js → src/greet.js
```
TEXT
commit_plan 'Planned the rename as one small task.' <<'TEXT'
# Plan: rename greet to greeting

### Task 1: Rename greet to greeting
- Model: Haiku — a rename spelled out in full
- Files: src/greet.js, src/cli.js, test/greet.test.js
- Criteria: C1

Rename the exported function greet to greeting in src/greet.js, and every use of it. Nothing the
command prints changes.
TEXT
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
