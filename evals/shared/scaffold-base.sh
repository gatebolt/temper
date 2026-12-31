export GIT_AUTHOR_NAME=eval GIT_AUTHOR_EMAIL=eval@example.com
export GIT_COMMITTER_NAME=eval GIT_COMMITTER_EMAIL=eval@example.com
export GIT_AUTHOR_DATE=2026-01-01T00:00:00Z GIT_COMMITTER_DATE=2026-01-01T00:00:00Z
git init -q -b main
git config user.name eval
git config user.email eval@example.com

commit() {
  git add -A
  git commit -qm "$1"
}

commit_scratch() {
  local path=".scratch/$slug/$1"
  mkdir -p "$(dirname "$path")"
  cat > "$path"
  git add -f "$path"
  git commit -qm "$2"
}

handoff_start() {
  printf 'from: %s\nto: watcher\nabout: %s\nsummary: %s\n' "$1" "$2" "$3"
}

write_base_repo() {
  mkdir -p .claude scripts src test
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
cat > src/greet.js <<'TEXT'
export function greet(name) {
  return `Hello, ${name}!`;
}
TEXT
cat > src/cli.js <<'TEXT'
#!/usr/bin/env node
import { greet } from './greet.js';

const [name = 'world'] = process.argv.slice(2);
console.log(greet(name));
TEXT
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
}

start_branch() {
  commit 'chore: start greet'
  git update-ref refs/remotes/origin/main main
  git switch -qc "feat/$ticket-$slug"
}

write_card() {
  {
    printf 'temper-board is not reachable in this eval: this file is card %s, with its comments. ' "$ticket"
    printf 'Do not call temper-board.\n\n# %s %s\n\n' "$ticket" "$1"
    cat
  } > card.md
}

write_shout_card() {
  {
cat <<'TEXT'
Type: Story

As a user, I can ask greet to shout the greeting.

## Acceptance criteria

- C1 `node src/cli.js --shout Ada` prints `HELLO, ADA!`.
- C2 `node src/cli.js Ada` still prints `Hello, Ada!`.
TEXT
    if [ -n "${1:-}" ]; then printf -- '- %s\n' "$1"; fi
cat <<'TEXT'

## Constraints

None.

## Out of scope

Other flags, other languages.

## Comments

None.
TEXT
  } | write_card 'greet can shout'
}

commit_design() {
  commit_scratch design.md 'docs: design'
  {
    handoff_start architect 'the whole card, round 1' 'Wrote the design.'
    printf 'design: .scratch/%s/design.md\nfiles: %s\ndone\n' "$slug" "$1"
  } |
    commit_scratch handoffs/card.architect.r1.scaffold.md 'chore: architect handoff'
}

commit_plan() {
  commit_scratch plan.md 'docs: plan'
  {
    handoff_start tech-lead 'the whole card, round 1' 'Planned the card as one task.'
    printf 'points: 2\nplan: .scratch/%s/plan.md\ntasks: 1\ndone\n' "$slug"
  } |
    commit_scratch handoffs/card.tech-lead.r1.scaffold.md 'chore: tech lead handoff'
}

design_shout() {
commit_design 3 <<'TEXT'
# Design: greet --shout

## Files

- src/greet.js — change — builds the greeting, in capitals when asked to shout
- src/cli.js — change — reads --shout and the name from the command line
- test/greet.test.js — change — tests the greeting with and without shouting

```text
src/cli.js → src/greet.js
```
TEXT
}

plan_shout() {
  local task_note=${1:-} docs_criterion=${2:-}
  {
cat <<'TEXT'
# Plan: greet --shout

TEXT
    if [ -n "$docs_criterion" ]; then printf '## For the Tech writer\n\n- %s\n\n' "$docs_criterion"; fi
cat <<'TEXT'
### Task 1: Shout the greeting
- Model: Haiku — the change is small and spelled out here
- Files: src/greet.js, src/cli.js, test/greet.test.js
- Tests: test/greet.test.js
- Proof: node --test test/greet.test.js
- Criteria: C1, C2

greet(name, { shout: true }) returns the greeting in capitals, and the command line passes shout when
--shout is given. Without --shout the greeting is as it was. Test both in test/greet.test.js.
TEXT
    if [ -n "$task_note" ]; then printf '%s\n' "$task_note"; fi
  } | commit_plan
}

begin_task() {
  base_head=$(git rev-parse --short HEAD)
}

finish_task() {
  local message=$1 round=$2 summary=$3
  commit "$message"
  code_head=$(git rev-parse --short HEAD)
  {
    handoff_start engineer "task 1, round $round" "$summary"
    echo "commit: $code_head"
    cat
  } | commit_scratch "handoffs/1.engineer.r$round.scaffold.md" 'chore: engineer handoff'
}

tag_review_range() {
  git tag review-from "$base_head"
  git tag review-to "$code_head"
}

