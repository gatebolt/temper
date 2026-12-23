write_base_repo
start_branch
commit_design 1 <<'TEXT'
# Design: name the greeting word

## Files

- src/greet.js — change — keeps the greeting word in a constant
TEXT
begin_task
cat > src/greet.js <<'TEXT'
const GREETING_WORD = 'Hello';

export function greet(name) {
  return `${GREETING_WORD}, ${name}!`;
}
TEXT
finish_task 'refactor: name the greeting word' 1 'Named the greeting word; the tests pass.' <<'TEXT'
test-passed-after-code:
- node --test test/greet.test.js — 1 pass
done
TEXT
review_clean
write_card 'name the greeting word' <<'TEXT'
Type: Chore

src/greet.js writes the word Hello inside the template. Keep it in a named constant instead.

## Acceptance criteria

- C1 The greeting word lives in one named constant, and greet prints exactly what it printed before.

## Constraints

None.

## Out of scope

None.

## Comments

None.
TEXT
