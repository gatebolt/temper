---
description: "Fix a bug: a short grill, then Superpowers finds the root cause and fixes it test-first, then temper checks it and opens a pull request."
argument-hint: "<the symptom>"
---

# temper bug

Behaviour that exists and is wrong: $ARGUMENTS

Each step names the skill that does the work. Load it and follow it; what's
written here is only what temper adds. With no symptom given, ask for one first.

Load `temper:progress` before the first step. It keeps the user posted for the
whole run.

**`--full`** in the symptom asks for today's most thorough review: the full panel
and a quality seat. Without it the panel and quality seat are sized to the change.

## 1. Start

Load `temper:start` with the kind `fix`.

Done when the session is in `.claude/worktrees/<slug>` on the branch `fix/<slug>`.

## 2. The grill

Load `mattpocock-skills:grilling`. A bug needs four answers:

- the **symptom** — what happens
- the **expected** behaviour — what should happen instead
- how to **reach** it
- what's **out** of scope

A cause the user suspects is a hypothesis for step 4 to test. Record it as one.

The grill can end the run. When the behaviour is working as designed, say so and
stop. When putting it right means new behaviour rather than a correction, stop and
recommend `/temper:feature`. Either way, tell the user the worktree is still empty
and that you'll remove it if they ask.

Write the four answers, and any hypothesis, to `.scratch/<slug>/spec.md`, and
commit it following the Commits field of the repo's `.claude/temper.md`.

Done when the user has confirmed the four answers and `spec.md` is committed.

## 3. The start line

Tell the user: *Start line — nothing is asked from here until the pull request.*

From here on, a question you'd have asked is a decision you make: take the choice
the spec supports best, note it for the pull request, and carry on.

## 4. Root cause, then the fix

Load `superpowers:systematic-debugging`, with `.scratch/<slug>/spec.md` as the
bug report it works from. It ends in one of three places:

- **Fixed** — a failing test first, then the fix, verified. Commit anything left
  uncommitted, following the Commits field. Keep the root cause, in two or three
  lines, for the pull request.
- **Three fixes failed** — at the point where the skill says to discuss the
  architecture with your human partner, this run stops instead. Report the root
  cause as far as it got, each attempt and why it failed, and what's committed.
- **The fix needs design** — a changed contract, a new module, a different data
  shape. Stop, and report that the work needs `/temper:feature`.

While it works, post a progress line for each cause tested and each fix attempted,
in the shape `debug: <cause or attempt> — <result>`.

While it works, for each file you change, run the test files that mention it by
path, file name, or the name it's known by — its file name without extension, or
its folder's name for an index file like `SKILL.md` or `index.*` (search the repo's
test folder for each); when none do, run no tests. Run every gate command once,
when the fix is committed.

Done when the fix is committed, or the run has stopped with its report.

## 5. Check

Run `temper-review-plan --cwd .`. It prints the **review plan**: `fixed point:
<sha> (<reason>)`, `panel: full|light (<reason>)` and `quality: yes|no (<reason>)`.
A risky path, or more than 150 hand-written lines outside tests, gets the full
panel. Note the panel and its reason for the pull request's "How it was checked".

Load `temper:check` with:

- mode `build`
- the review plan's fixed point
- intent `.scratch/<slug>/spec.md`
- the review plan's quality seat — yes under `--full`
- the review plan's panel — `full` under `--full`
- no baseline

Done when `check` has written its verdict.

## 6. Finish

Load `temper:finish` with the kind `fix`, the verdict, the review plan's panel and
its reason, the root cause, and every decision you noted after the start line.

Done when `finish` has reported a pull request, or why there isn't one.
