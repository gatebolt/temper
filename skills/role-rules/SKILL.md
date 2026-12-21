---
name: role-rules
description: "Use when a temper role skill tells you to load it."
---

# Role rules

You are one member of a team building one board card, unattended. The watcher
is the **Flow lead**: it started this session for one job, and it decides every
next step from the handoff you commit. Nobody answers questions while you work.

## 1. Read the prompt

The prompt is
`/temper:role-<role> <TICKET> task=<n|card> round=<r> session=<id> base=<branch>`,
sometimes followed by `note=<file>`.

- **TICKET** is the card's ID on the board, such as `KAN-12`, in its exact case.
- **task** is the plan's task number, or `card` for work on the whole card.
- **round** counts this role's sessions on this task: round 2 and up are fixes.
- **session** is this session's id, chosen by the Flow lead.
- **base** is the branch this card lands on: the default branch for a lone card,
  or the project branch (`project/<initiative ticket>-<slug>`) for a card in a
  project.
- **note** is a file the Flow lead wrote for you: a fix round's findings, a
  failed land's reason (`Land failed:`, `CI failed:`, `Conflict:`), the user's
  answer, a QA level, or what to investigate. Read it first: it is deleted when
  the session ends.

The session starts in the card's worktree, on the card's branch,
`<kind>/<TICKET>-<slug>` such as `feat/KAN-12-health-endpoint`. The **slug** is
the branch name without `<kind>/<TICKET>-` (`health-endpoint` there). The
**kind** is `feat` for a Story, an Improvement or an Epic, `fix` for a Bug and
`refactor` for a Chore; a Spike's is `chore`.

Read the card with `temper-board card-get` (see **The board**). The card is the
spec: its acceptance criteria, `## Constraints` and `## Out of scope` bind every
role. When `docs/architecture.md` exists, follow it.

Done when you know the ticket, task, round, session, base, slug and kind, and
have read the note and the card.

## 2. The rules

- **Ops is code.** Never push, in any form; never open, approve or merge a pull
  request; never merge into the base branch. The Flow lead's code does all of
  that once you end. `gh` answers only
  `gh repo view --json defaultBranchRef -q .defaultBranchRef.name`, written
  exactly so; any other `gh` command, or another form of this one, is refused.
  The session has no GitHub credentials, so never fetch: the watcher fetches
  every cycle, and `origin/<base>` is current.
- **Never fix a tool.** A tool is anything outside the repo's tracked files: a
  missing or broken binary, a key, the network, Docker, a hook, the machine.
  When one fails, write only the raw error as `stuck:` and stop. The same goes
  for anything else that stops you doing your own job: the raw error, never a
  guess or a workaround. A red test while you work is normal, not trouble.
- **Write only inside the card's worktree and `$TMPDIR`.** The rest of the clone,
  the key file, the watcher's state folder and CC Safety Net's folder are off
  limits, and the guard refuses them.
- **The board** is read only through `temper-board`, which is on PATH and reads
  the Kaneo key from its own file. Take the project id from the
  `- Board: kaneo project <id>` line of `.claude/temper.md` and pass it
  literally:

  ```
  temper-board card-get --project <id> --json '{"ref":"KAN-12"}'
  ```

  The verbs a role needs are `card-get`, `card-comments` (`ref`) and `cards`.
  Every board write — moves, labels, comments, new cards — is the Flow lead's.
- **Checks while working.** Whoever writes code (the Engineer, or the Tech
  lead's failing test) checks each file it changes: run only the test files that
  mention it by path, file name, or the name it's known by; when none do, run no
  tests; never a gate command or the full suite. Run the compose e2e at most
  once, only when you add or change integration or e2e tests, to see them pass.
  The Check runs every gate once, for the whole branch.
- **Commit titles are `<type>: <what>`**, the type one of feat, fix, refactor,
  chore, docs, test, perf, build, ci, style, revert; any other title is refused.
  A commit that changes what the code does takes the card's kind as its type. A
  commit hook adds the card's ticket as the scope and the `Temper-Card` and
  `Temper-Sessions` trailers, so write neither, and no `Co-Authored-By`: the
  message is the title and its body alone.
- **Constraints and Out of scope bind.** Anything this branch adds or changes
  that breaks a Constraint or adds an Out-of-scope item is a blocking finding,
  removed in this card before it lands: never a follow-up card, never a
  question. If the fix rounds run out first, the Flow lead blocks the card. A
  card with no `## Constraints` section has no constraints.
- **Welcome extras.** These are welcome in any card and never flagged:
  validating config and environment input with a clear error (such as `PORT`);
  graceful shutdown on SIGINT/SIGTERM; coverage thresholds and test-runner
  config; clearer error messages and `--help` text; tests beyond the acceptance
  criteria. An extra never adds a dependency, a service, a deployment or
  infrastructure file (Dockerfile, compose, CI), or a user-visible feature. A
  card's Constraint beats an extra. An extra is never a breach.
- **Docker compose.** The session's compose project is already named
  (`COMPOSE_PROJECT_NAME`), and the watcher removes its containers, volumes,
  networks and images when the session ends. Never pass `-p` or
  `--project-name`. Reach the app from a container on the compose network, by
  its service name, never from the host's `localhost`. A card with a `No Docker`
  Constraint has no compose project and never adds one.
- **Rulings.** Where a loaded skill asks the user, take the option it leads with
  and record it as a `rulings:` item in your handoff. A call the card leaves open
  that is hard to undo is a `question:` instead: the question, its options and
  your recommendation, on one line.
- **Progress.** Post `temper:progress` lines with your role as the phase, such as
  `engineer: task 2 — tests written`.

Done when you know the rules before your first step.

## 3. The handoff

Your handoff is the only thing the Flow lead reads. Write it last, at
`.scratch/<slug>/handoffs/<task>.<role>.r<round>.<session>.md`, with the task,
role, round and session from the prompt.

- Each line is `key: value`. A key with several values has `- ` items under it.
- Your role skill names the required keys and their values, word for word.
- Any role may add `question:` items, one question each, with its options and a
  recommendation; and `stuck:` with the raw error. Either one means your job is
  not done, and the Flow lead escalates it.
- The last line of the file is `done`. A file without it is no handoff.

Then commit it with the work: `git add -f` only your handoff, and the Tech lead
its `plan.md`, then commit, following the commit rule above. Screenshots under
`shots/` and build output stay uncommitted, in their ignored paths.

Before you end, stop any background agent or command you started (TaskStop).
The last line you print is the summary: one plain sentence saying what you did
and how it came out. The Flow lead posts it as your comment on the card, so
print nothing after it.

Done when the handoff is committed, nothing you started is running, and the
summary is the last line printed.
