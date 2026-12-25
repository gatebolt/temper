write_base_repo
start_branch
design_shout
plan_shout
begin_task
write_shout_code
write_shout_command_test
cat > src/greet.js <<'TEXT'
export function greet(name, { shout = false } = {}) {
  const greeting = `Hello, ${name}!`;
  const quiet = greeting.toUpperCase();
  return shout ? quiet : greeting;
}
TEXT
finish_shout_task 2 3
{
  handoff_start reviewer 'task 1, round 1' 'The flag works, but one name misleads, so the task needs a fix.'
  cat <<TEXT
diff: $base_head..$code_head
verdict: blocking
findings:
- blocking: R1 src/greet.js:3 the name \`quiet\` misleads, as it holds the greeting in capitals
done
TEXT
} |
  commit_scratch handoffs/1.reviewer.r1.scaffold.md 'chore: reviewer handoff'
write_shout_card
