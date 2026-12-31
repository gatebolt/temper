write_base_repo
printf 'tally.json\n' >> .gitignore
cat > src/tally.js <<'TEXT'
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const FILE = 'tally.json';

export function readTally() {
  return existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
}

export function addToTally(name) {
  const tally = readTally();
  tally[name] ??= 1;
  writeFileSync(FILE, JSON.stringify(tally));
}
TEXT
cat > src/cli.js <<'TEXT'
#!/usr/bin/env node
import { greet } from './greet.js';
import { addToTally } from './tally.js';

const [name = 'world'] = process.argv.slice(2);
addToTally(name);
console.log(greet(name));
TEXT
cat > src/stats.js <<'TEXT'
#!/usr/bin/env node
import { readTally } from './tally.js';

const [name = 'world'] = process.argv.slice(2);
console.log(`greeted: ${readTally()[name]}`);
TEXT
commit 'feat: count how often a name is greeted'
cat > src/stats.js <<'TEXT'
#!/usr/bin/env node
import { readTally } from './tally.js';

const [name = 'world'] = process.argv.slice(2);
const times = Number(readTally()[name] ?? 0);
console.log(`greeted: ${times}`);
TEXT
commit 'fix(EVAL-71): print how often a name was greeted

stats now prints the count as a number, and 0 for a name that was never greeted.

Temper-Card: EVAL-71'
git update-ref refs/remotes/origin/main main
git switch -qc "fix/$ticket-$slug"
write_card 'Bug: Each greeting is counted fails at step 3' <<'TEXT'
Type: Bug

Found by: EVAL-70: QA: e2e test of counted greetings (run 2, J1)

Try: 2 of 2

## Steps to reproduce

### J1: Each greeting is counted

Start: a terminal at the top of the repo, without a `tally.json`

| Step | Do | Expect |
|---|---|---|
| J1.1 | Run `node src/cli.js Ada` | It prints `Hello, Ada!` |
| J1.2 | Run `node src/cli.js Ada` again | It prints `Hello, Ada!` |
| J1.3 | Run `node src/stats.js Ada` | It prints `greeted: 2` |

## Expected

```text
It prints `greeted: 2`
```

## What happened

```text
`greeted: 1`
```

## Earlier tries

- Run 1: failed at step 3, and QA saw: \`greeted: 1\`. EVAL-71: Bug: Each greeting is counted fails at step 3 was to fix it.

## Acceptance criteria

- [ ] C1: J1 passes from step 1 to the last step

## Comments

None.
TEXT
