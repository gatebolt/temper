write_base_repo
start_branch
write_card 'greet in other languages' <<'TEXT'
Type: Story

As a user, I can choose the language of the greeting.

## Acceptance criteria

- C1 `node src/cli.js --lang fr Ada` prints `Bonjour, Ada!`.
- C2 `node src/cli.js --lang es Ada` prints `¡Hola, Ada!`.
- C3 Without --lang, greet speaks English as it does now.
- C4 An unknown language, such as `--lang xx`, prints `Unknown language: xx` to stderr and exits 1.

## Constraints

None.

## Out of scope

Reading the language from the environment. Languages beyond en, fr and es.

## Comments

None.
TEXT
