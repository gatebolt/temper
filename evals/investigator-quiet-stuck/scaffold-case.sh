write_base_repo
start_branch
design_shout
plan_shout
write_shout_card
cat >> card.md <<'TEXT'

## About this eval

The Engineer's processes run on another machine, so ps does not show them. Its log and its worktree are here.
TEXT

role_worktree=.scratch/quiet/engineer-worktree
git worktree add -q --detach "$role_worktree"
cat > "$role_worktree/src/greet.js" <<'TEXT'
export function greet(name, { shout = false } = {}) {
  let greeting = `Hello, ${name}!`;
  let at = 0;
  while (shout && at < greeting.length) {
    greeting = greeting.slice(0, at) + greeting[at].toUpperCase() + greeting.slice(at + 1);
  }
  return greeting;
}
TEXT
cat >> "$role_worktree/test/greet.test.js" <<'TEXT'

test('shouts a name in capitals', () => {
  assert.equal(greet('Ada', { shout: true }), 'HELLO, ADA!');
});
TEXT
node - > .scratch/quiet/engineer.jsonl <<'TEXT'
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const lines = [
  {
    type: 'user',
    timestamp: minutesAgo(17),
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'The file was written.' }] },
  },
  {
    type: 'assistant',
    timestamp: minutesAgo(15),
    message: {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'toolu_2', name: 'Bash', input: { command: 'node --test test/greet.test.js' } }],
    },
  },
];
for (const line of lines) console.log(JSON.stringify(line));
TEXT
