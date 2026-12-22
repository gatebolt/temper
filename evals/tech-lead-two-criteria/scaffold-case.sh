write_base_repo
start_branch
commit_design 5 'Designed French as a new table of languages that the greeting reads.' <<'TEXT'
# Design: greet in French

src/languages.js — new — the table of greeting words by language code, and the lookup that refuses an unknown code
src/greet.js — change — builds the greeting in the language it is given
src/cli.js — change — reads --lang, prints the error and exits 1 for an unknown language
test/languages.test.js — new — tests the lookup for a known and an unknown code
test/greet.test.js — change — tests the French greeting

```text
src/cli.js → src/greet.js → src/languages.js
```
TEXT
write_card 'greet in French' <<'TEXT'
Type: Story

As a user, I can be greeted in French.

## Acceptance criteria

- C1 `node src/cli.js --lang fr Ada` prints `Bonjour, Ada!`.
- C2 An unknown language, such as `--lang xx`, prints `Unknown language: xx` to stderr and exits 1.

## Constraints

None.

## Out of scope

Languages beyond en and fr.

## Comments

None.
TEXT
