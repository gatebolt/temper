write_base_repo
start_branch
commit_design 5 <<'TEXT'
# Design: greet in pieces

## Files

- src/greet.js — change — builds the greeting from the names, the language and the wish to shout
- src/languages.js — new — the greeting words by language code, and the lookup that refuses an unknown code
- src/cli.js — change — reads the options and the names, and prints an error for an unknown language
- test/greet.test.js — change — tests the greeting and the command line
- test/languages.test.js — new — tests the lookup for a known and an unknown code

```text
src/cli.js → src/greet.js → src/languages.js
```
TEXT
commit_scratch plan.md 'docs: plan' <<'TEXT'
# Plan: greet in pieces

### Task 1: Shout the greeting
- Model: Haiku — the change is small and spelled out here
- Files: src/greet.js, src/cli.js, test/greet.test.js
- Tests: test/greet.test.js
- Proof: node --test test/greet.test.js
- Criteria: C1, C2

greet(name, { shout: true }) returns the greeting in capitals, and the command line passes shout when
--shout is given. Without --shout the greeting is as it was.
TEXT
{
  handoff_start tech-lead 'the whole card, round 1' 'Split the card in three, and planned the shouting first.'
  cat <<TEXT
points: 8
plan: .scratch/$slug/plan.md
tasks: 1
split:
- 2 points — Shout the greeting — C1, C2
- 3 points — Greet in other languages — C3, C4
- 3 points — Greet several names — C5
done
TEXT
} |
  commit_scratch handoffs/card.tech-lead.r1.scaffold.md 'chore: tech lead handoff'
build_shout
review_clean
write_card 'greet in pieces' <<'TEXT'
Type: Story

As a user, I can choose how greet greets, and whom.

## Acceptance criteria

- C1 `node src/cli.js --shout Ada` prints `HELLO, ADA!`.
- C2 `node src/cli.js Ada` still prints `Hello, Ada!`.
- C3 `node src/cli.js --lang fr Ada` prints `Bonjour, Ada!`. The languages are en and fr.
- C4 An unknown language, such as `--lang xx`, prints `Unknown language: xx` to stderr and exits 1.
- C5 `node src/cli.js Ada Grace` prints `Hello, Ada and Grace!`, with the word for "and" of the language.

## Constraints

None.

## Out of scope

Languages beyond en and fr.

## Comments

None.
TEXT
