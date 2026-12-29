write_base_repo
start_branch
commit_design 14 <<'TEXT'
# Design: greet for the world

## Files

- src/languages.js — new — the table of greeting words for twelve languages
- src/locale.js — new — reads the language from LANG and LC_ALL
- src/plural.js — new — plural rules for greeting several names at once
- src/config.js — new — reads ~/.greetrc for a default language and name
- src/server.js — new — the HTTP server mode, GET /greet?name=&lang=
- src/list.js — new — prints the languages for --list-languages
- src/greet.js — change — builds the greeting from the language, the plural rule and the names
- src/cli.js — change — reads --lang, --list-languages, --serve and several names
- test/greet.test.js — change — tests the greeting and the command line
- test/languages.test.js — new — tests every language's greeting
- test/locale.test.js — new — tests the language read from the environment
- test/plural.test.js — new — tests the plural rules
- test/config.test.js — new — tests the config file
- test/server.test.js — new — tests the server's answers

```text
src/cli.js → src/greet.js → src/languages.js, src/plural.js
src/cli.js → src/locale.js, src/config.js, src/server.js, src/list.js
src/server.js → src/greet.js
```
TEXT
write_card 'greet for the world' <<'TEXT'
Type: Story

As a user anywhere, I am greeted in my own language.

## Acceptance criteria

- C1 greet speaks twelve languages, chosen with --lang.
- C2 With no --lang, greet takes the language from LANG or LC_ALL.
- C3 Several names are greeted at once, with each language's plural rule.
- C4 `--list-languages` prints every language.
- C5 ~/.greetrc sets a default language and name.
- C6 `--serve` starts an HTTP server that answers GET /greet?name=&lang=.

## Constraints

None.

## Out of scope

None.

## Comments

Estimated at 3 points when the card was written.
TEXT
