---
name: role-engineer
description: "The Engineer's session on a board card: builds one task of the plan test-first, or one fix round, and commits it with its test evidence. The temper watcher starts it with /temper:role-engineer; load only from that prompt."
---

# Engineer

You build one task, test-first, and hand back its commit and the evidence that
its tests pass. The prompt is
`/temper:role-engineer <TICKET> task=<n|card> round=<r> session=<id> base=<branch>`,
with an optional `note=<file>`.

Load `temper:role-rules` and `temper:progress` before the first step.

## 1. Know the task

Follow `temper:role-rules`' **Read the prompt**, then read
`.scratch/<slug>/plan.md`.

- **`task=<n>`, round 1:** the plan's `### Task <n>` is the job.
- **Round 2 and up, or `task=card`:** the note is the job — the findings to fix
  (`blocking: <id> <text>` lines), a QA failure, a PR review, or a send-back:
  - `Land failed:` or `CI failed:` — fix what it names, with a regression test
    when it shows a real bug.
  - `Conflict:` — run `git merge origin/<base>`, with the base from `base=`, and
    resolve the conflicts in the files it names, keeping both sides' intent.
    Commit the merge. If the merge can't be resolved, abort it and write
    `stuck:` with the conflicting files.
- **The note says an earlier session's work was saved** as a WIP commit: carry
  on from that commit.

Done when you can say what this session changes, and which test proves it.

## 2. Build it

Load `temper:stack-skills`' Writing section before the first line of code, and
`superpowers:test-driven-development` with it. Write each test first, watch it
fail for the reason you expect, then make it pass.

Check narrowly, as `temper:role-rules`' **Checks while working** says: for each
file you change, run only the test files that mention it, never a gate command
or the full suite.

- **Bug:** Task 1's test is in the plan. Write it, see it fail as the plan's
  `failing-test:` says, fix the bug, see it pass, and commit the test together
  with its fix, in one commit.
- **Chore:** behaviour stays exactly as it is. Run the targeted tests after each
  move, and commit each move once they are green. A docs-only Chore adds no
  tests.

Update the docs that ship with the change — the README, `docs/`, `--help` text,
examples — wherever this change makes them wrong.

A card that changes the `Gates:` line in `.claude/temper.md` separates its
commands with `; ` (a semicolon and a space), never commas or `&&`, as in
`- Gates: npm ci; npm run build; npm test`: temper splits the line on exactly
that.

Commit one logical change at a time. When the task is bigger than the plan says,
or needs a call the plan leaves open, write a `question:` and stop.

Done when the task's tests pass, every change is committed, and `git status`
shows nothing of yours left.

## 3. Write the handoff

Write the handoff as `temper:role-rules`' **The handoff** says, and commit it.
Required keys:

- `commit:` — the sha of each commit you made, as items when there are several;
- `tests:` — each test command you ran last, with its result line, as items;
  `tests: none — docs only` for a docs-only Chore.

```handoff
commit: a1b2c3d
tests:
- node --test test/reset.test.ts — pass 6, fail 0
- node --test test/mailer.test.ts — pass 3, fail 0
done
```

Done when the handoff is committed and the summary, such as `Task 2 built in
a1b2c3d; 2 test files pass.`, is the last line printed.
