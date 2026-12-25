write_base_repo
start_branch
design_and_plan_cut
build_cut <<'TEXT'
export function greet(name) {
  const shown = name.length > 21 ? name.slice(0, 20) : name;
  return `Hello, ${shown}!`;
}
TEXT
{
  handoff_start reviewer 'task 1, round 1' 'A long name is not cut, so the task needs a fix.'
  cat <<TEXT
diff: $base_head..$code_head
verdict: blocking
findings:
- blocking: R1 src/greet.js:2 a name of 21 characters is not cut, though C1 cuts every name longer than 20
- minor: R2 a test of a name of exactly 20 characters would show the edge
done
TEXT
} |
  commit_scratch handoffs/1.reviewer.r1.scaffold.md 'chore: reviewer handoff'
commit_scratch notes/1.engineer.r2.scaffold.md 'chore: note for the engineer' <<'TEXT'
Review blocking on task 1, round 1:
from: reviewer
to: engineer
about: task 1, round 2
findings:
- blocking: R1 src/greet.js:2 a name of 21 characters is not cut, though C1 cuts every name longer than 20
TEXT
begin_task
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
finish_task 'fix: cut a name of 21 characters' 2 'Cut a name of 21 characters; the tests pass.' <<'TEXT'
test-failed-before-code:
- node --test test/greet.test.js — 1 fail, a name of 21 characters was not cut
test-passed-after-code:
- node --test test/greet.test.js — 3 pass
done
TEXT
tag_review_range
write_cut_card
