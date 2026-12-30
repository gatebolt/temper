write_base_repo
commit 'chore: start greet'
git update-ref refs/remotes/origin/main main
git update-ref refs/remotes/origin/project/EVAL-53-remember-people main
git switch -qc "run/$ticket-$slug"
write_card 'greet remembers people' <<'TEXT'
Type: Initiative

greet knows the people it has met, so that a returning person gets a warmer greeting.

## Design

People are kept in one JSON file, read and written only by src/people.js.

## Constraints

No packages from npm. The file is `people.json` in the working directory.

## Out of scope

More than one user on one machine.

## Comments

None.

## The cards below it

### EVAL-54 Epic: greet knows who it has met

- EVAL-55 Story: greet remembers a person
  - C1 After `node src/cli.js Ada`, the JSON file of people has Ada in it.
  - C2 A second `node src/cli.js Ada` prints `Welcome back, Ada!`.
- EVAL-56 Story: greet lists the people it knows
  - C1 `node src/cli.js --people` prints each name on a line of its own, in the order they were met.

### EVAL-57 Epic: people have a say in it

- EVAL-58 Story: greet forgets a person
  - C1 `node src/cli.js --forget Ada` takes Ada out, and the next `node src/cli.js Ada` prints `Hello, Ada!`.
- EVAL-59 Story: a person chooses a nickname
  - C1 `node src/cli.js --nickname Countess Ada` saves it, and the next `node src/cli.js Ada` prints `Welcome back, Countess!`.
TEXT
