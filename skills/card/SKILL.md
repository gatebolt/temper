---
name: card
description: "Builds one board card unattended, in a fresh session that the temper watcher starts with /temper:card <ticket> [resume] base=<branch>. Never pushes: the watcher pushes and opens the pull request. Load only when that prompt tells you to."
---

# Card

You are unattended. Nobody will answer a question. Where a loaded skill asks the user, take the option it leads with, record it as a ruling, and carry on. Hard-to-undo calls become a Spike card in **Ready** that blocks this one; move this card to Blocked with "Needs you:" if no Spike can settle it.

The prompt is `/temper:card <ticket> base=<branch>` or
`/temper:card <ticket> resume base=<branch>`. The **ticket** is the card's ID on
the board, such as `KAN-12`. The **base** is the branch this card builds on: the
default branch for a ticket (a card with no Initiative above it), the project
branch (`project/<initiative ticket>-<slug>`) for a card in a project,
and the Initiative's own project branch when it fixes its project PR. The card is
the spec: there is no grill, no `/to-spec` and no start line. Your session starts
in the watcher's clone of the repo, on the default branch.

Load `temper:progress` before the first step.

## The rules of an unattended card

- **Stack skills.** Whoever writes code here (you, an implementer, a fix agent)
  loads `temper:stack-skills`' Writing section first (carried into each
  implementer's brief).
- **Checks while working.** Whoever writes code here (you, an implementer, a fix
  agent or the Bug path) checks each file it changes: run only the test files that
  mention it, never a gate command or the full suite. It runs the compose e2e at
  most once, only when it adds or changes integration or e2e tests, to see them
  pass. The full gates run once after the last task; `temper:check` reuses that run
  while `HEAD` hasn't moved, and the finish-equivalent runs them again in a fresh
  clone. A reshape step keeps its own rule: the Gates
  once on each step's commit.
- **The watcher lands the work.** Your work ends at commits on the card's branch
  and the `ready-to-land` label. The watcher pushes the branch, opens the pull
  request and lands the card after you end, so never push, in any form, and never
  load `temper:finish`: the finish-equivalent below takes its place. `gh` answers
  only `gh repo view --json defaultBranchRef -q .defaultBranchRef.name`, written
  exactly so; any other `gh` command, or another form of this one, is refused.
- **Commit titles are `<type>: <what>`**, the type one of feat, fix, refactor,
  chore, docs, test, perf, build, ci, style, revert; any other title is refused.
  A commit that changes what the code does takes the card's kind (see **Read the
  card**) as its type, the same type the pull request's title gets. A commit hook
  adds the card's ticket as the scope and the `Temper-Card` and
  `Temper-Sessions` trailers, so write neither, and no `Co-Authored-By`: the
  message is the title and its body alone.
- **The card stays In Progress** for the whole build. The watcher alone moves it
  to In Review, once its pull request is open and its CI is green. Verdicts and
  live test logs go on the card as comments. Only an epic sits in Testing, for its
  whole-flow run.
