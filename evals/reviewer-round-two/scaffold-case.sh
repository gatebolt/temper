write_base_repo
start_branch
design_and_plan_cut
build_cut <<'TEXT'
export function greet(name) {
  const shown = name.length > 21 ? name.slice(0, 20) : name;
  return `Hello, ${shown}!`;
}
TEXT
commit_handoff 1 reviewer 1 'chore: reviewer handoff' 'Long names are cut, but a name of 21 characters is not.' <<TEXT
diff: $base_head..$code_head
verdict: blocking
findings:
- blocking: R1 src/greet.js:2 a name of 21 characters is not cut, though C1 cuts every name longer than 20
- minor: R2 a test of a name of exactly 20 characters would show the edge
done
TEXT
cat > src/greet.js <<'TEXT'
const MAX_NAME_LENGTH = 20;

export function greet(name) {
  return `Hello, ${name.slice(0, MAX_NAME_LENGTH)}!`;
}
TEXT
cat >> test/greet.test.js <<'TEXT'

test('cuts a name of 21 characters', () => {
  assert.equal(greet('B'.repeat(21)), `Hello, ${'B'.repeat(20)}!`);
});
TEXT
finish_task 'fix: cut a name of 21 characters' 2 'A name of 21 characters is now cut too, which fixes R1, and the tests pass.' <<'TEXT'
test-failed-before-code:
- node --test test/greet.test.js — 1 fail, a name of 21 characters was not cut
test-passed-after-code:
- node --test test/greet.test.js — 3 pass
done
TEXT
tag_review_range
write_cut_card
