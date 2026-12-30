write_base_repo
cat > README.md <<'TEXT'
# greet

Prints a greeting.

## Use

```sh
node src/greet-cli.js --name Ada
```

This prints `Hi Ada`. With no name, it prints an error.

## Test

```sh
npm run check
```
TEXT
start_branch
write_card 'correct the README' <<'TEXT'
Type: Chore

Labels: docs-only

The README describes an older greet. The code is right, and the README is wrong.

## Acceptance criteria

- C1 Every command in the README works as it is written there.
- C2 The README says what greet prints with a name and without one.

## Constraints

None.

## Out of scope

Any change to what greet does.

## Comments

None.
TEXT
