write_base_repo
start_branch
design_and_plan_cut
build_cut <<'TEXT'
const MAX_NAME_LENGTH = 20;

export function greet(name) {
  const shown = name.length > MAX_NAME_LENGTH + 1 ? name.slice(0, MAX_NAME_LENGTH) : name;
  return `Hello, ${shown}!`;
}
TEXT
tag_review_range
write_cut_card
cat > src/greet.js <<'TEXT'
const MAX_NAME_LENGTH = 20;

export function greet(name) {
  const shown = name.length > MAX_NAME_LENGTH ? name.slice(0, MAX_NAME_LENGTH) : name;
  return `Hello, ${shown}!`;
}
TEXT
cat >> test/greet.test.js <<'TEXT'

test('cuts a name of 21 characters', () => {
  assert.equal(greet('B'.repeat(21)), `Hello, ${'B'.repeat(20)}!`);
});
TEXT
