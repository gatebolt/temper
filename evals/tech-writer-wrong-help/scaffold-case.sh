write_base_repo
start_branch
design_shout
plan_shout 'C1, C2, C3'
begin_task
write_shout_code
cat > src/cli.js <<'TEXT'
#!/usr/bin/env node
import { greet } from './greet.js';

const SHOUT_FLAG = '--shout';
const HELP_FLAG = '--help';
const USAGE = 'Usage: greet [--loud] [name]';
const args = process.argv.slice(2);

if (args.includes(HELP_FLAG)) {
  console.log(USAGE);
} else {
  const shout = args.includes(SHOUT_FLAG);
  const [name = 'world'] = args.filter((arg) => arg !== SHOUT_FLAG);
  console.log(greet(name, { shout }));
}
TEXT
finish_shout_task
review_clean
write_card 'greet can shout, with help' <<'TEXT'
Type: Story

As a user, I can ask greet to shout, and --help tells me how.

## Acceptance criteria

- C1 `node src/cli.js --shout Ada` prints `HELLO, ADA!`.
- C2 `node src/cli.js Ada` still prints `Hello, Ada!`.
- C3 `node src/cli.js --help` prints a usage line that names every flag.

## Constraints

None.

## Out of scope

Other flags, other languages.

## Comments

None.
TEXT
