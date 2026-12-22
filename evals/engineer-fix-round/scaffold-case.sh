write_base_repo
start_branch
design_shout
plan_shout
build_shout
commit_handoff 1 reviewer 1 'chore: reviewer handoff' 'The shout works, but an empty name is not greeted as the card asks.' <<TEXT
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
