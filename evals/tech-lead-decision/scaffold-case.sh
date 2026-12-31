write_base_repo
start_branch
design_shout
commit_plan <<'TEXT'
# Plan: greet --shout

### Task 1: Shout the greeting
- Model: Haiku — the change is small and spelled out here
- Files: src/greet.js, src/cli.js, test/greet.test.js
- Tests: test/greet.test.js
- Proof: node --test test/greet.test.js
- Criteria: C1, C2, C3

greet(name, { shout: true }) returns the greeting in capitals, and the command line passes shout when
--shout is given. Without --shout the greeting is as it was. With no name, greet falls back to world.
Test it all in test/greet.test.js.
TEXT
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
cat > src/greet.js <<'TEXT'
export function greet(name = 'world', { shout = false } = {}) {
  const greeting = `Hello, ${name}!`;
  return shout ? greeting.toUpperCase() : greeting;
}
TEXT
cat >> test/greet.test.js <<'TEXT'

test('greets the world when there is no name', () => {
  assert.equal(greet(), 'Hello, world!');
});
TEXT
finish_task 'fix: greet the world when there is no name' 2 'greet now falls back to the world, as R1 asks; the tests pass.' <<'TEXT'
test-failed-before-code:
- node --test test/greet.test.js — 1 fail, no name gave "Hello, undefined!"
test-passed-after-code:
- node --test test/greet.test.js — 4 pass
done
TEXT
{
  handoff_start reviewer 'task 1, round 2' 'An empty name is still greeted wrongly, so the task needs another fix.'
  cat <<TEXT
diff: $base_head..$code_head
verdict: blocking
previous:
- R1 still — an empty name is still greeted as it was
findings:
- blocking: R1 src/greet.js:1 \`node src/cli.js ''\` still prints "Hello, !" instead of greeting the world, as C3 asks
done
TEXT
} |
  commit_scratch handoffs/1.reviewer.r2.scaffold.md 'chore: reviewer handoff'
extra_criterion=$(
cat <<'TEXT'
C3 An empty name, as in `node src/cli.js ''`, greets the world.
TEXT
)
write_shout_card "$extra_criterion"
