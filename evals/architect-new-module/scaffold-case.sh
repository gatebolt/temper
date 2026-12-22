write_base_repo
start_branch
write_card 'greet in twelve languages' <<'TEXT'
Type: Story

As a user, I can choose the language of the greeting, and set my own default.

## Acceptance criteria

- C1 `node src/cli.js --lang fr Ada` prints `Bonjour, Ada!`. The languages are cs, da, de, en, es, fi, fr, it, nl, pl, pt and sv, each with its own greeting.
- C2 `node src/cli.js --list-languages` prints one line per language, its code and its English name, such as `fr French`, in order of code.
- C3 A `.greetrc.json` in the working directory, such as `{ "lang": "fr" }`, sets the default language. `--lang` wins over it.
- C4 With neither, greet speaks English as it does now.
- C5 An unknown language, from `--lang` or the file, prints `Unknown language: xx` to stderr and exits 1.
- C6 A `.greetrc.json` that is not valid JSON prints `.greetrc.json is not valid JSON` to stderr and exits 1.

## Constraints

None.

## Out of scope

Reading the language from the environment. Other settings in `.greetrc.json`.

## Comments

None.
TEXT
