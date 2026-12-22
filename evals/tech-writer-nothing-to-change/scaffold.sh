set -e
export GIT_AUTHOR_NAME=eval GIT_AUTHOR_EMAIL=eval@example.com
export GIT_COMMITTER_NAME=eval GIT_COMMITTER_EMAIL=eval@example.com
export GIT_AUTHOR_DATE=2026-01-01T00:00:00Z GIT_COMMITTER_DATE=2026-01-01T00:00:00Z
git init -q -b main
git config user.name eval
git config user.email eval@example.com
mkdir -p .claude
cat > .claude/temper.md <<'TEXT'
# greet

- Gates: node --test; node scripts/lint.js
TEXT
cat > .gitignore <<'TEXT'
.scratch/
card.md
shots/
TEXT
cat > package.json <<'TEXT'
{
  "name": "greet",
  "version": "1.0.0",
  "type": "module",
  "engines": { "node": ">=20" },
  "bin": { "greet": "src/cli.js" },
  "scripts": { "test": "node --test" }
}
TEXT
mkdir -p scripts
cat > scripts/lint.js <<'TEXT'
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const LEFT_OVER = /\bTODO\b/;
const flagged = readdirSync('src')
  .map((file) => join('src', file))
  .filter((path) => LEFT_OVER.test(readFileSync(path, 'utf8')));
for (const path of flagged) console.error(`${path}: a TODO is left in`);
process.exitCode = flagged.length > 0 ? 1 : 0;
TEXT
mkdir -p src
cat > src/greet.js <<'TEXT'
export function greet(name) {
  return `Hello, ${name}!`;
}
TEXT
mkdir -p src
cat > src/cli.js <<'TEXT'
#!/usr/bin/env node
import { greet } from './greet.js';

const [name = 'world'] = process.argv.slice(2);
console.log(greet(name));
TEXT
mkdir -p test
cat > test/greet.test.js <<'TEXT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { greet } from '../src/greet.js';

test('greets a name', () => {
  assert.equal(greet('Ada'), 'Hello, Ada!');
});
TEXT
cat > README.md <<'TEXT'
# greet

Prints a greeting.

## Use

```sh
node src/cli.js Ada
```

This prints `Hello, Ada!`. With no name, it greets the world.

## Test

```sh
node --test
```
TEXT
git add -A
git commit -qm 'chore: start greet'
git update-ref refs/remotes/origin/main main
git switch -qc feat/EVAL-17-tidy-greet
mkdir -p .scratch/tidy-greet
cat > .scratch/tidy-greet/design.md <<'TEXT'
# Design: name the greeting word

src/greet.js — change — keeps the greeting word in a constant
TEXT
git add -f .scratch/tidy-greet/design.md
git commit -qm 'docs: design'
mkdir -p .scratch/tidy-greet/handoffs
cat > .scratch/tidy-greet/handoffs/card.architect.r1.scaffold.md <<'TEXT'
design: .scratch/tidy-greet/design.md
files: 1
done
TEXT
git add -f .scratch/tidy-greet/handoffs/card.architect.r1.scaffold.md
git commit -qm 'chore: architect handoff'
base_head=$(git rev-parse --short HEAD)
mkdir -p src
cat > src/greet.js <<'TEXT'
const GREETING_WORD = 'Hello';

export function greet(name) {
  return `${GREETING_WORD}, ${name}!`;
}
TEXT
git add -A
git commit -qm 'refactor: name the greeting word'
code_head=$(git rev-parse --short HEAD)
mkdir -p .scratch/tidy-greet/handoffs
printf 'commit: %s\ntests:\n- node --test test/greet.test.js — 1 pass\ndone\n' "$(git rev-parse --short HEAD)" > .scratch/tidy-greet/handoffs/1.engineer.r1.scaffold.md
git add -f .scratch/tidy-greet/handoffs/1.engineer.r1.scaffold.md
git commit -qm 'chore: engineer handoff'
printf 'diff: %s..%s\nverdict: clean\nfindings: none\ndone\n' "$base_head" "$code_head" > .scratch/tidy-greet/handoffs/1.reviewer.r1.scaffold.md
git add -f .scratch/tidy-greet/handoffs/1.reviewer.r1.scaffold.md
git commit -qm 'chore: reviewer handoff'
cat > card.md <<'TEXT'
temper-board is not reachable in this eval: this file is card EVAL-17, with its comments. Do not call temper-board.

# EVAL-17 name the greeting word

Type: Chore

src/greet.js writes the word Hello inside the template. Keep it in a named constant instead.

## Acceptance criteria

- C1 The greeting word lives in one named constant, and greet prints exactly what it printed before.

## Constraints

None.

## Out of scope

None.

## Comments

None.
TEXT
