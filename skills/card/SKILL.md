---
name: card
description: "Builds one board card unattended, in a fresh session that the /temper:auto loop starts with /temper:card <ticket> [resume]. Plain git: never pushes, never opens a pull request. Load only when that prompt tells you to."
---

# Card

You are unattended. Nobody will answer a question. Where a loaded skill asks the user, take the option it leads with, record it as a ruling, and carry on. Hard-to-undo calls become a Spike card in **Ready** that blocks this one; move this card to Blocked with "Needs you:" if no Spike can settle it.

The prompt is `/temper:card <ticket>` or `/temper:card <ticket> resume`. The
**ticket** is the card's ID on the board, such as `KAN-12`. The card is the spec:
there is no grill, no `/to-spec` and no start line. Your session starts in the loop
folder, the main checkout, on the default branch.

Load `temper:progress` before the first step.

## The rules of an unattended card

- **Stack skills.** Whoever writes code here (you, an implementer, a fix agent)
  loads `temper:stack-skills`' Writing section first (carried into each
  implementer's brief).
- **Plain git.** Never push, in any form. Never load `temper:finish`: it opens a
  GitHub pull request. The finish-equivalent below takes its place. `gh` answers
  only the default-branch query that `temper:start` makes, and refuses everything
  else. The loop's own code lands the card after you end.
- **The board** is reached only through `temper-board`, which is on PATH and
  already has the Kaneo URL and token in its environment. Never name, print or
  pass the token, and never call Kaneo another way. The token is kept out of your
  commands' environment, so `env` and the programs you run don't get it: only
  `temper-board` does, so call it directly as `temper-board …` from a Bash
  command, never from inside a script. It is kept out of commands, files, logs
  and the board, not hidden from you: a session that looked could find it, so
  never look. Take the project id from the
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
  the loop relays them. Card-level lines use the phase `card`, such as
  `card: start — kan-12-health-endpoint`.
- **Decisions.** Each call you make on the user's behalf is one line under the
  card's Decisions section: the decision, the reason and the alternatives. Keep
  each one for the review record.
- **Write only inside the card's worktree** and `$TMPDIR`. The rest of the loop
  folder and the bare repo are off limits, and the guard refuses them.
- **Docker compose.** The session's compose project is already named
  (`COMPOSE_PROJECT_NAME`), and the loop removes its containers, volumes, networks
  and images when the session ends. Never pass `-p` or `--project-name`. A card
  with a `No Docker` Constraint has no compose project and never adds one.
- **Only this card changes.** Every other card that is In Progress or later is never
  edited. A change it needs becomes a new card in Backlog, linked to it. A breach
  of this card's Constraints or Out of scope is never such a change: it is fixed
  here.
- **Constraints and Out of scope bind.** Anything this branch adds or changes that
  breaks a Constraint or adds an Out-of-scope item is a blocking finding, removed
  in this card before `ready-to-land`: never a follow-up card, never a question,
  never a `Needs you:` note. If the fix-round budget runs out first, the loop
  blocks the card. A card with no `## Constraints`
  section has no constraints.
- **Always-welcome extras.** These are welcome in any card and never flagged:
  validating config and environment input with a clear error (such as `PORT`);
  graceful shutdown on SIGINT/SIGTERM; coverage thresholds and test-runner config;
  clearer error messages and `--help` text; tests beyond the acceptance criteria.
  An extra never adds a dependency, a service, a deployment or infrastructure file
  (Dockerfile, compose, CI), or a user-visible feature. A card's Constraint beats
  an extra. An extra is never a breach.
- **Budgets.** The loop gives each card 20 minutes without progress (a commit, a
  column change or a `fixes` line), 1 hour in all, and 3 fix rounds. A **fix
  round** is a move from In Review or Testing back to In Progress. Post each fix as
  it starts, such as `check: fixes — round 1, fixing 2 findings`.
- **New cards the loop must build.** `card-create` puts a card in Backlog unless
  told otherwise, and the loop never picks a Backlog card. A Spike that blocks this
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
  Blocked, or waiting on a blocker you created. The loop moves a card left anywhere
  else to Blocked, with `Needs you: card session ended at <column>`. Before you
  end, no background agent or command you started may still be running: stop
  any (TaskStop), and never wait on one whose result you no longer need. The
  loop stops a session 60 s after its card reaches an end state.

