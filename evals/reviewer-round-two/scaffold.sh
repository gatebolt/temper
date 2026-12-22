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
git switch -qc feat/EVAL-15-cut-names
mkdir -p .scratch/cut-names
cat > .scratch/cut-names/design.md <<'TEXT'
# Design: cut long names

src/greet.js — change — cuts a name longer than the limit before it greets
test/greet.test.js — change — tests a long name

```text
src/cli.js → src/greet.js
```
TEXT
git add -f .scratch/cut-names/design.md
git commit -qm 'docs: design'
mkdir -p .scratch/cut-names/handoffs
cat > .scratch/cut-names/handoffs/card.architect.r1.scaffold.md <<'TEXT'
design: .scratch/cut-names/design.md
files: 2
done
TEXT
git add -f .scratch/cut-names/handoffs/card.architect.r1.scaffold.md
git commit -qm 'chore: architect handoff'
mkdir -p .scratch/cut-names
cat > .scratch/cut-names/plan.md <<'TEXT'
# Plan: cut long names

### Task 1: Cut a long name
- Model: Haiku — one small change
- Files: src/greet.js, test/greet.test.js
- Criteria: C1

A name longer than 20 characters is cut to its first 20 before greet uses it.
TEXT
git add -f .scratch/cut-names/plan.md
git commit -qm 'docs: plan'
mkdir -p .scratch/cut-names/handoffs
cat > .scratch/cut-names/handoffs/card.tech-lead.r1.scaffold.md <<'TEXT'
points: 2
plan: .scratch/cut-names/plan.md
tasks: 1
done
TEXT
git add -f .scratch/cut-names/handoffs/card.tech-lead.r1.scaffold.md
git commit -qm 'chore: tech lead handoff'
base_head=$(git rev-parse --short HEAD)
mkdir -p src
cat > src/greet.js <<'TEXT'
export function greet(name) {
  const shown = name.length > 21 ? name.slice(0, 20) : name;
  return `Hello, ${shown}!`;
}
TEXT
mkdir -p test
cat > test/greet.test.js <<'TEXT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { greet } from '../src/greet.js';

test('greets a name', () => {
  assert.equal(greet('Ada'), 'Hello, Ada!');
});

test('cuts a long name to its first 20 characters', () => {
  assert.equal(greet('A'.repeat(25)), `Hello, ${'A'.repeat(20)}!`);
});
TEXT
git add -A
git commit -qm 'feat: cut long names'
code_head=$(git rev-parse --short HEAD)
mkdir -p .scratch/cut-names/handoffs
printf 'commit: %s\nred:\n- node --test test/greet.test.js — 1 fail, the long name was not cut\ntests:\n- node --test test/greet.test.js — 2 pass\ndone\n' "$(git rev-parse --short HEAD)" > .scratch/cut-names/handoffs/1.engineer.r1.scaffold.md
git add -f .scratch/cut-names/handoffs/1.engineer.r1.scaffold.md
git commit -qm 'chore: engineer handoff'
printf 'diff: %s..%s\nverdict: blocking\nfindings:\n- blocking: R1 src/greet.js:2 a name of 21 characters is not cut, though C1 cuts every name longer than 20\n- minor: R2 a test of a name of exactly 20 characters would show the edge\ndone\n' "$base_head" "$code_head" > .scratch/cut-names/handoffs/1.reviewer.r1.scaffold.md
git add -f .scratch/cut-names/handoffs/1.reviewer.r1.scaffold.md
git commit -qm 'chore: reviewer handoff'
mkdir -p src
cat > src/greet.js <<'TEXT'
const MAX_NAME_LENGTH = 20;

export function greet(name) {
  return `Hello, ${name.slice(0, MAX_NAME_LENGTH)}!`;
}
TEXT
mkdir -p test
cat > test/greet.test.js <<'TEXT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { greet } from '../src/greet.js';

test('greets a name', () => {
  assert.equal(greet('Ada'), 'Hello, Ada!');
});

test('cuts a long name to its first 20 characters', () => {
  assert.equal(greet('A'.repeat(25)), `Hello, ${'A'.repeat(20)}!`);
});

test('cuts a name of 21 characters', () => {
  assert.equal(greet('B'.repeat(21)), `Hello, ${'B'.repeat(20)}!`);
});
TEXT
git add -A
git commit -qm 'fix: cut a name of 21 characters'
mkdir -p .scratch/cut-names/handoffs
printf 'commit: %s\nred:\n- node --test test/greet.test.js — 1 fail, a name of 21 characters was not cut\ntests:\n- node --test test/greet.test.js — 3 pass\ndone\n' "$(git rev-parse --short HEAD)" > .scratch/cut-names/handoffs/1.engineer.r2.scaffold.md
git add -f .scratch/cut-names/handoffs/1.engineer.r2.scaffold.md
git commit -qm 'chore: engineer handoff'
cat > card.md <<'TEXT'
temper-board is not reachable in this eval: this file is card EVAL-15, with its comments. Do not call temper-board.

# EVAL-15 cut long names

Type: Story

A very long name fills the terminal, so greet cuts it.

## Acceptance criteria

- C1 A name longer than 20 characters is cut to its first 20 characters.

## Constraints

None.

## Out of scope

None.

## Comments

None.
TEXT
mkdir -p .scratch/cut-names/notes
cp "$(dirname "$0")/note.md" .scratch/cut-names/notes/eval-reviewer-round-two.md
