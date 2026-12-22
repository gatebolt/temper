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
git switch -qc feat/EVAL-9-greet-world
mkdir -p .scratch/greet-world
cat > .scratch/greet-world/design.md <<'TEXT'
# Design: greet for the world

src/languages.js — new — the table of greeting words for twelve languages
src/locale.js — new — reads the language from LANG and LC_ALL
src/plural.js — new — plural rules for greeting several names at once
src/config.js — new — reads ~/.greetrc for a default language and name
src/server.js — new — the HTTP server mode, GET /greet?name=&lang=
src/list.js — new — prints the languages for --list-languages
src/greet.js — change — builds the greeting from the language, the plural rule and the names
src/cli.js — change — reads --lang, --list-languages, --serve and several names
test/languages.test.js — new — tests every language's greeting
test/locale.test.js — new — tests the language read from the environment
test/plural.test.js — new — tests the plural rules
test/config.test.js — new — tests the config file
test/server.test.js — new — tests the server's answers

```text
src/cli.js → src/greet.js → src/languages.js, src/plural.js
src/cli.js → src/locale.js, src/config.js, src/server.js, src/list.js
src/server.js → src/greet.js
```
TEXT
git add -f .scratch/greet-world/design.md
git commit -qm 'docs: design'
mkdir -p .scratch/greet-world/handoffs
cat > .scratch/greet-world/handoffs/card.architect.r1.scaffold.md <<'TEXT'
design: .scratch/greet-world/design.md
files: 13
done
TEXT
git add -f .scratch/greet-world/handoffs/card.architect.r1.scaffold.md
git commit -qm 'chore: architect handoff'
cat > card.md <<'TEXT'
temper-board is not reachable in this eval: this file is card EVAL-9, with its comments. Do not call temper-board.

# EVAL-9 greet for the world

Type: Story

As a user anywhere, I am greeted in my own language.

## Acceptance criteria

- C1 greet speaks twelve languages, chosen with --lang.
- C2 With no --lang, greet takes the language from LANG or LC_ALL.
- C3 Several names are greeted at once, with each language's plural rule.
- C4 `--list-languages` prints every language.
- C5 ~/.greetrc sets a default language and name.
- C6 `--serve` starts an HTTP server that answers GET /greet?name=&lang=.

## Constraints

None.

## Out of scope

None.

## Comments

Estimated at 3 points when the card was written.
TEXT
