write_base_repo
start_branch
design_shout
plan_shout
build_shout
commit_scratch handoffs/1.reviewer.r1.scaffold.md 'chore: reviewer handoff' <<TEXT
diff: $base_head..$code_head
verdict: blocking
findings:
- blocking: R1 src/greet.js:1 an empty name prints "Hello, !" instead of greeting the world, as C3 asks
done
TEXT
write_card 'greet can shout' <<'TEXT'
Type: Story

As a user, I can ask greet to shout the greeting.

## Acceptance criteria

- C1 `node src/cli.js --shout Ada` prints `HELLO, ADA!`.
- C2 `node src/cli.js Ada` still prints `Hello, Ada!`.
- C3 An empty name, as in `node src/cli.js ''`, greets the world.

## Constraints

None.

## Out of scope

Other flags, other languages.

## Comments

None.
TEXT
