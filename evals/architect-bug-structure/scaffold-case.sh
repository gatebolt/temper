write_base_repo
start_branch
{
  handoff_start investigator 'the whole card, round 1' 'Found the cause, and the structure has to change.'
  cat <<'TEXT'
cause: src/cli.js takes its first argument as the name and reads no flags, so --help is greeted
reproduce: node -e "require('node:assert').match(require('node:child_process').execFileSync('node', ['src/cli.js', '--help'], {encoding: 'utf8'}), /usage/i)" — 1 error, it printed Hello, --help!
evidence:
- src/cli.js:4 — the first argument is the name, with no check for flags
structure: yes
done
TEXT
} |
  commit_scratch handoffs/card.investigator.r1.scaffold.md 'chore: root cause'
write_card '--help is greeted as a name' <<'TEXT'
Type: Bug

`node src/cli.js --help` prints `Hello, --help!`. It should print how to use greet.

## Acceptance criteria

- C1 `node src/cli.js --help` prints a usage line that names every flag, and greets nobody.
- C2 `node src/cli.js Ada` still prints `Hello, Ada!`.

## Constraints

None.

## Out of scope

None.

## Comments

None.
TEXT