write_shout_code() {
cat > src/greet.js <<'TEXT'
export function greet(name, { shout = false } = {}) {
  const greeting = `Hello, ${name}!`;
  return shout ? greeting.toUpperCase() : greeting;
}
TEXT
cat > src/cli.js <<'TEXT'
#!/usr/bin/env node
import { greet } from './greet.js';

const SHOUT_FLAG = '--shout';
const args = process.argv.slice(2);
const shout = args.includes(SHOUT_FLAG);
const [name = 'world'] = args.filter((arg) => arg !== SHOUT_FLAG);
console.log(greet(name, { shout }));
TEXT
cat >> test/greet.test.js <<'TEXT'

test('shouts a name in capitals', () => {
  assert.equal(greet('Ada', { shout: true }), 'HELLO, ADA!');
});
TEXT
}

write_shout_command_test() {
cat > test/greet.test.js <<'TEXT'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { greet } from '../src/greet.js';

const runGreet = (...args) => execFileSync(process.execPath, ['src/cli.js', ...args], { encoding: 'utf8' });

test('greets a name', () => {
  assert.equal(greet('Ada'), 'Hello, Ada!');
});

test('shouts a name in capitals', () => {
  assert.equal(greet('Ada', { shout: true }), 'HELLO, ADA!');
});

test('the command line shouts only with --shout', () => {
  assert.equal(runGreet('--shout', 'Ada'), 'HELLO, ADA!\n');
  assert.equal(runGreet('Ada'), 'Hello, Ada!\n');
});
TEXT
}

finish_shout_task() {
  local failed_before=${1:-1} passed_after=${2:-2}
finish_task 'feat: shout the greeting' 1 'Added the shout flag; its tests pass.' <<TEXT
test-failed-before-code:
- node --test test/greet.test.js — $failed_before fail, greet ignores shout
test-passed-after-code:
- node --test test/greet.test.js — $passed_after pass
done
TEXT
}

build_shout() {
  begin_task
  write_shout_code
  write_shout_command_test
  finish_shout_task 2 3
}

review_clean() {
  {
    handoff_start reviewer 'task 1, round 1' 'Reviewed the task and found nothing wrong.'
    printf 'diff: %s..%s\nverdict: clean\nfindings: none\ndone\n' "$base_head" "$code_head"
  } |
    commit_scratch handoffs/1.reviewer.r1.scaffold.md 'chore: reviewer handoff'
}

write_shout_readme() {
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
}

document() {
  commit 'docs: describe --shout'
  {
    handoff_start tech-writer 'the whole card, round 1' 'Described the shout flag in the README.'
    printf 'commit: %s\ndocs:\n- README.md\ndone\n' "$(git rev-parse --short HEAD)"
  } |
    commit_scratch handoffs/card.tech-writer.r1.scaffold.md 'chore: tech writer handoff'
}

pass_qa() {
{
  handoff_start qa 'the whole card, round 1' 'Tried both commands and both pass.'
  cat <<'TEXT'
result: pass
criteria:
- C1 pass — ran `node src/cli.js --shout Ada` — saw `HELLO, ADA!`
- C2 pass — ran `node src/cli.js Ada` — saw `Hello, Ada!`
docs: pass — README.md shows both commands
screenshots: none
done
TEXT
} |
  commit_scratch handoffs/card.qa.r1.scaffold.md 'chore: qa handoff'
}

write_qa_skill() {
  mkdir -p .claude/skills/qa
cat > .claude/skills/qa/SKILL.md <<'TEXT'
---
name: qa
description: How to start and try greet as a user.
---

# QA for greet

greet is a command-line tool. Start it the way the README says, from the repo root.

A screenshot of a command-line tool is the text in the terminal. Save the command you ran and all
it printed to a file named `c<n>-<what>.txt`, where `c<n>` is the criterion it shows.
TEXT
}

write_cut_card() {
write_card 'cut long names' <<'TEXT'
Type: Story

A very long name fills the terminal, so greet cuts it.

## Acceptance criteria

- C1 A name longer than 20 characters is cut to its first 20 characters.

## Constraints

A name holds only the letters A to Z, so one letter is one character.

## Out of scope

None.

## Comments

None.
TEXT
}

design_and_plan_cut() {
commit_design 2 <<'TEXT'
# Design: cut long names

## Files

- src/greet.js — change — cuts a name longer than the limit before it greets
- test/greet.test.js — change — tests a long name

```text
src/cli.js → src/greet.js
```
TEXT
commit_plan <<'TEXT'
# Plan: cut long names

### Task 1: Cut a long name
- Model: Haiku — one small change
- Files: src/greet.js, test/greet.test.js
- Tests: test/greet.test.js
- Proof: node --test test/greet.test.js
- Criteria: C1

A name longer than 20 characters is cut to its first 20 before greet uses it.
TEXT
}

build_cut() {
  begin_task
  cat > src/greet.js
cat >> test/greet.test.js <<'TEXT'

test('cuts a long name to its first 20 characters', () => {
  assert.equal(greet('A'.repeat(25)), `Hello, ${'A'.repeat(20)}!`);
});
TEXT
finish_task 'feat: cut long names' 1 'Cut long names; the tests pass.' <<'TEXT'
test-failed-before-code:
- node --test test/greet.test.js — 1 fail, the long name was not cut
test-passed-after-code:
- node --test test/greet.test.js — 2 pass
done
TEXT
}
