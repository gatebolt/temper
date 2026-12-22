write_base_repo
start_branch
commit_scratch handoffs/card.investigator.r1.scaffold.md 'chore: root cause' <<'TEXT'
from: investigator
to: watcher
about: the whole card, round 1
summary: Found the cause, and the structure has to change.
cause: src/cli.js takes its first argument as the name and reads no flags, so --help is greeted
reproduce: node --test test/cli-help.test.js — 1 fail, printed Hello, --help!
evidence:
- src/cli.js:4 — the first argument is the name, with no check for flags
structure: yes
done
TEXT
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

Investigator: the root cause is in .scratch/help-flag/handoffs/card.investigator.r1.scaffold.md. Flags need a place of their own, so the structure changes.
TEXT