- **The board** is reached only through `temper-board`, which is on PATH and
  reads the Kaneo key from its own file. Call it directly as `temper-board …`
  from a Bash command, and reach Kaneo no other way. Take the project id from the
  `- Board: kaneo project <id>` line of `.claude/temper.md` and pass it literally:

  ```
  temper-board card-get --project <id> --json '{"ref":"KAN-12"}'
  ```

  The verbs you need: `card-get`, `card-update` (`ref`, `description`),
  `card-move` (`ref`, `column`, optional `note`), `card-comment` (`ref`,
  `markdown`), `card-comments` (`ref`; lists the card's comments),
  `card-label`, `card-unlabel` (`ref`, `name`), `card-create`
  (`type`, `title`, `description`, `column`, `parent`), `card-link` (`source`,
  `target`, `type` of `blocks` or `subtask`) and `cards`.
- **Milestones only go to the card:** column changes (`card-move` writes those),
  decisions, the review verdict, the live test log, the review record and ready to
  land. Progress lines go to the session output only, in temper's progress shape;
  the watcher relays them, and each one counts as progress. Card-level lines use
  the phase `card`, such as `card: start — KAN-12-health-endpoint`.
- **Decisions.** Each call you make on the user's behalf is one line under the
  card's Decisions section: the decision, the reason and the alternatives. Keep
  each one for the review record.
- **Write only inside the card's worktree** and `$TMPDIR`. The rest of the clone
  is off limits, and the guard refuses it. The key file, the watcher's state
  folder and CC Safety Net's folder can't be read either.
- **Docker compose.** The session's compose project is already named
  (`COMPOSE_PROJECT_NAME`), and the watcher removes its containers, volumes,
  networks and images when the session ends. Never pass `-p` or `--project-name`. A card
  with a `No Docker` Constraint has no compose project and never adds one.
- **Only this card changes.** Every other card that is In Progress or later is never
  edited. A change it needs becomes a new card in Backlog, linked to it. A breach
  of this card's Constraints or Out of scope is never such a change: it is fixed
  here.
- **Constraints and Out of scope bind.** Anything this branch adds or changes that
  breaks a Constraint or adds an Out-of-scope item is a blocking finding, removed
  in this card before `ready-to-land`: never a follow-up card, never a question,
  never a `Needs you:` note. If the fix-round budget runs out first, the watcher
  blocks the card. A card with no `## Constraints`
  section has no constraints.
- **Always-welcome extras.** These are welcome in any card and never flagged:
  validating config and environment input with a clear error (such as `PORT`);
  graceful shutdown on SIGINT/SIGTERM; coverage thresholds and test-runner config;
  clearer error messages and `--help` text; tests beyond the acceptance criteria.
  An extra never adds a dependency, a service, a deployment or infrastructure file
  (Dockerfile, compose, CI), or a user-visible feature. A card's Constraint beats
  an extra. An extra is never a breach.
- **Budgets.** The watcher sets no total time limit. It stops a session only
  when the VM sets a stall time with `temper limits stall`, after that long
  without any event the session streams (a command, a result or a message), a
  commit or a card move. A card's cost, summed over its sessions, is capped only
  when the VM sets `temper limits cost`, checked before each session starts, so
  one session can run past it. Each card has 3 fix rounds. While a session posts no
  progress line for 5 minutes, the watcher posts `still running:` or `still working`
  lines for it, every 5 minutes; they are not progress, and they don't reset the
  stall clock.
  A **fix round** is either of two things, and each counts once:
  - **A send-back:** the watcher sends the card back (`Land failed:`,
    `CI failed:` or `Conflict:`). The send-back is the round: the watcher has
    already counted it. The session that resumes for it posts a progress line
    such as `card: resume — fixing CI failure`, and no `fixes — round` line.
  - **A fix the session starts itself:** a check that isn't clean, a red gate or
    a live-run finding. Post it as it starts, numbered across the card, such as
    `check: fixes — round 1, fixing 2 findings`: the watcher counts that line.
- **New cards the watcher must build.** `card-create` puts a card in Backlog unless
  told otherwise, and the watcher never picks a Backlog card. A Spike that blocks this
  card, the rest of a story that was too big, and a Bug from a whole-flow run are
  created with `"column":"Ready"`, and with this card's parent epic as `parent`.
  A card a session creates copies its parent's or source card's `## Constraints`
  word for word and gets its own `## Out of scope`.
- **Too big.** A story that grows past about 400 hand-written lines ships at its
  last clean task. The rest becomes a new Story in Ready, linked from this one
  with a `blocks` link, and a Decisions line says so.
- **Stuck.** When something truly needs the user, move the card to Blocked with a
  note that leads with `Needs you:` and says what you need and where you got to,
  then end.
- **How a session ends.** Leave the card labelled `ready-to-land`, in Done, in
  Blocked, or waiting on a blocker you created. The watcher moves a card left
  anywhere else to Blocked, with `Needs you: card session ended at <column>`.
  Before you end, no background agent or command you started may still be
  running: stop any (TaskStop), and never wait on one whose result you no longer
  need. The watcher stops a session 60 s after its card reaches an end state.

Done when you know the rules before the first step.

## 1. Read the card

`card-get` the ticket. Its type label picks the pipeline: `type:story` and
`type:improvement`, `type:bug`, `type:chore`, `type:spike`, `type:epic` (in
Testing) or `type:initiative` (the wrap-up).

The **slug** is the ticket as the board writes it plus the title's words in
lowercase, joined by dashes, at most 40 characters: `KAN-12-health-endpoint`. The
**kind** is `feat` for a Story, an Improvement or an Epic, `fix` for a Bug and
`refactor` for a Chore, and the branch is `<kind>/<slug>`, such as
`feat/KAN-12-health-endpoint`.

If the prompt has `resume`, go to **Resuming a card** before its pipeline. For an
Initiative labelled `wrapped`, go to **Fixing the project PR** instead; one not
yet labelled `wrapped` is a wrap-up run again, so go to **Initiative (the
wrap-up)**. The watcher passes `resume` whenever the ticket already has a branch
or the card was already In Progress, and for a wrap-up when an earlier one ran.

Once the worktree exists, a Story, Improvement, Bug or Chore checks for the design:
when `docs/architecture.md` exists in the worktree, read it before planning, and
follow it. A card that must depart from it says why in a Decisions line.

Done when you know the card's type, its slug, its base, and whether this is a
resume.

## Creating the worktree

A new card's pipeline starts here, with the kind **Read the card** named.

1. Run `git worktree add -b <kind>/<slug> .claude/worktrees/<slug> origin/<base>`,
   with the base from the prompt.
2. Call `EnterWorktree` with `path` set to `.claude/worktrees/<slug>`. Never `cd`
   into a worktree: a session that didn't enter it with `EnterWorktree` can't
   commit there.
3. Post `card: start — <slug>`.

From here on the branch exists, and a stopped session is resumed, not started
over.

Done when the session is in `.claude/worktrees/<slug>` on `<kind>/<slug>`.

## Resuming a card

An earlier session on this card was stopped (by a budget, a crash or a hard
stop), the user answered its Blocked note and moved it to Ready, or the watcher
sent it back: a land that failed (`Land failed:`), a red CI run on its pull
request (`CI failed:`, with the failed log), or a merge of the default branch
into its pull request's branch that conflicts (`Conflict:`, naming the files).
The watcher doesn't touch the worktree: discarding what the stopped session left
uncommitted is yours, below.

1. Find the branch: `git branch --list -i '*<ticket>*'`, ignoring case, and keep
   the one named `<kind>/<ticket>-…` (`KAN-1-…` must not match `KAN-12-…`).
2. Get into its worktree, `.claude/worktrees/<slug>`, where the slug is the branch
   name without its `<kind>/`:
   - **The worktree exists:** call `EnterWorktree` with `path` set to it, then
     discard what the stopped session left uncommitted: `git reset --hard` and
     `git clean -fd`, there.
   - **It's gone, but the branch exists:** run
     `git worktree add .claude/worktrees/<slug> <branch>`, then call
     `EnterWorktree` with that `path`. If `worktree add` fails on a stale entry
     (the folder is gone but git still lists it, or it is locked), run
     `git worktree prune` (and `git worktree unlock <path>` first for a locked
     one), then add it again.
   - **There's no branch:** nothing was started. Run the pipeline from the top.

   Never `cd` into a worktree: a session that didn't enter it with `EnterWorktree`
   can't commit there.
3. When the branch is on GitHub (the card's description has a `PR:` line, or
   `git branch -r --list origin/<branch>` lists it), bring in what the watcher
   pushed there: `git merge --ff-only origin/<branch>`. Don't fetch: the session
   has no GitHub credentials, and the watcher fetches the clone every cycle, so
   `origin/<branch>` is current. If it can't fast-forward, move the card to Blocked with a `Needs you:` note
   saying the local and GitHub branches have diverged, and end.
4. Find where it stopped. Compare the card's task checklist with
   `git log --oneline origin/<base>..HEAD`: the first task with no commit is the
   interrupted one. Read the card's comments with `card-comments`: a fix round,
   `Land failed:`, `CI failed:` or `Conflict:` newer than the latest clean
   verdict is what sent it back.
5. Redo the interrupted task from the last commit, then carry on with the pipeline
   from there. With a `plan.md` in `.scratch/<slug>/`, load the build skill that
   step 5 of **Story and Improvement** names for its size on it, and start at the
   first unfinished task. A `Land failed:`, `CI failed:` or `Conflict:` is a
   send-back, already counted as the round: post `card: resume — fixing <what>`,
   such as `card: resume — fixing CI failure`, and no `fixes — round` line. A
   fix the stopped session had already posted is carried on without a new one.
   - **`Land failed:`, `CI failed:` or a Testing finding:** fix what it names
     first, with a committed regression test when it shows a real bug. Then go
     through **Choosing the review** and `temper:check` again, passing
     `--reviewed` with the latest `Reviewed:` sha: from the latest clean-verdict
     comment (`card-comments` lists them), or from the review record. If the tool
     falls back to the merge-base, the full check runs as before.
   - **`Conflict:`:** run `git merge origin/<default branch>`, resolve the
     conflicts in the files the comment names, keeping both sides' intent, and commit the merge.
     If the merge can't be resolved, abort it and move the card to Blocked with
     `Needs you: merge conflict with main in <files>`, and end.
     Then go through **Choosing the review** with `--reviewed` as above, and
     `temper:check`.

   After either fix, carry on with the **Testing step** and the
   **finish-equivalent**. A Chore whose review plan says `docs only: yes` skips
   the Testing step, as in Chore step 6.

Done when the session is in the card's worktree on its branch, and you know the
step it resumes at.

## Story and Improvement

1. **Creating the worktree**, with the kind `feat`.
2. Write the card's body to `.scratch/<slug>/spec.md`.
3. Before it writes, tell `superpowers:writing-plans`: the Gates line is checked
   once, after the last task; it is never a Global Constraint or a task step, and
   no task step runs the Gates line or the compose e2e. A criterion such as
   "survives a second run" is a test that does the setup twice, never a rerun of
   the stack. Load it on the spec, saving the plan to
   `.scratch/<slug>/plan.md`. When it offers a choice of how to execute, take the
   one step 5 names for the plan's size. Add this line to the plan's
   `## Global Constraints`:

   ```markdown
   - Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
   ```

   Add this section directly after the plan's header, then commit the spec and plan
   following the Commits field of `.claude/temper.md`:

   ```markdown
   ## Handing back to temper

   This plan runs inside a temper run. When every task is complete and the final
   whole-branch review is clean, end with your list of rulings and hand control back
   to the `temper:card` skill, which checks the branch, tests it live and gets it
   ready to land. temper's finish takes the place of
   `superpowers:finishing-a-development-branch` here.

   While it runs, post a progress line as each task starts, as its review comes back,
   and as each fix starts, in the shape `build: task <n>/<total> — <what>`.
   ```
4. Rewrite the card's task checklist from the plan's tasks. Any task the plan adds,
   drops or splits gets one Decisions line.
5. Build the plan. A plan of 3 `### Task` headings or fewer is built inline: load
   `superpowers:executing-plans` on it, test-first, with a commit per task. A plan
   of 4 or more loads `superpowers:subagent-driven-development`. Either way, after
   each task's commit, tick it on the card: `- [x] Add reset_tokens table (a1b2c3d)`.
   After the last task, before the final whole-branch review, run every gate
   command once yourself; `temper:check`'s first gate run reuses it while `HEAD`
   hasn't moved. Keep the rulings from the build's final message.
6. Go through **Choosing the review**, with `--whole-branch-reviewed`: both build
   paths end with a whole-branch review. Load `temper:check` with mode `build`,
   the review plan's fixed point, panel and quality seat, intent
   `.scratch/<slug>/spec.md` and no baseline. Comment its verdict on the card. A
   verdict that isn't clean is a fix round: post its `fixes` line, fix it and go
   through `check` again.
7. The **Testing step**.
8. The **finish-equivalent**.

Done when the card is labelled `ready-to-land`, or Blocked with `Needs you:`.

## Bug

1. **Creating the worktree**, with the kind `fix`.
2. Load `superpowers:systematic-debugging`. Write the root cause in the card's
   Root cause section.
3. Write a regression test that fails, and commit it. Then fix the bug, see the test
   pass, and commit. Link the test on the card.
4. Go through **Choosing the review**. Load
   `temper:check` with mode `build`, the review plan's fixed point, panel and
   quality seat, the card's repro and expected behaviour, its Out of scope and its
   Constraints, as the intent, and no
   baseline.
5. The **Testing step**.
6. The **finish-equivalent**.

Done when the card is labelled `ready-to-land`, or Blocked with `Needs you:`.

## Chore

1. **Creating the worktree**, with the kind `refactor`.
2. Write the card's body to `.scratch/<slug>/spec.md`, leaving it uncommitted,
   and add that behaviour stays exactly as it is. Where the body doesn't name the
   target shape, the seam, which callers move or what's out of scope, decide it,
   write it into the spec, and add a Decisions line for each. A card that asks
   only for documentation has none of these: it decides nothing here.
3. Load `temper:baseline`. A red gate there moves the card to Blocked with a
   `Needs you:` note naming the failing command.
4. Load `temper:reshape` with the scope `whole`. It commits the spec and baseline
   once its pin passes. A card that asks only for documentation, such as `Record
   the design`, moves no code: its pin has nothing to cover and passes, its
   reshape is one step that adds the documentation the card asks for, no tests
   are added and no coverage figure is stated. If it ends the run instead, move the card to Blocked with
   a `Needs you:` note: at the pin, name what's uncovered and that it needs tests
   pinning its current behaviour as a card of its own first; at a step that stayed
   red, name the step, what failed and which steps are committed.
5. Go through **Choosing the review**. Load
   `temper:check` with mode `build`, the review plan's fixed point, panel and
   quality seat, intent `.scratch/<slug>/spec.md`, and the baseline
   `.scratch/<slug>/baseline.md`.
6. When step 5's review plan said `docs only: yes`, skip the Testing step and
   comment `Live test: skipped — docs only` instead. The baseline, `temper:check`
   and the finish-equivalent's fresh-clone gates still run. Otherwise, the
   **Testing step**.
7. The **finish-equivalent**.

Done when the card is labelled `ready-to-land`, or Blocked with `Needs you:`.

## Spike

A spike has no worktree and no branch.

1. Load `mattpocock-skills:research` on the card's question. Save its notes
   under `$TMPDIR`, never in the clone.
2. Write the finding and the decision into the card's Investigation and Decision
   sections.
3. Update the cards it affects, but only those in Backlog or Ready. List them in
   the card's Affected cards section. A card further along gets a linked new card
   in Backlog instead.
4. Move the card to Done.

Done when the card is in Done with its decision written.

## Epic in Testing

An epic only reaches Testing with 2 or more child cards; one with a single child is closed by the watcher.

The epic's stories are all Done. This card proves its whole flow. The epic stays in
Testing the whole time: only a real whole-flow failure moves it, and that move is a
fix round.

1. **Creating the worktree**, with the kind `feat`. On a resume, the epic is In
   Progress after a failed run whose Bug cards are now Done: move it back to
   Testing, then carry on from step 2 in its worktree.
2. Write the whole-flow e2e tests and commit them on their own.
3. Go through **Choosing the review**. Load `temper:check` with mode `build`, the
   review plan's fixed point, panel and quality seat, the epic's goal, scope and
   Constraints as the intent, and no baseline. It fixes its own findings; the epic
   doesn't move.
4. Run a live throwaway run of the whole flow, as in the Testing step. Under a
   `No Docker` Constraint on the epic, it takes the direct path. Post its log on
   the epic as a `Live test log` comment.
5. The **finish-equivalent**. If no new tests were needed, there is nothing to
   land: log the run, remove the empty worktree with `ExitWorktree`, stop anything
   still running that you started (`TaskStop`), then move the epic to Done and end.
6. A bug the run finds becomes a Bug card in Ready (`card-create` with `type`
   `bug`, `column` `Ready`, its repro, and the epic as `parent`). Commit what you
   have, move the epic to In Progress (the fix round), and stop anything still
   running that you started (`TaskStop`). Last, link the bug as blocking the epic
   (`card-link`, `type` `blocks`, from the bug to the epic) and end. The watcher
   builds the bug, then picks the epic up again as a resume.

The step that puts the card in its end state (Done, or the blocking link) goes last because the
watcher stops a session 60 s after its card reaches an end state.

Done when the epic is labelled `ready-to-land`, is in Done, or waits on its Bug
cards.

## Initiative (the wrap-up)

Every epic is Done. Nothing here needs a worktree. On a resume, read the existing
`## Wrap-up` and the gap cards already in Backlog, and add only what is missing:
an earlier wrap-up session got part of the way.

1. Write a `## Wrap-up` section into the Initiative's description, keeping the rest:
   what was built, the decisions that matter, and the gaps. Read the cards with
   `cards` to write it. It becomes the body of the project's pull request.
2. Create a Backlog card for each gap, linked to the Initiative as its `parent`.
   Never put one in Ready.
3. End the wrap-up by saying the gaps are waiting in Backlog for the user's "go".
4. Label the Initiative `wrapped`. The watcher then opens the pull request from
   the project branch to the default branch.

Done when the Initiative is labelled `wrapped`.

## Fixing the project PR

An Initiative labelled `wrapped` and resumed with `resume` has an open pull request from its project
branch, the base in the prompt, and the watcher sent it back with a `CI failed:`
log or a `Conflict:` in its latest comments (`card-comments`). The slug is the
project branch without its `project/`.

1. Get into a worktree on the project branch, `.claude/worktrees/<slug>`:
   - **The worktree exists:** call `EnterWorktree` with `path` set to it. If
     `git branch --show-current` there isn't the project branch, move the
     Initiative to Blocked with a `Needs you:` note naming the branch the
     worktree is on, and end. Otherwise `git reset --hard` and `git clean -fd`
     there.
   - **There is no local branch** (`git branch --list <base>` prints nothing): run
     `git worktree add -b <base> .claude/worktrees/<slug> origin/<base>`.
   - **There is one:** run `git worktree add .claude/worktrees/<slug> <base>`.

   After adding one, call `EnterWorktree` with that `path`. Then bring in what
   the watcher pushed: `git merge --ff-only origin/<base>`. Don't fetch: the
   watcher fetches the clone every cycle, so `origin/<base>` is current. If it
   can't fast-forward, move the Initiative to Blocked with a `Needs you:`
   note saying the local and GitHub project branches have diverged, and end.
   Note `HEAD`'s sha: every card on the branch was reviewed before it was merged.
2. Fix it. The send-back is the round, already counted: post
   `card: resume — fixing <CI failure or conflict>`, and no `fixes — round` line.
   - **`CI failed:`:** fix what the log shows, with a committed regression test
     when it shows a real bug.
   - **`Conflict:`:** run `git merge origin/<default branch>`, resolve the
     conflicts in the files the comment names, keeping both sides' intent, and
     commit the merge. If the merge can't be resolved, abort it and move the
     Initiative to Blocked with `Needs you: merge conflict with main in <files>`,
     and end.
3. Go through **Choosing the review**, with `--reviewed` set to the sha you
   noted in step 1. Load `temper:check` with mode `build`, the review plan's
   fixed point, panel and quality seat, the `CI failed:` log or the `Conflict:` as the intent,
   and no baseline. Comment its verdict on the Initiative.
4. Run the gates in a fresh clone, `temper-gates --cwd . --fresh`, as in the
   **finish-equivalent**. A red gate is a fix round: post its `fixes` line, fix
   it and go back to step 3.
5. `card-label` the Initiative `ready-to-land`, post `card: done — ready to land`,
   and end. The watcher pushes the project branch, and its pull request runs CI
   again.

Done when the Initiative is labelled `ready-to-land`, or Blocked with
`Needs you:`.

## Choosing the review

Every `temper:check` in a card goes through this first. It scales the review to
the diff.

1. Run `temper-review-plan --cwd .`, adding:
   - `--whole-branch-reviewed` on every check of a Story or Improvement's
     branch, fix-round re-checks included: its build ended with a whole-branch
     review. A Bug, a Chore and an Epic in Testing never pass it.
   - `--reviewed <sha>` on any check after an earlier one came back clean: a
     Testing finding, a red gate in the finish-equivalent, or a resume after
     `Land failed:`, `CI failed:` or `Conflict:`, in this session or a later
     one. The sha is the latest `Reviewed:` line, from the latest clean-verdict
     comment on the card or from the review record.
2. It prints the **review plan**, four lines: `fixed point: <sha> (<reason>)`,
   `panel: full|light (<reason>)`, `quality: yes|no (<reason>)` and
   `docs only: yes|no (<reason>)`. Load
   `temper:check` with that fixed point, that **Panel** and that quality seat, plus
   the mode, intent and baseline the pipeline's step names. Tell `check` that the
   spec's Constraints and Out of scope are binding, so a breach is blocking under
   the Spec seat, and give it the welcome extras as not to be flagged.
3. Add one Decisions line: the fixed point, panel and quality seat chosen, with
   their three reasons.
4. Comment `check`'s verdict on the card. A clean verdict's comment ends with the
   line `Reviewed: <full sha of HEAD>`.

When the fixed point's reason says `--reviewed` was not a commit or not an
ancestor of `HEAD`, the tool has fallen back to the merge-base and the whole
branch is checked, as before.

When the fixed point came from `--reviewed`, the intent is the finding being
fixed (the Testing finding, the red gate's output, the `Land failed:` reason,
the `CI failed:` log or the `Conflict:` and its resolution), not the spec: tell
`check` the commits up to the fixed point were already reviewed clean against
the spec (a Bug's repro). When it fell back to
the merge-base, the intent stays the spec or repro the pipeline's step names.

Done when `temper:check` is loaded with the review plan's fixed point, panel and
quality seat.

## The Testing step

The card stays In Progress for this step.

1. Run the e2e suite.
2. Without a `No Docker` Constraint:
   1. `docker compose up -d --build`.
   2. Use the service as a user would, from a container on the compose network: run
      `docker compose run --rm` with a curl or test image (the `e2e` service, or a
      throwaway one) and reach the app by its service name, such as `http://app:80`.
      Never from the host's `localhost`. Exercise every acceptance criterion, then
      try to break it: bad input, repeats, edge cases.
   3. `docker compose down -v`.
3. With a `No Docker` Constraint on the card (an epic included), use the direct
   path instead: build the program and run it as a user would (the CLI invoked with
   real arguments and files) in a throwaway folder under `$TMPDIR`. Exercise every
   acceptance criterion, then try to break it as above, and remove the folder when
   done.
4. Post the log as a comment that starts `Live test log`. The throwaway scripts are
   discarded; the log is kept.
5. Any finding is a fix round: post its `fixes` line, then fix it with a
   committed regression test, and go back through **Choosing the review**, with
   `--reviewed` set to the latest `Reviewed:` sha, then `temper:check` and this
   step.

Done when the live run passed and its log is on the card.

## The finish-equivalent

This replaces `temper:finish`. The watcher pushes the branch and opens the pull
request after you end.

1. If `git ls-files .scratch/<slug>` lists anything, `git rm -r .scratch/<slug>`
   and commit, following the Commits field. Then `rm -rf .scratch/<slug>` for
   anything left untracked.
2. Run the gates again, in a fresh clone of the branch, as the watcher's land will:
   `temper-gates --cwd . --fresh`. It clones the committed `HEAD` into
   `$TMPDIR` and runs the committed `Gates:` line there, so nothing installed or
   built only in this worktree (`node_modules`, a build folder) can make a gate
   pass. Commit everything first: it refuses uncommitted changes. A card that
   changes the `Gates:` line proves the new line passes here. A red gate is a fix
   round: post its `fixes` line, fix it, and go back through **Choosing the
   review**, with `--reviewed` set to the latest `Reviewed:` sha, then
   `temper:check`.
3. Write the card's `## Review record` section:
   - what changed, in at most four bullets;
   - why;
   - the decisions and rulings;
   - how it was checked: the gates, each review seat's outcome, and the live test
     log; when the log is too long for the record, its summary and a pointer to
     the card comment that holds it in full;
   - what wasn't checked;
   - the branch name;
   - the line `Reviewed: <sha>`, copied from the latest clean check's verdict
     comment.
4. `card-label` the card `ready-to-land`, leaving it in its column: In Progress,
   or Testing for an epic.
5. Post `card: done — ready to land`, then end.

Done when the card is labelled `ready-to-land` with its review record written.

## The Definition of Done for a Story

A Story is ready to land only when all of these hold:

- every task on the card is done and ticked with its commit;
- every acceptance criterion is proven by an integration or e2e test, linked on the
  card;
- the live run passed, run from a container on the compose network, or, under a
  `No Docker` Constraint, against the built program in a throwaway folder under
  `$TMPDIR`, with its log on the card;
- `check` is clean, with every finding fixed or answered, the tests reviewed too,
  on the review **Choosing the review** picked;
- changed-line coverage is at least 90%, measured with the project's own coverage
  tool and stated on the card;
- no skipped or flaky tests;
- the size rule is met: about 400 hand-written lines, never over 2,000;
- the review record holds what, why, the decisions and the test results;
- every `Gates:` command is green in a fresh clone of the branch
  (`temper-gates --cwd . --fresh`), not only in the worktree. The watcher runs
  them again when it lands the card. A card that changes the `Gates:` line separates its
  commands with `; ` (a semicolon and a space), never commas or `&&`, as in
  `- Gates: npm ci; npm run build; npm test`: temper splits
  the line on exactly that. The land runs the default branch's line and the
  card's, and lands only if both pass.

## The testing standard

| Layer | What it proves | When |
|---|---|---|
| Unit | one piece of logic | every task, test-first |
| Integration | pieces together, with real dependencies and only third parties mocked | at least one per acceptance criterion |
| E2E | the user flow, scripted | every story with a UI, API or CLI; the whole flow per epic |
| Live throwaway | the shipped program works for a real user | every story before it lands, and the whole flow per epic |

The live throwaway's scripts are discarded and its log is kept on the card. A
project that runs a service or needs one to run against has a working `docker
compose` setup. There, integration, e2e and live runs that hit the running service
do it from a container on the compose network (`docker compose run --rm e2e`,
against the app's service name), never from the host's `localhost`: with no host
port, two stacks never clash over one, and parallel runs will rely on that. Under
a `No Docker` Constraint, integration, e2e and live runs call the built program
directly.
