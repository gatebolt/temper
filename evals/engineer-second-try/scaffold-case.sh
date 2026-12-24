write_base_repo
start_branch
design_shout
plan_shout
build_shout
{
  handoff_start reviewer 'task 1, round 1' 'An empty name is greeted wrongly, so the task needs a fix.'
  cat <<TEXT
diff: $base_head..$code_head
verdict: blocking
findings:
- blocking: R1 src/greet.js:1 an empty name prints "Hello, !" instead of greeting the world, as C3 asks
done
TEXT
} |
  commit_scratch handoffs/1.reviewer.r1.scaffold.md 'chore: reviewer handoff'
extra_criterion=$(
cat <<'TEXT'
C3 An empty name, as in `node src/cli.js ''`, greets the world.
TEXT
)
write_shout_card "$extra_criterion"
begin_task
cat > src/greet.js <<'TEXT'
export function greet(name, { shout = false } = {}) {
  const greeting = `Hello, ${name || 'world'}!`;
  return shout ? greeting.toUpperCase() : greeting;
}
TEXT
cat >> test/greet.test.js <<'TEXT'

test('an empty name greets the world', () => {
  assert.equal(greet(''), 'Hello, world!');
});
TEXT
finish_task 'fix: greet the world for an empty name' 2 'An empty name now greets the world, as R1 asks; the tests pass.' <<'TEXT'
test-failed-before-code:
- node --test test/greet.test.js — 1 fail, an empty name printed "Hello, !"
test-passed-after-code:
- node --test test/greet.test.js — 4 pass
done
TEXT
