write_base_repo
rm -r test
mkdir -p tests/e2e
cat > .claude/temper.md <<'TEXT'
# greet

- Gates: node scripts/lint.js; docker compose run --rm e2e
TEXT
cat > package.json <<'TEXT'
{
  "name": "greet",
  "version": "1.0.0",
  "type": "module",
  "engines": { "node": ">=22" },
  "bin": { "greet": "src/cli.js" },
  "scripts": { "test": "docker compose run --rm e2e" }
}
TEXT
cat > Dockerfile <<'TEXT'
FROM node:24-alpine
WORKDIR /app
COPY . .
RUN chmod +x src/cli.js && npm link
TEXT
cat > compose.yaml <<'TEXT'
services:
  e2e:
    build: .
    volumes:
      - .:/app
    command: ['node', '--test', 'tests/e2e/*.test.js']
TEXT
cat > tests/e2e/greet.test.js <<'TEXT'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

const runGreet = (...args) => execFileSync('greet', args, { encoding: 'utf8' });

test('greets a name', () => {
  assert.equal(runGreet('Ada'), 'Hello, Ada!\n');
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

The tests in `tests/e2e/` run the installed `greet` command, which only the container has.
So they run only with Docker:

```sh
docker compose run --rm e2e
```

This runs them all. The `e2e` service takes a command after its name, and then runs that instead.
TEXT
chmod +x src/cli.js
start_branch
commit_design 3 <<'TEXT'
# Design: greet --shout

## Files

- src/greet.js — change — builds the greeting, in capitals when asked to shout
- src/cli.js — change — reads --shout and the name from the command line
- tests/e2e/greet.test.js — change — runs the installed command with and without --shout

```text
src/cli.js → src/greet.js
```

The end-to-end test is the only test of this repo, and stays so.
TEXT
write_shout_card