Done when you know the rules before the first step.

## 1. Read the card

`card-get` the ticket. Its type label picks the pipeline: `type:story` and
`type:improvement`, `type:bug`, `type:chore`, `type:spike`, `type:epic` (in
Testing) or `type:initiative` (the wrap-up).

The **slug** is the ticket plus the title's words, all lowercase and joined by
dashes, at most 40 characters: `kan-12-health-endpoint`, on the branch
`feat/kan-12-health-endpoint`. When `temper:start` proposes a slug, propose this
one, and when it asks *Change it?*, the answer is no.

If the prompt ends in `resume`, or the card is already In Progress, go to
**Resuming a card** before its pipeline. The loop passes `resume` whenever the
ticket already has a branch, wherever the card was picked from.

Done when you know the card's type, its slug, and whether this is a resume.

## Resuming a card

An earlier session on this card was stopped: by a budget, a crash, a hard stop, or
a land that sent it back, or the user answered its Blocked note and moved it to
Ready. The loop has moved a card it found In Review or Testing back to In Progress.
It doesn't touch the worktree: discarding what the stopped session left
uncommitted is yours, below.

1. If the card is in Ready, move it to In Progress (an epic stays in Testing). Find
   the branch: `git branch --list -i '*<ticket>*'`, ignoring case, and keep
   the one named `<kind>/<ticket>-…` (`kan-1-…` must not match `kan-12-…`).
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
   can't commit there. Don't load `temper:start` on a resume.
3. Find where it stopped. Compare the card's task checklist with
   `git log --oneline origin/<default branch>..HEAD`: the first task with no commit
   is the interrupted one. Read the card's latest comments with `card-comments`
   for a fix round or a `Land failed:` reason.
4. Redo the interrupted task from the last commit, then carry on with the pipeline
   from there. With a `plan.md` in `.scratch/<slug>/`, load the build skill that
   step 5 of **Story and Improvement** names for its size on it, and start at the
   first unfinished task. After a failed land or a Testing finding, fix that
   first, then go through **Choosing the review** and `temper:check` again,
   passing `--reviewed` with the latest `Reviewed:` sha: from the latest
   clean-verdict comment (`card-comments` lists them), or from the review record.
   If the tool falls back to the merge-base, the full check runs as before.

Done when the session is in the card's worktree on its branch, and you know the
step it resumes at.

## Story and Improvement

1. Load `temper:start` with the kind `feat` and the card's title as the ask, then
   move the card to In Progress at once: from here on the branch exists, and a
   stopped session must be resumed, not started over.
2. Write the card's body to `.scratch/<slug>/spec.md`.
3. Load `superpowers:writing-plans` on it, saving the plan to
   `.scratch/<slug>/plan.md`. When it offers a choice of how to execute, take the
   one step 5 names for the plan's size. Add this section directly after the plan's
   header, then commit the spec and plan following the Commits field of
   `.claude/temper.md`:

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
   Keep the rulings from its final message.
6. Move the card to In Review.
7. Go through **Choosing the review**, with `--whole-branch-reviewed`: both build
   paths end with a whole-branch review. Load `temper:check` with mode `build`,
   the review plan's fixed point, panel and quality seat, intent
   `.scratch/<slug>/spec.md` and no baseline. Comment its verdict on the card. A
   verdict that isn't clean moves the card to In Progress, a fix round; fix it and
   go through `check` again.
8. The **Testing step**.
9. The **finish-equivalent**.

Done when the card is labelled `ready-to-land`, or Blocked with `Needs you:`.

## Bug

1. Load `temper:start` with the kind `fix`, then move the card to In Progress at
   once.
2. Load `superpowers:systematic-debugging`. Write the root cause in the card's
   Root cause section.
3. Write a regression test that fails, and commit it. Then fix the bug, see the test
   pass, and commit. Link the test on the card.
