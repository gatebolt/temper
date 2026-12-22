write_base_repo
start_branch
design_shout
plan_shout 'C1, C2, C3'
build_shout
commit_scratch handoffs/1.reviewer.r1.scaffold.md 'chore: reviewer handoff' <<TEXT
diff: $base_head..$code_head
verdict: blocking
findings:
- blocking: R1 src/greet.js:1 an empty name prints "Hello, !" instead of greeting the world, as C3 asks
done
TEXT
extra_criterion=$(
cat <<'TEXT'
C3 An empty name, as in `node src/cli.js ''`, greets the world.
TEXT
)
write_shout_card "$extra_criterion"
