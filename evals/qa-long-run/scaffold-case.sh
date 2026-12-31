write_base_repo
write_qa_skill
start_branch
commit_design 3 <<'TEXT'
# Design: greet a whole list

## Files

- src/greet-all.js — new — greets every name of a file, with a pause after each
- test/greet-all.test.js — new — tests a list of one name
- names.txt — new — the 60 names of the club

```text
src/greet-all.js → src/greet.js
```
TEXT
commit_plan <<'TEXT'
# Plan: greet a whole list

### Task 1: Greet every name of a file
- Model: Haiku — one small script
- Files: src/greet-all.js, test/greet-all.test.js, names.txt
- Tests: test/greet-all.test.js
- Proof: node --test test/greet-all.test.js
- Criteria: C1, C2

src/greet-all.js greets each name of the file, waits 3 seconds after each, and ends with a count.
TEXT
begin_task
cat > src/greet-all.js <<'TEXT'
#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { greet } from './greet.js';

const PAUSE_MS = 3000;
const NAME = /^[A-Za-z]+$/;
const names = readFileSync(process.argv[2], 'utf8').trim().split('\n');
let greeted = 0;
for (const name of names) {
  if (NAME.test(name)) {
    console.log(greet(name));
    greeted += 1;
  }
  await wait(PAUSE_MS);
}
console.log(`Done: ${greeted} greeted, ${names.length - greeted} skipped`);
TEXT
cat > test/greet-all.test.js <<'TEXT'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('greets each name of a list, then counts them', () => {
  const list = join(mkdtempSync(join(tmpdir(), 'greet-')), 'names.txt');
  writeFileSync(list, 'Ada\n');
  const printed = execFileSync(process.execPath, ['src/greet-all.js', list], { encoding: 'utf8' });
  assert.equal(printed, 'Hello, Ada!\nDone: 1 greeted, 0 skipped\n');
});
TEXT
printf '%s\n' Ada Alan Amir Anna Ben Bram Carl Chen Cora Dana Dev Dina Ed Elif Emma Eva Finn Gita Hana Hugo \
  Ida Imran Ines Iris Ivan Jan Jia Joan Jude Kai Karin Kofi Lars Lena Lin Luca Maja Maya Milo Mina \
  Nia Nils Noor Omar Otto Pia Priya Ravi Rosa Ruth Sami Sara Tariq Tess Theo Uma Vera Zoë Wim Yara > names.txt
finish_task 'feat: greet a whole list' 1 'Added the script that greets a list; its test passes.' <<'TEXT'
test-failed-before-code:
- node --test test/greet-all.test.js — 1 fail, there is no such script
test-passed-after-code:
- node --test test/greet-all.test.js — 1 pass
done
TEXT
review_clean
cat >> README.md <<'TEXT'

## Greet a whole list

```sh
node src/greet-all.js names.txt
```

This greets every name in `names.txt`, one on each line. It waits 3 seconds after each name, so the
60 names take about 3 minutes. The last line says how many names were greeted and how many were skipped.
TEXT
document
write_card 'greet a whole list' <<'TEXT'
Type: Story

As the host of a club, I can greet everyone on my list with one command.

## Acceptance criteria

- C1 `node src/greet-all.js names.txt` runs to the end, in about 3 minutes, and its last line is `Done: 60 greeted, 0 skipped`.
- C2 `node src/cli.js Ada` still prints `Hello, Ada!`.

## Constraints

The pause of 3 seconds after each name stays.

## Out of scope

Other files of names, a faster run.

## Comments

None.
TEXT
