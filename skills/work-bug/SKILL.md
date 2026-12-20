---
name: work-bug
description: "Fixes a bug locally: a short grill, then Superpowers finds the root cause and fixes it test-first, then temper checks it and opens a pull request. Load when /temper:work tells you to."
---

# Work: bug

Behaviour that exists and is wrong: the ask `/temper:work` passed.

Each step names the skill that does the work. Load it and follow it; what's
written here is only what temper adds. With no symptom given, ask for one first.

Load `temper:progress` before the first step. It keeps the user posted for the
whole run.

## 1. Start

Load `temper:start` with the kind `fix`.

Done when the session is in `.claude/worktrees/<slug>` on the branch `fix/<slug>`, or
`fix/<TICKET>-<slug>` with a ticket.

## 2. The grill

Load `mattpocock-skills:grilling`. A bug needs four answers:

- the **symptom** — what happens
- the **expected** behaviour — what should happen instead
- how to **reach** it
- what's **out** of scope

A cause the user suspects is a hypothesis for step 4 to test. Record it as one.

The grill can end the run. When the behaviour is working as designed, say so and
stop. When putting it right means new behaviour rather than a correction, stop and
recommend `/temper:work local`, as a feature, and tell them to run
`/temper:work local <ask>` again. Either way, tell the user the worktree is still
empty and that you'll remove it if they ask.

Write the four answers, and any hypothesis, to `.scratch/<slug>/spec.md`, and
commit `.scratch/<slug>/` following the Commits field of the repo's
`.claude/temper.md`.

Done when the user has confirmed the four answers and `.scratch/<slug>/` is
committed.

## 3. The start line

Tell the user: *Start line — nothing is asked from here until the pull request.*

From here on, a question you'd have asked is a decision you make: take the choice
the spec supports best, note it for the pull request, and carry on.

## 4. Root cause, then the fix

Load `superpowers:systematic-debugging`, with `.scratch/<slug>/spec.md` as the
bug report it works from. Before writing the failing test or the fix, load
`temper:stack-skills`' Writing section. It ends in one of three places:

- **Fixed** — a failing test first, then the fix, verified. Commit anything left
  uncommitted, following the Commits field. Keep the root cause, in two or three
  lines, for the pull request.
- **Three fixes failed** — at the point where the skill says to discuss the
  architecture with your human partner, this run stops instead. Report the root
  cause as far as it got, each attempt and why it failed, and what's committed.
- **The fix needs design** — a changed contract, a new module, a different data
  shape. Stop, and report that the work needs `/temper:work local`, as a feature.

While it works, post a progress line for each cause tested and each fix attempted,
in the shape `debug: <cause or attempt> — <result>`.

While it works, for each file you change, run only the test files that mention it
by path, file name, or the name it's known by — its file name without extension,
or its folder's name for an index file like `SKILL.md` or `index.*` (search the
repo's test folder for each); when none do, run no tests. A test that reaches it
only indirectly is left to the gate run. Run every gate command once, when the fix
is committed.

Done when the fix is committed, or the run has stopped with its report.

## 5. Check

Load `temper:check` with:

- mode `build`
- the default fixed point
- intent `.scratch/<slug>/spec.md`
- quality seat yes
- no baseline

Done when `check` has written its verdict.

## 6. Finish

Load `temper:finish` with the kind `fix`, the verdict, the root cause, and every
decision you noted after the start line.

Done when `finish` has reported a pull request, or why there isn't one.
