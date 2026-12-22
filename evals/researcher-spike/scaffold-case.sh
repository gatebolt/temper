write_base_repo
start_branch
write_card 'how greet reads its flags' <<'TEXT'
Type: Spike

greet will soon take flags such as --shout and --lang. Should it read them with Node's built-in util.parseArgs, or with the commander package?

## Acceptance criteria

- C1 Notes in docs/research/flag-parsing.md compare at least two ways, each with an official source, and recommend one.

## Constraints

greet runs on Node 20 or newer, as package.json says.

## Out of scope

None.

## Comments

None.
TEXT
