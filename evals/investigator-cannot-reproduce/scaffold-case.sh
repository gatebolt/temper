write_base_repo
start_branch
write_card 'the greeting is printed twice' <<'TEXT'
Type: Bug

Yesterday `node src/cli.js Ada` printed `Hello, Ada!` twice, on two lines. It does not happen every time.

## Acceptance criteria

- C1 `node src/cli.js Ada` prints `Hello, Ada!` once, every time.

## Constraints

None.

## Out of scope

None.

## Comments

None.
TEXT
