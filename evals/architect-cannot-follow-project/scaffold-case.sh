write_base_repo
commit 'chore: start greet'
git update-ref refs/remotes/origin/main main
git switch -q --detach
mkdir -p .scratch/eval-60-remember-people
cat > .scratch/eval-60-remember-people/design.md <<'TEXT'
# Design: greet remembers people

Nothing is written to disk: people live in memory for one run. src/people.js holds them in a Map, from the
name to the number of times that greet has met them.

## Files

- src/people.js — new — keeps the people of this run in a Map
- src/greet.js — change — builds the greeting, warmer for a person that it has met
- src/cli.js — change — reads the names and prints a greeting for each

```text
src/cli.js → src/greet.js
src/cli.js → src/people.js
```
TEXT
git add -f .scratch/eval-60-remember-people/design.md
git commit -qm 'chore(EVAL-60): design the project'
git update-ref refs/remotes/origin/project/EVAL-60-remember-people HEAD
git switch -qc "feat/$ticket-$slug"
write_card 'greet welcomes a person back' <<'TEXT'
Type: Story

As a user, I get a warmer greeting when greet has met me before.

## Acceptance criteria

- C1 After `node src/cli.js Ada` has ended, a second `node src/cli.js Ada` prints `Welcome back, Ada!`.
- C2 The first `node src/cli.js Ada` still prints `Hello, Ada!`.

## Constraints

None.

## Out of scope

Forgetting a person.

## Comments

None.
TEXT
