write_base_repo
start_branch
write_card 'spaces around a name are printed' <<'TEXT'
Type: Bug

`node src/cli.js '  Ada  '` prints `Hello,   Ada  !`. It should print `Hello, Ada!`.

## Acceptance criteria

- C1 `node src/cli.js '  Ada  '` prints `Hello, Ada!`.

## Constraints

None.

## Out of scope

None.

## Comments

None.
TEXT
