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
(
  cd "$role_worktree"
  write_shout_code
)
cat > "$role_worktree/test/all-names.test.js" <<'TEXT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { greet } from '../src/greet.js';

const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const LONGEST = 7;

function shoutEveryNameFrom(start) {
  if (start.length === LONGEST) return;
  for (const letter of LETTERS) {
    const name = start + letter;
    assert.equal(greet(name, { shout: true }), `HELLO, ${name}!`);
    shoutEveryNameFrom(name);
  }
}

test('shouts every name of up to seven letters', () => shoutEveryNameFrom(''));
TEXT
node - > .scratch/quiet/engineer.jsonl <<'TEXT'
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const lines = [
  {
    type: 'user',
    timestamp: minutesAgo(32),
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'The file was written.' }] },
  },
  {
    type: 'assistant',
    timestamp: minutesAgo(30),
    message: {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'toolu_2', name: 'Bash', input: { command: 'node --test test/all-names.test.js' } }],
    },
  },
];
for (const line of lines) console.log(JSON.stringify(line));
TEXT
