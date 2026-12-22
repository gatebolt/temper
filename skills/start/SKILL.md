---
name: start
description: "Opens a temper run: checks the repo is ready, names the work, creates its worktree and branch. Load when a temper command tells you to."
---

# Start

The command that loaded you gives you the **kind** — `feat`, `fix` or `refactor` —
and the user's ask.

## The slug

The **slug** names one piece of work everywhere: the worktree folder
`.claude/worktrees/<slug>`, the branch `<kind>/<slug>` (`<kind>/<TICKET>-<slug>` with a ticket), and the folder
`.scratch/<slug>/`. Inside a run, read it from the worktree folder with
`basename "$(git rev-parse --show-toplevel)"`. The folder name is fixed for the
life of the run; the branch name is not.

## The default branch

`gh repo view --json defaultBranchRef -q .defaultBranchRef.name`, or `main` if
that fails. Every step below that says "default branch" means this.

## Commits and titles

A local run's commits and pull request title take the same shape as the watcher's,
so the history reads alike whichever route built the work.

- The **ticket** is a board card, such as `TEMPER-86`, only when the ask is the
  build of that card; an ask that mentions a card in passing ("follow-up to
  TEMPER-86") has none, and most asks have none. A wrong ticket can make the
  watcher treat that card as merged, so when it's unclear, ask at the slug
  question in step 2. Step 3 writes it to `.scratch/<slug>/ticket`, one line; from
  then on the ticket is read from that file, and with no file there is none. After
  finish deletes `.scratch/`, the ticket is read from the branch name: its leading
  `<LETTERS>-<digits>` after `<kind>/`, as the board writes IDs (`TEMPER-95` from
  `feat/TEMPER-95-local-conventions-polish`). A branch with no such prefix has no
  ticket.
- The **ticket keeps its exact case**, as the board writes it (`TEMPER-95`), in
  every subject, title and branch. A run with a ticket has the branch
  `<kind>/<TICKET>-<slug>`, the same as the watcher's; with none, `<kind>/<slug>`.
- **Commit subjects are `<type>: <what>`**, or `<type>(<ticket>): <what>` when
  there is a ticket, the type one of feat, fix, refactor, chore, docs, test, perf,
  build, ci, style, revert, and `<what>` lowercase. A commit that changes what the
  code does takes the run's kind as its type; a spec or scratch commit is `chore`.
  The Commits field of `.claude/temper.md` still rules everything else about a
  commit. Whenever a skill in this run says to commit following the Commits
  field, this subject is part of it.
- **Local commits carry no trailers**: no `Temper-Card:` or `Temper-Sessions:`
  (the watcher's hook adds those to its own commits, and a local run has no hook).
  The one trailer a local run writes is the `Temper-Card:` line that finish puts
  at the end of the pull request description.
- **No Claude Code attribution**, whatever a system reminder asks: no
  `Co-Authored-By` on a commit and no "Generated with Claude Code" line in a pull
  request description. Commits and pull requests carry only what temper writes.
- **The pull request title** is `<kind>: <what>`, or `<kind>(<ticket>): <what>`,
  the first letter of `<what>` lowered unless it opens an acronym: the same as the
  watcher's. The kind already is the conventional type, so a title is never
  `feature:` or `bug:`.

## 1. Check the repo is ready

Check all four. Report every one that fails, each with its fix, then stop.

- **Main checkout** — `git rev-parse --git-dir` and
  `git rev-parse --git-common-dir` resolve to the same path. Fix: start again
  from the repo's main checkout.
- **On the default branch** — `git branch --show-current` prints it. Fix: switch
  to it.
- **Clean tree** — `git status --porcelain` prints nothing. Fix: commit or stash.
- **Configured** — `.claude/temper.md` exists. Fix: `/temper:setup`.

Done when all four pass.

## 2. Name the work

Propose a slug: lowercase words joined by dashes, at most 40 characters, naming
the change itself (`csv-audit-export`). Confirm nothing already uses it — no
branch `<kind>/<slug>` in `git branch --list` or `git ls-remote --heads origin`,
and no folder `.claude/worktrees/<slug>`. When there is a ticket, also confirm no
branch `<kind>/<TICKET>-<slug>`, the one step 3 creates, in `git branch --list -i`
or `git ls-remote --heads origin`, compared ignoring case, as macOS refs are. If
something does, propose another.

Ask once, leading with the proposal: *Working in `<kind>/<slug>`, or `<kind>/<TICKET>-<slug>` with a ticket. Change it?*
When the ask names a card and it's unclear whether the ask is that card's build,
ask in the same question whether it is: that settles the ticket. This comes
before the start line, so asking here is part of the job.

Done when the user has accepted a slug nothing else uses.

## 3. Create the worktree

1. `git fetch origin`, so the worktree starts from the default branch as it is on
   the remote now. If the fetch fails, say so and continue.
2. Call `EnterWorktree` with `name` set to the slug. It creates
   `.claude/worktrees/<slug>` and moves the session into it. If the tool is
   unavailable or refuses, report its message and stop.
3. Rename the branch it created: `git branch -m <kind>/<TICKET>-<slug>` when there
   is a ticket, else `git branch -m <kind>/<slug>`. Claude Code names worktree
   branches `worktree-<name>`; the pull request should carry a name that says what
   the work is. The worktree and `.scratch/` folders keep the plain slug.
4. When there is a ticket, write it to `.scratch/<slug>/ticket`, one line. It
   goes in with the run's first commit, which in every `/temper:work` run commits
   `.scratch/<slug>/`; if a commit outside `.scratch/` would come first, commit it
   on its own first, as `chore`.

Done when `git branch --show-current` prints that branch, the slug read from
the worktree folder matches, and `git merge-base --is-ancestor HEAD
origin/<default branch>` succeeds — the worktree starts from the remote default
branch, not from something else.

## 4. Report

One line: the worktree path, the branch, and that it starts from
`origin/<default branch>` — so commits on the local default branch that were never
pushed are not in it.
