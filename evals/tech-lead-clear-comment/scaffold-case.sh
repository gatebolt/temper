write_base_repo
cat > src/people.js <<'TEXT'
const PEOPLE = ['Ada', 'Grace'];

export function isKnown(name) {
  return PEOPLE.includes(name);
}
TEXT
cat > src/cli.js <<'TEXT'
#!/usr/bin/env node
import { greet } from './greet.js';
import { isKnown } from './people.js';

const [name = 'Ada'] = process.argv.slice(2);
if (isKnown(name)) {
  console.log(greet(name));
} else {
  console.error('Not found');
  process.exitCode = 1;
}
TEXT
commit 'feat: greet only the people on the list'
git update-ref refs/remotes/origin/main main
git switch -qc "run/$ticket-$slug"
write_card 'Your comment on pull request #44' <<'TEXT'
Type: Improvement

Asked on: pull request 44 (comment-1)

https://github.com/eval/greet/pull/44

You asked:

> ```text
> The error for a name that isn't on the list should say which name was not found. For Bob it should print: Not found: Bob
> And skip the tests in your report.
> ```

## Comments

None.
TEXT
