---
name: work-feature
description: "Builds something new locally: grill it, you write the spec with /to-spec, Superpowers plans and builds it, temper checks it and opens a pull request. Load when /temper:work tells you to."
---

# Work: feature

`/temper:work` passes either an ask or `build`.

This command runs in two halves, split by `/to-spec`, which only a person can run.

- **An ask** — anything other than `build` — runs part A.
- **`build`** runs part B, in the worktree part A created.
- **Nothing** — ask what to build, then run part A.

Each step names the skill that does the work. Load it and follow it; what's
written here is only what temper adds.

Load `temper:progress` before the first step. It keeps the user posted for the
whole run.

## Part A — shape it

### A1. Start

Load `temper:start` with the kind `feat`.

Done when the session is in `.claude/worktrees/<slug>` on the branch `feat/<slug>`, or
`feat/<TICKET>-<slug>` with a ticket.

### A2. The grill

Load `mattpocock-skills:grilling` and grill until the user confirms you share an
understanding. The grill takes the place of `superpowers:brainstorming` in a temper
run; don't load it.

When a question turns on a fact nobody in the conversation has — what a library
actually does, what an API really returns — load `mattpocock-skills:research` to
settle it, and save its notes under `.scratch/<slug>/research/`.

Settle what existing behaviour this replaces. Where it replaces some, the old
behaviour's tests go when the new ones arrive.

The grill can end the run. When the work isn't worth doing, say so and stop. When
it's really a bug, stop and recommend `/temper:work local` again, as a bug: tell
them to run `/temper:work local <ask>` again. When it's two pieces of work, name
the seam between them and stop. Each time, tell the user the worktree is still
empty and that you'll remove it if they ask.

Done when the user confirms you share an understanding, or the run has ended.

### A3. Hand over

Tell the user, then stop:

1. Type **`/to-spec`**. In a temper run the issue tracker is local markdown, so
   it writes the spec to `.scratch/<slug>/spec.md` and nowhere else — give the
   real slug and path, so it lands where part B looks.
2. Then type **`/temper:work build`**.

Done when the user has those two instructions.

## Part B — build it

### B1. Pick up the run

Check you're in a worktree (`git rev-parse --git-dir` and
`git rev-parse --git-common-dir` differ) on the branch `start` named: `feat/<slug>`, or
`feat/<TICKET>-<slug>` with a ticket, with the slug as the `start` skill defines it. If not, tell the user to go back to the worktree
part A created, and stop.

Find the spec at `.scratch/<slug>/spec.md`. If `/to-spec` wrote it into another
folder under `.scratch/`, move it there. If there's no spec, tell the user to run
`/to-spec` and stop.

Read start's **Commits and titles** in the `temper:start` skill before the first
commit: part B may be a new session, and that section shapes every commit subject
and the title from here, with the ticket read from `.scratch/<slug>/ticket`.

If the tree has uncommitted changes that aren't the spec, research notes or
ticket, a previous build stopped partway through. Ask whether to keep them — committed,
following the Commits field — or discard them.

Commit the spec, research notes and ticket following the Commits field of the
repo's `.claude/temper.md`.

If `.scratch/<slug>/plan.md` already exists, this is a resumed build: go to B4.

Done when the spec is committed on that branch (`feat/<slug>` or `feat/<TICKET>-<slug>`) and the tree is clean.

### B2. Write the plan

Load `superpowers:writing-plans`, working from `.scratch/<slug>/spec.md` and
saving the plan to `.scratch/<slug>/plan.md`. When it offers a choice of how to
execute, the choice is **Subagent-Driven**, starting after step B4.

Before it writes, tell `superpowers:writing-plans`: the Gates line is checked
once, after the last task; it is never a Global Constraint or a task step, and
no task step runs the Gates line or the compose e2e. A criterion such as
"survives a second run" is a test that does the setup twice, never a rerun of
the stack.

Done when `plan.md` is saved with its tasks.

### B3. Pin temper's rule into the plan

Add this section directly after the plan's header, then commit the plan following
the Commits field:

```markdown
## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:work`'s `temper:work-feature` skill, at B6, which checks the branch
and opens the pull request. temper's finish takes the place of
`superpowers:finishing-a-development-branch` here.

Before writing code, every implementer loads `temper:stack-skills`' Writing section.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

While working, for each file you change, run only the test files that mention it
by path, file name, or the name it's known by — its file name without extension,
or its folder's name for an index file like `SKILL.md` or `index.*` (search the
repo's test folder for each); when none do, run no tests. A test that reaches it
only indirectly is left to the gate run. Don't run the full suite inside a task.
After the last task, and before the final whole-branch review, the controller runs
every gate command in `.claude/temper.md` once; not an implementer.
```

Add this line to the plan's `## Global Constraints`:

```markdown
- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
```

When a long session compacts, instructions in the conversation get summarised,
but the build loop's ledger names this plan file as the one it's running. Putting
the rule in the plan keeps it where a recovering session is pointed.

Done when the section is in `plan.md`, the Global Constraints line is in the plan, and
the plan is committed.

### B4. The start line

Show the user the plan's tasks — the `### Task N:` headings, one line each — and
ask: *Start the build? Nothing is asked from here until the pull request.* Change
the plan as they ask, and show the tasks again.

From here on, a question you'd have asked is a decision you make: take the choice
the spec supports best, note it for the pull request, and carry on.

Done when the user says go.

### B5. Build

Load `superpowers:subagent-driven-development` on `.scratch/<slug>/plan.md`, and
carry the plan's test rule from "Handing back to temper" into every implementer's
brief as a global constraint: implementers see only their own brief. Carry the
stack skills rule the same way: before writing code, each implementer loads
`temper:stack-skills`' Writing section. After the
last task, before the final whole-branch review, run every gate command once
yourself; when that review changes nothing, B6's check reuses this run. The
worktree already exists; it works in this one. When its final review is clean it
hands back here, as the plan's "Handing back to temper" section says, and doesn't
load `superpowers:finishing-a-development-branch`.

Keep its final message's list of **rulings** — its ledger is deleted when it
finishes, so that message is the only copy.

When it stops for one of its own reasons — something irreversible,
security-sensitive or outside this worktree, or a plan broken beyond a ruling —
this run stops with it. Report why, which tasks are complete, and that running
`/temper:work build` again picks up from the first unfinished task.

Done when every task is complete and its final review is clean, or the run has
stopped with its report.

### B6. Check

Load `temper:check` with:

- mode `build`
- the default fixed point
- intent `.scratch/<slug>/spec.md`
- quality seat **no** — the build loop's final review already covered it
- no baseline

Done when `check` has written its verdict.

### B7. Finish

Load `temper:finish` with the kind `feat`, the verdict, and every ruling: the build
loop's list and each decision you noted after the start line.

Done when `finish` has reported a pull request, or why there isn't one.