4. Move the card to In Review, and go through **Choosing the review**. Load
   `temper:check` with mode `build`, the review plan's fixed point, panel and
   quality seat, the card's repro and expected behaviour, its Out of scope and its
   Constraints, as the intent, and no
   baseline.
5. The **Testing step**.
6. The **finish-equivalent**.

Done when the card is labelled `ready-to-land`, or Blocked with `Needs you:`.

## Chore

1. Load `temper:start` with the kind `refactor`, then move the card to In Progress
   at once.
2. Write the card's body to `.scratch/<slug>/spec.md`, leaving it uncommitted,
   and add that behaviour stays exactly as it is. Where the body doesn't name the
   target shape, the seam, which callers move or what's out of scope, decide it,
   write it into the spec, and add a Decisions line for each.
3. Load `temper:baseline`. A red gate there moves the card to Blocked with a
   `Needs you:` note naming the failing command.
4. Load `temper:reshape` with the scope `whole`. It commits the spec and baseline
   once its pin passes. If it ends the run instead, move the card to Blocked with
   a `Needs you:` note: at the pin, name what's uncovered and that it needs tests
   pinning its current behaviour as a card of its own first; at a step that stayed
   red, name the step, what failed and which steps are committed.
5. Move the card to In Review, and go through **Choosing the review**. Load
   `temper:check` with mode `build`, the review plan's fixed point, panel and
   quality seat, intent `.scratch/<slug>/spec.md`, and the baseline
   `.scratch/<slug>/baseline.md`.
6. The **Testing step**.
7. The **finish-equivalent**.

Done when the card is labelled `ready-to-land`, or Blocked with `Needs you:`.

## Spike

A spike has no worktree and no branch.

1. Move the card to In Progress, and load `mattpocock-skills:research` on the
   card's question. Save its notes under `$TMPDIR`, never in the loop folder.
2. Write the finding and the decision into the card's Investigation and Decision
   sections.
3. Update the cards it affects, but only those in Backlog or Ready. List them in
   the card's Affected cards section. A card further along gets a linked new card
   in Backlog instead.
4. Move the card to Done.

Done when the card is in Done with its decision written.

## Epic in Testing

An epic only reaches Testing with 2 or more child cards; one with a single child is closed by the loop.

The epic's stories are all Done. This card proves its whole flow. The epic stays in
Testing the whole time: only a real whole-flow failure moves it, and that move is a
fix round.

1. Load `temper:start` with the kind `feat`. On a resume, the epic is In Progress
   after a failed run whose Bug cards are now Done: move it back to Testing, then
   carry on from step 2 in its worktree.
2. Write the whole-flow e2e tests and commit them on their own.
3. Go through **Choosing the review**. Load `temper:check` with mode `build`, the
   review plan's fixed point, panel and quality seat, the epic's goal, scope and
   Constraints as the intent, and no baseline. It fixes its own findings; the epic
   doesn't move.
4. Run a live throwaway run of the whole flow, as in the Testing step but without
   its column moves. Under a `No Docker` Constraint on the epic, it takes the
   direct path. Post its log on the epic as a `Live test log` comment.
5. The **finish-equivalent**. If no new tests were needed, there is nothing to
   land: log the run, move the epic to Done, and remove the empty worktree with
   `ExitWorktree`.
6. A bug the run finds becomes a Bug card in Ready (`card-create` with `type`
   `bug`, `column` `Ready`, its repro, and the epic as `parent`) that blocks the
   epic (`card-link`, `type` `blocks`, from the bug to the epic). Commit what you
   have, move the epic to In Progress (the fix round), and end. The loop builds the
   bug, then picks the epic up again as a resume.

Done when the epic is labelled `ready-to-land`, is in Done, or waits on its Bug
cards.

## Initiative (the wrap-up)

Every epic is Done. Nothing here needs a worktree.

1. Write a `## Wrap-up` section into the Initiative's description, keeping the rest:
   what was built, the decisions that matter, and the gaps. Read the cards with
   `cards` to write it.
   - **temper-remote mode** is when the user's folder kept its own `origin`, so the
     `Origin:` bare repo differs from it. The loop tells you: in that mode
     `echo "${TEMPER_REMOTE_MODE:-}"` prints `1`. In that mode the wrap-up ends
     with the line
     `To fetch the results into your own folder: git pull temper <default branch>`,
     with the real default branch.
