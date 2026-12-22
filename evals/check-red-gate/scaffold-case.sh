write_base_repo
start_branch
design_shout
plan_shout
begin_task
write_shout_code
cat > src/greet.js <<'TEXT'
// TODO: greet in more languages
export function greet(name, { shout = false } = {}) {
  const greeting = `Hello, ${name}!`;
  return shout ? greeting.toUpperCase() : greeting;
}
TEXT
finish_shout_task
review_clean
write_shout_readme
document
pass_qa
write_shout_card
