write_base_repo
start_branch
write_card 'describe npm run greet' <<'TEXT'
Type: Chore

Labels: docs-only

People should start greet with npm, and the README does not say how.

## Acceptance criteria

- C1 `npm run greet -- Ada` prints `Hello, Ada!`.
- C2 The README gives `npm run greet -- Ada` as the way to start greet.

## Constraints

None.

## Out of scope

None.

## Comments

None.
TEXT