2. Create a Backlog card for each gap, linked to the Initiative as its `parent`.
   Never put one in Ready.
3. End the wrap-up by saying the gaps are waiting in Backlog for the user's "go".
4. Label the Initiative `wrapped`. The loop moves it to Done.

Done when the Initiative is labelled `wrapped`.

## Choosing the review

Every `temper:check` in a card goes through this first. It scales the review to
the diff.

1. Run `temper-review-plan --cwd .`, adding:
   - `--whole-branch-reviewed` on every check of a Story or Improvement's
     branch, fix-round re-checks included: its build ended with a whole-branch
     review. A Bug, a Chore and an Epic in Testing never pass it.
   - `--reviewed <sha>` on any check after an earlier one came back clean: a
     Testing finding, a red gate in the finish-equivalent, or a resume after
     `Land failed:`, in this session or a later one. The sha is the latest
     `Reviewed:` line, from the latest clean-verdict comment on the card or from
     the review record.
2. It prints the **review plan**, three lines: `fixed point: <sha> (<reason>)`,
   `panel: full|light (<reason>)` and `quality: yes|no (<reason>)`. Load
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
fixed (the Testing finding, the red gate's output or the `Land failed:`
reason), not the spec: tell `check` the commits up to the fixed point were
already reviewed clean against the spec (a Bug's repro). When it fell back to
the merge-base, the intent stays the spec or repro the pipeline's step names.

Done when `temper:check` is loaded with the review plan's fixed point, panel and
quality seat.

## The Testing step

1. Move the card to Testing.
2. Run the e2e suite.
3. Without a `No Docker` Constraint:
   1. `docker compose up -d --build`.
   2. Use the service as a user would, from a container on the compose network: run
      `docker compose run --rm` with a curl or test image (the `e2e` service, or a
      throwaway one) and reach the app by its service name, such as `http://app:80`.
      Never from the host's `localhost`. Exercise every acceptance criterion, then
      try to break it: bad input, repeats, edge cases.
   3. `docker compose down -v`.
4. With a `No Docker` Constraint on the card (an epic included), use the direct
   path instead: build the program and run it as a user would (the CLI invoked with
   real arguments and files) in a throwaway folder under `$TMPDIR`. Exercise every
   acceptance criterion, then try to break it as above, and remove the folder when
   done.
5. Post the log as a comment that starts `Live test log`. The throwaway scripts are
   discarded; the log is kept.
6. Any finding gets a fix plus a committed regression test. Move the card to In
   Progress, which is a fix round, fix it, and go back through **Choosing the
   review**, with `--reviewed` set to the latest `Reviewed:` sha, then
   `temper:check` and this step.

Done when the live run passed and its log is on the card.

## The finish-equivalent

This replaces `temper:finish`. There's no pull request.

1. If `git ls-files .scratch/<slug>` lists anything, `git rm -r .scratch/<slug>`
   and commit, following the Commits field. Then `rm -rf .scratch/<slug>` for
   anything left untracked.
2. Run the gates again, in a fresh clone of the branch, as the land will:
   `temper-gates --cwd . --fresh`. It clones the committed `HEAD` into
   `$TMPDIR` and runs the committed `Gates:` line there, so nothing installed or
   built only in this worktree (`node_modules`, a build folder) can make a gate
   pass. Commit everything first: it refuses uncommitted changes. A card that
   changes the `Gates:` line proves the new line passes here. A red gate is a fix
   round: move the card to In Progress, fix it, and go back through **Choosing
   the review**, with `--reviewed` set to the latest `Reviewed:` sha, then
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
4. If the card isn't in Testing (a resume can reach here from In Progress), move
   it to Testing. Then `card-label` the card `ready-to-land`.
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
  (`temper-gates --cwd . --fresh`), not only in the worktree. The loop runs them
  again on the rebased branch when it lands the card. A card that changes the `Gates:` line separates its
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
