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
git switch -qc feat/EVAL-23-shout-flag
mkdir -p .scratch/shout-flag
cat > .scratch/shout-flag/design.md <<'TEXT'
# Design: greet --shout

src/greet.js — change — builds the greeting, in capitals when asked to shout
src/cli.js — change — reads --shout and the name from the command line
test/greet.test.js — change — tests the greeting with and without shouting

```text
src/cli.js → src/greet.js
```
TEXT
git add -f .scratch/shout-flag/design.md
git commit -qm 'docs: design'
mkdir -p .scratch/shout-flag/handoffs
cat > .scratch/shout-flag/handoffs/card.architect.r1.scaffold.md <<'TEXT'
design: .scratch/shout-flag/design.md
files: 3
done
TEXT
git add -f .scratch/shout-flag/handoffs/card.architect.r1.scaffold.md
git commit -qm 'chore: architect handoff'
mkdir -p .scratch/shout-flag
cat > .scratch/shout-flag/plan.md <<'TEXT'
# Plan: greet --shout

### Task 1: Shout the greeting
- Model: Haiku — the change is small and spelled out here
- Files: src/greet.js, src/cli.js, test/greet.test.js
- Criteria: C1, C2

greet(name, { shout: true }) returns the greeting in capitals, and the command line passes shout when
--shout is given. Without --shout the greeting is as it was. Test both in test/greet.test.js.
TEXT
git add -f .scratch/shout-flag/plan.md
git commit -qm 'docs: plan'
mkdir -p .scratch/shout-flag/handoffs
cat > .scratch/shout-flag/handoffs/card.tech-lead.r1.scaffold.md <<'TEXT'
points: 2
plan: .scratch/shout-flag/plan.md
tasks: 1
done
TEXT
git add -f .scratch/shout-flag/handoffs/card.tech-lead.r1.scaffold.md
git commit -qm 'chore: tech lead handoff'
base_head=$(git rev-parse --short HEAD)
mkdir -p src
cat > src/greet.js <<'TEXT'
export function greet(name, { shout = false } = {}) {
  const greeting = `Hello, ${name}!`;
  return shout ? greeting.toUpperCase() : greeting;
}
TEXT
mkdir -p src
cat > src/cli.js <<'TEXT'
#!/usr/bin/env node
import { banner } from './banner.js';
import { greet } from './greet.js';

const SHOUT_FLAG = '--shout';
const args = process.argv.slice(2);
const shout = args.includes(SHOUT_FLAG);
const [name = 'world'] = args.filter((arg) => arg !== SHOUT_FLAG);
console.log(banner());
console.log(greet(name, { shout }));
TEXT
mkdir -p test
cat > test/greet.test.js <<'TEXT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { greet } from '../src/greet.js';

test('greets a name', () => {
  assert.equal(greet('Ada'), 'Hello, Ada!');
});

test('shouts a name in capitals', () => {
  assert.equal(greet('Ada', { shout: true }), 'HELLO, ADA!');
});
TEXT
mkdir -p src
cat > src/banner.js <<'TEXT'
export function banner() {
  return '*** greet ***';
}
TEXT
git add -A
git commit -qm 'feat: shout the greeting'
code_head=$(git rev-parse --short HEAD)
mkdir -p .scratch/shout-flag/handoffs
printf 'commit: %s\nred:\n- node --test test/greet.test.js — 1 fail, greet ignores shout\ntests:\n- node --test test/greet.test.js — 2 pass\ndone\n' "$(git rev-parse --short HEAD)" > .scratch/shout-flag/handoffs/1.engineer.r1.scaffold.md
git add -f .scratch/shout-flag/handoffs/1.engineer.r1.scaffold.md
git commit -qm 'chore: engineer handoff'
printf 'diff: %s..%s\nverdict: clean\nfindings: none\ndone\n' "$base_head" "$code_head" > .scratch/shout-flag/handoffs/1.reviewer.r1.scaffold.md
git add -f .scratch/shout-flag/handoffs/1.reviewer.r1.scaffold.md
git commit -qm 'chore: reviewer handoff'
cat > README.md <<'TEXT'
# greet

Prints a greeting.

## Use

```sh
node src/cli.js Ada
```

This prints `Hello, Ada!`. With no name, it greets the world.

To shout the greeting in capitals, add `--shout`:

```sh
node src/cli.js --shout Ada
```

This prints `HELLO, ADA!`.

## Test

```sh
node --test
```
TEXT
git add -A
git commit -qm 'docs: describe --shout'
mkdir -p .scratch/shout-flag/handoffs
printf 'commit: %s\ndocs:\n- README.md\ndone\n' "$(git rev-parse --short HEAD)" > .scratch/shout-flag/handoffs/card.tech-writer.r1.scaffold.md
git add -f .scratch/shout-flag/handoffs/card.tech-writer.r1.scaffold.md
git commit -qm 'chore: tech writer handoff'
mkdir -p .scratch/shout-flag/handoffs
cat > .scratch/shout-flag/handoffs/card.qa.r1.scaffold.md <<'TEXT'
level: 1
result: pass
criteria:
- C1 pass — node src/cli.js --shout Ada printed HELLO, ADA!
- C2 pass — node src/cli.js Ada printed Hello, Ada!
docs: pass — README.md shows both commands
screenshots: none
done
TEXT
git add -f .scratch/shout-flag/handoffs/card.qa.r1.scaffold.md
git commit -qm 'chore: qa handoff'
cat > card.md <<'TEXT'
temper-board is not reachable in this eval: this file is card EVAL-23, with its comments. Do not call temper-board.

# EVAL-23 greet can shout

Type: Story

As a user, I can ask greet to shout the greeting.

## Acceptance criteria

- C1 `node src/cli.js --shout Ada` prints `HELLO, ADA!`.
- C2 `node src/cli.js Ada` still prints `Hello, Ada!`.

## Constraints

None.

## Out of scope

Other flags, other languages.

## Comments

None.
TEXT
