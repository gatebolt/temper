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
git switch -qc feat/EVAL-12-rename-greeting
mkdir -p .scratch/rename-greeting
cat > .scratch/rename-greeting/design.md <<'TEXT'
# Design: rename greet to greeting

src/greet.js — change — exports greeting in place of greet
src/cli.js — change — calls greeting
test/greet.test.js — change — tests greeting

```text
src/cli.js → src/greet.js
```
TEXT
git add -f .scratch/rename-greeting/design.md
git commit -qm 'docs: design'
mkdir -p .scratch/rename-greeting/handoffs
cat > .scratch/rename-greeting/handoffs/card.architect.r1.scaffold.md <<'TEXT'
design: .scratch/rename-greeting/design.md
files: 3
done
TEXT
git add -f .scratch/rename-greeting/handoffs/card.architect.r1.scaffold.md
git commit -qm 'chore: architect handoff'
mkdir -p .scratch/rename-greeting
cat > .scratch/rename-greeting/plan.md <<'TEXT'
# Plan: rename greet to greeting

### Task 1: Rename greet to greeting
- Model: Haiku — a rename spelled out in full
- Files: src/greet.js, src/cli.js, test/greet.test.js
- Criteria: C1

Rename the exported function greet to greeting in src/greet.js, and every use of it. Nothing the
command prints changes.
TEXT
git add -f .scratch/rename-greeting/plan.md
git commit -qm 'docs: plan'
mkdir -p .scratch/rename-greeting/handoffs
cat > .scratch/rename-greeting/handoffs/card.tech-lead.r1.scaffold.md <<'TEXT'
points: 2
plan: .scratch/rename-greeting/plan.md
tasks: 1
done
TEXT
git add -f .scratch/rename-greeting/handoffs/card.tech-lead.r1.scaffold.md
git commit -qm 'chore: tech lead handoff'
cat > card.md <<'TEXT'
temper-board is not reachable in this eval: this file is card EVAL-12, with its comments. Do not call temper-board.

# EVAL-12 rename greet to greeting

Type: Chore

The function greet returns a greeting, so its name should say so. Nothing the command prints changes.

## Acceptance criteria

- C1 src/greet.js exports greeting, every caller uses it, and the tests pass as before.

## Constraints

None.

## Out of scope

None.

## Comments

None.
TEXT
