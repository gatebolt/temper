---
name: work-refactor
description: "Reshapes existing code locally without changing what it does: baseline first, a grill about the seam, a small move with the tests green throughout, then a pull request. Load when /temper:work tells you to."
---

# Work: refactor

The same behaviour in a different shape: the ask `/temper:work` passed.

Narrow refactors only — one seam, with callers you can count. Each step names the
skill that does the work; what's written here is only what temper adds. With no
ask given, ask what should change shape first.

Load `temper:progress` before the first step. It keeps the user posted for the
whole run.

## 1. Start

Load `temper:start` with the kind `refactor`.

Done when the session is in `.claude/worktrees/<slug>` on the branch
`refactor/<slug>`, or `refactor/<TICKET>-<slug>` with a ticket.

## 2. The baseline

Load `temper:baseline`.

Done when `.scratch/<slug>/baseline.md` holds every gate, green.

## 3. The grill

Load `mattpocock-skills:grilling`, with `mattpocock-skills:codebase-design` as the
reference for its vocabulary — module, interface, seam, depth. Settle:

- the **target shape** — the modules and interfaces as they should be
- the **seam** the change happens at
- which **callers** move, and in what order
- what's **out** of scope

Behaviour stays exactly as it is; that's the requirement the whole run is judged
against.

The grill can end the run:

- **Too wide** — a change fanning out across the codebase, where no single run can
  land it with the tests green. Stop, and recommend `/temper:project`, which plans
  it as an Initiative with Chores. Say in the same message that temper builds only
  single cards today, so the watcher will not build that Initiative yet.
- **Not a refactor** — the cleanup turns up a bug or a missing feature. Stop, and
  recommend `/temper:work` first, as a bug or a feature, so the refactor lands
  against behaviour that's settled: tell them to run `/temper:work <ask>`
  again.

Each time, tell the user the worktree holds only the baseline, and that you'll
remove it if they ask.

Write the four answers, with the requirement that behaviour is unchanged, to
`.scratch/<slug>/spec.md`.

Done when the user confirms the answers and `spec.md` is written.

## 4. Reshape

Load `temper:reshape` with the spec, the baseline, and the scope `whole`.

Done when the old shape is gone and every step is committed green.

## 5. Check

Load `temper:check` with:

- mode `build`
- the default fixed point
- intent `.scratch/<slug>/spec.md`
- quality seat yes
- baseline `.scratch/<slug>/baseline.md`

Done when `check` has written its verdict.

## 6. Finish

Load `temper:finish` with the kind `refactor`, the verdict, the baseline result,
and every decision you noted after the start line.

Done when `finish` has reported a pull request, or why there isn't one.
