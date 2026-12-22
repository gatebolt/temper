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

commit_handoff() {
  local task="$1" role="$2" round="$3" message="$4" summary="$5" work="task $1"
  if [ "$task" = card ]; then work='the whole card'; fi
  {
    printf 'from: %s\nto: watcher\nabout: %s, round %s\nsummary: %s\n' "$role" "$work" "$round" "$summary"
    cat
  } | commit_scratch "handoffs/$task.$role.r$round.scaffold.md" "$message"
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
  printf 'design: .scratch/%s/design.md\nfiles: %s\ndone\n' "$slug" "$1" |
    commit_handoff card architect 1 'chore: architect handoff' "$2"
}

commit_plan() {
  commit_scratch plan.md 'docs: plan'
  printf 'points: 2\nplan: .scratch/%s/plan.md\ntasks: 1\ndone\n' "$slug" |
    commit_handoff card tech-lead 1 'chore: tech lead handoff' "$1"
}

design_shout() {
commit_design 3 'Designed --shout as a change to the greeting and the command line, with no new file.' <<'TEXT'
# Design: greet --shout

src/greet.js — change — builds the greeting, in capitals when asked to shout
src/cli.js — change — reads --shout and the name from the command line
test/greet.test.js — change — tests the greeting with and without shouting

```text
src/cli.js → src/greet.js
```
TEXT
}

plan_shout() {
commit_plan 'Planned --shout as one small task that covers both criteria.' <<'TEXT'
# Plan: greet --shout

### Task 1: Shout the greeting
- Model: Haiku — the change is small and spelled out here
- Files: src/greet.js, src/cli.js, test/greet.test.js
- Criteria: C1, C2

greet(name, { shout: true }) returns the greeting in capitals, and the command line passes shout when
--shout is given. Without --shout the greeting is as it was. Test both in test/greet.test.js.
TEXT
}

begin_task() {
  base_head=$(git rev-parse --short HEAD)
}

finish_task() {
  commit "$1"
  code_head=$(git rev-parse --short HEAD)
  { echo "commit: $code_head"; cat; } | commit_handoff 1 engineer "$2" 'chore: engineer handoff' "$3"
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

finish_shout_task() {
finish_task 'feat: shout the greeting' 1 'Added --shout, which prints the greeting in capitals, and the tests pass.' <<'TEXT'
test-failed-before-code:
- node --test test/greet.test.js — 1 fail, greet ignores shout
test-passed-after-code:
- node --test test/greet.test.js — 2 pass
done
TEXT
}

build_shout() {
  begin_task
  write_shout_code
  finish_shout_task
}

review_clean() {
  printf 'diff: %s..%s\nverdict: clean\nfindings: none\ndone\n' "$base_head" "$code_head" |
    commit_handoff 1 reviewer 1 'chore: reviewer handoff' 'Reviewed the task and found nothing to fix.'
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
  printf 'commit: %s\ndocs:\n- README.md\ndone\n' "$(git rev-parse --short HEAD)" |
    commit_handoff card tech-writer 1 'chore: tech writer handoff' 'Described --shout in the README, with the command and what it prints.'
}

pass_qa() {
commit_handoff card qa 1 'chore: qa handoff' 'Tried greet as a user, and both criteria and the README hold.' <<'TEXT'
level: 1
result: pass
criteria:
- C1 pass — node src/cli.js --shout Ada printed HELLO, ADA!
- C2 pass — node src/cli.js Ada printed Hello, Ada!
docs: pass — README.md shows both commands
screenshots: none
done
TEXT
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
it printed to `shots/c<n>-<what>.txt`, where `c<n>` is the criterion it shows.
TEXT
}

write_cut_card() {
write_card 'cut long names' <<'TEXT'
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
}

design_and_plan_cut() {
commit_design 2 'Designed the cut as a change to src/greet.js alone, with its test.' <<'TEXT'
# Design: cut long names

src/greet.js — change — cuts a name longer than the limit before it greets
test/greet.test.js — change — tests a long name

```text
src/cli.js → src/greet.js
```
TEXT
commit_plan 'Planned the cut as one small task.' <<'TEXT'
# Plan: cut long names

### Task 1: Cut a long name
- Model: Haiku — one small change
- Files: src/greet.js, test/greet.test.js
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
finish_task 'feat: cut long names' 1 'Long names are now cut to their first 20 characters, and the tests pass.' <<'TEXT'
test-failed-before-code:
- node --test test/greet.test.js — 1 fail, the long name was not cut
test-passed-after-code:
- node --test test/greet.test.js — 2 pass
done
TEXT
}
