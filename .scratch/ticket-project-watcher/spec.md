# TEMPER-23: /temper:ticket, /temper:project and one watcher that builds everything

## Problem Statement

`/temper:auto` does two jobs in one terminal session: it grills an ask onto a Kaneo board, then runs a loop that builds the cards. The loop lives only as long as that terminal, builds one project at a time, and lands work on a local bare repo in "plain-git" mode, so nothing reaches GitHub and nobody can review a pull request. There is no way to file a single small piece of work without the full Initiative grill. And the guard that keeps unattended card sessions safe is a 650-line hand-written shell parser that re-implements protections an existing, maintained tool already provides.

As the user, I want to describe work, whether one ticket or a whole project, and walk away. An always-on builder on my dev VM should turn the board's Ready cards into GitHub pull requests that I review and merge myself.

## Solution

Work is created and work is built in separate places.

- **Creating work (grill only, never builds).** `/temper:ticket` grills an ask and writes one card in Backlog, optionally moving it to Ready at once. `/temper:project` (today's `/temper:auto`, renamed, no alias, with its loop removed) grills an ask into an Initiative tree, and its "go" puts the tree in Ready. Both grills ask every open question at once: numbered, each with a recommended answer, answered by number, with any skipped number taking the recommendation. Both need `/temper:setup` to have linked the repo to its Kaneo project and recorded its GitHub address. Otherwise they stop and say so.
- **Building work (the watcher, the only builder).** `temper-watch` runs always on, as a systemd user service on the dev VM. It polls every linked board's Ready column, builds one card at a time in its own clone of the repo from GitHub, and turns tickets into pull requests to main. For projects, it squash-merges each card into a project branch and opens one pull request when the project is finished. It keeps open pull requests up to date, waits on CI, attempts a fix once or twice on a red run, and moves cards as GitHub changes: open PR to In Review, merged to Done, closed unmerged to Backlog. Merging to main is always done by hand.
- **GitHub only.** The plain-git mode is removed: the local bare repo, `TEMPER_ORIGIN`, `unshare`/`verify`, the `gh` shim, and the guard's local-path checks.
- **Guardrails.** Card sessions are protected by CC Safety Net (MIT, github.com/kenryu42/cc-safety-net) for destructive commands and secret reads. temper's own guard shrinks to temper-only rules, split by command family. This is not a sandbox.

## User Stories

### Setup and linking

1. As a user, I want `/temper:setup` to link my repo to a Kaneo project, so that the watcher and the grill commands know which board belongs to which repo.
2. As a user, I want `/temper:setup` to record my repo's GitHub address (`owner/repo`), so that the watcher can clone it and open pull requests against it.
3. As a user, I want `/temper:setup` to write a `Board: kaneo project <id>` line and a `GitHub: <owner>/<repo>` line into `.claude/temper.md`, so that the repo carries its own link.
4. As a user, I want `/temper:setup` to put the same `GitHub:` line in the Kaneo project's description, so that the watcher finds linked boards from Kaneo alone, with no local registry.
5. As a user, I want `/temper:setup` to let me pick an existing Kaneo project or create a new one, with the same key rules as today, so that linking works for new and existing boards.
6. As a user, I want `/temper:setup` to add the temper columns and labels a linked project lacks, without renaming, reordering or deleting anything, so that my existing board stays intact.
7. As a user, I want `/temper:setup` to refuse a project already linked to a different GitHub repo, so that two repos never share one board.
8. As a user, I want `/temper:ticket` and `/temper:project` to stop with a clear message naming `/temper:setup` when the `Board:` or `GitHub:` line is missing, so that I never grill onto an unlinked board.
9. As a user, I want `/temper:ticket` and `/temper:project` only to read the link, never to create or change it, so that linking happens in exactly one place.
10. As a user with an old plain-git setup, I want to re-run `/temper:setup` to move to the new link lines, so that no migration code is needed.

### The Kaneo key

11. As a user, I want the Kaneo URL and API key kept in one file, `~/.config/temper/kaneo`, so that the watcher, setup, ticket and project all use the same credentials without environment variables.
12. As a user, I want anything that reads the key file to refuse it when its mode is looser than 0600, so that a world- or group-readable key is never used.
13. As a user, I want the refusal to say which file, its current mode and the `chmod 600` that fixes it, so that I can fix it in one step.
14. As a user, I want card sessions blocked from reading the key file, so that an unattended session never reads the key directly.
15. As a user, I want the key kept out of commands, logs, events, cards and comments, as today, so that it never leaks onto the board or into a log.

### /temper:ticket

16. As a user, I want `/temper:ticket "<ask>"` to grill me about one piece of work, so that a small change doesn't need a whole project.
17. As a user, I want the grill to ask every open question at once, numbered, each with a recommended answer, so that I can answer in one reply.
18. As a user, I want to answer by number, with any number I skip taking its recommendation, so that I only have to type what I disagree with.
19. As a user, I want further rounds when my answers open new questions, so that nothing is silently assumed.
20. As a user, I want the ticket written as one card in Backlog, with acceptance criteria, Constraints and Out of scope, so that the card is the spec the builder works from.
21. As a user, I want the card's type to be one of Story, Bug, Chore or Improvement, with its type label, so that the builder picks the right pipeline.
22. As a user, I want `/temper:ticket` to offer "move to Ready now", so that I can start the build without opening the board.
23. As a user, I want `/temper:ticket` to tell me when the ask is too big for one card and offer to switch to `/temper:project`, so that big work gets the project flow.
24. As a user, I want the switch to carry my answers over, by creating the Initiative in Grilling with the answers so far as its grill record and carrying on as `/temper:project` in the same session, so that I never repeat myself.
25. As a user, I want `/temper:ticket` never to build anything, so that building happens only in the watcher.

### /temper:project

26. As a user, I want `/temper:project` to be what `/temper:auto` was, renamed with no alias, so that the command says what it makes.
27. As a user, I want `/temper:project` to grill an ask into an Initiative, Epics and cards in Backlog, so that big work is broken down on the board.
28. As a user, I want its grill to ask all open questions at once, numbered, with recommendations, as `/temper:ticket` does.
29. As a user, I want the "go" to move the Initiative's tree to Ready and the Initiative to In Progress, so that the watcher picks it up.
30. As a user, I want `/temper:project` to have no loop of its own, and to end after the "go" by telling me the watcher will build it and how to follow along, so that closing my terminal never stops a build.
31. As a user, I want `/temper:project` with no argument to offer Initiatives still in Grilling, so that I can resume a grill I left.

### The watcher service

32. As a user, I want `temper-watch install` to write a systemd user unit, enable linger, then enable and start the service, so that the watcher survives logout and reboot.
33. As a user, I want the watcher to run only on Linux, while ticket, project and setup run anywhere, macOS included, so that grilling works from my laptop and building happens on the VM.
34. As a user, I want the watcher to poll every linked board's Ready column every 30 to 60 seconds, so that new work starts soon after I move it to Ready.
35. As a user, I want one build at a time, across all boards, so that the VM is never overloaded.
36. As a user, I want the Ready card that has waited longest to go first, across every board, so that no board starves another.
37. As a user, I want the watcher to keep its own clone of each repo, from GitHub, so that it never touches my checkouts.
38. As a user, I want it to fetch before every card, so that every branch starts from the latest code.
39. As a user, I want the watcher to claim a card by moving it to In Progress, so that the board shows what is being built.
40. As a user, I want a restart to resume any card left In Progress, so that a reboot or crash loses no work.
41. As a user, I want each card built by the existing `/temper:card` session, so that the build pipeline and its Definition of Done stay as they are.
42. As a user, I want a card to run as long as it keeps making progress, with no fixed total time limit, so that a card that is working fine but needs longer is never stopped.
42a. As a user, I want a card stopped after 20 minutes without progress, where progress is a new commit, a card move, a fix line, or any progress line the card session posts (temper:progress lines, a task starting, a review result), so that a stuck card can't hold the watcher.
42b. As a user, I want a per-card cost ceiling, summed over all of the card's sessions, $25 by default and set in the watcher's settings, with a card that reaches it moved to Blocked with a note, so that no card can spend without bound.
42c. As a user, I want moving a card out of Blocked to reset its cost and stall budgets, and the 3 fix rounds limit kept, so that answering a card gives it a fresh start.
43. As a user, I want `temper-watch status` to show the current card and phase, the queue, open PRs, Blocked and Paused cards, Kaneo requests in the last minute and the last 20 events, so that I can see everything at a glance.
44. As a user, I want a timestamped events log, so that I can follow or audit what the watcher did.
45. As a user, I want to pause everything by stopping the service, so that one command halts all builds.
46. As a user, I want a `Paused` label on a ticket to pause that ticket, and on an Initiative to pause that project, so that I can hold back one piece of work without stopping the rest.
47. As a user, I want the watcher to slow down before it reaches Kaneo's 100 requests a minute, throttling at 80 in a sliding minute and waiting instead of failing, so that it never gets rate-limited.
48. As a user, I want the watcher to retry with backoff through Kaneo or GitHub outages, so that an outage never ends it.

### Card sessions and columns

49. As a user, I want a card session to keep its card In Progress for its whole build, with its review verdict and live-test log posted as comments, so that In Review means only "a PR is waiting on you".
50. As a user, I want a card session still to end labelled `ready-to-land`, in Blocked with a "Needs you:" note, or in Done for a Spike, so that the watcher knows what to do next.
51. As a user, I want a fix round counted from the session's `check: fixes — round N` line instead of a column move, so that budgets still work without the In Review and Testing moves.
52. As a user, I want Testing kept only for an epic's whole-flow run, so that epics still prove their whole flow.
53. As a user, I want a card session never to push and never to call `gh` beyond the default-branch query, so that all host operations happen in the watcher's own code.

### Tickets on GitHub

54. As a user, I want each ticket built on its own branch from the latest main, so that its PR shows only its change.
55. As a user, I want the watcher to push the branch and open one PR to main, so that I review it on GitHub.
56. As a user, I want the watcher to wait for the PR's CI, so that I only review green work.
57. As a user, I want a green CI run to move the ticket to In Review, with the PR link on the card, so that the board tells me what to review.
58. As a user, I want a repo with no CI to skip the wait and go straight to In Review, so that repos without CI still work.
59. As a user, I want a red CI run to have its failed log posted on the card and the card session resumed to fix it, counting as a fix round, so that small CI breaks fix themselves.
60. As a user, I want the card moved to Blocked with a note after two failed fix tries, so that a hard CI failure comes to me.
61. As a user, I want a merged PR to move the ticket to Done, so that the board matches GitHub.
62. As a user, I want a PR closed without merging to move the ticket back to Backlog, so that rejected work doesn't sit In Review.
63. As a user, I want the watcher to remove its local worktree and branch after a merge or close, leaving the remote branch to GitHub's auto-delete setting, so that its clone stays tidy.

### Projects on GitHub

64. As a user, I want each project to have one project branch, `project/<initiative-slug>`, started from the latest main, so that the whole project reaches main as one PR.
65. As a user, I want each card branch to start from the project branch, so that later cards build on earlier ones.
66. As a user, I want each finished card squash-merged onto the project branch by the watcher, with no PR per card, the gates run on the result, then pushed, so that the project branch stays green card by card.
67. As a user, I want each card merged into the project branch to move to Done, so that progress shows on the board.
68. As a user, I want the Epic Testing step and the Initiative wrap-up to stay, so that the project's whole flow is proven and summarised.
69. As a user, I want one PR from the project branch to main after the wrap-up, with the Initiative moved to In Review and the PR link on it, so that I review the project once.
70. As a user, I want the project PR's CI handled as a ticket's is (red: fix once or twice, then Blocked; no CI: skip), so that both kinds of PR behave alike.
71. As a user, I want the project PR merged to move the Initiative to Done, and closed unmerged to move it to Backlog, so that the board matches GitHub.
72. As a user, I want any Blocked card in a project to pause the whole project, with the Initiative moved to Blocked and a note naming the card, so that a project never builds on a broken step.
73. As a user, I want moving the blocked card back to Ready to resume the project, so that unblocking takes one move.
74. As a user, I want every other ticket and project to keep building while one project is blocked, so that one problem never stalls everything.

### Keeping PRs current

75. As a user, I want the watcher to merge main into an open PR's branch when main moves, never rebasing or force-pushing, so that open PRs stay mergeable.
76. As a user, I want CI re-run after that merge, through the normal push, so that the PR's status reflects the latest main.
77. As a user, I want a merge conflict handed to one card session to resolve, with the gates re-run in a fresh clone, so that simple conflicts fix themselves.
78. As a user, I want a conflict that can't be resolved to move the card to Blocked with a note, so that I see it.

### Guardrails

79. As a user, I want every card session protected by CC Safety Net, so that destructive commands and secret reads are blocked by a maintained tool.
80. As a user, I want the Safety Net hook pinned to an exact version, so that a new release never changes the guard mid-run.
81. As a user, I want the hook set to block when it fails, because Safety Net otherwise fails open, so that a crash never lets a command through.
82. As a user, I want Safety Net run at the `strict` level, so that an unattended session never gets an approval prompt it can't answer.
83. As a user, I want Safety Net's worktree mode on, so that a card can still discard its own uncommitted work in its worktree.
84. As a user, I want Safety Net's config folder outside the clone, with our hook denying writes to it, so that a card can't loosen its own rules.
85. As a user, I want temper's own rules that only deny (`git push`, cloud CLIs, `docker -p`/`--project-name`, direct calls to Kaneo's API) written as Safety Net custom rules, so that one tool enforces every deny.
86. As a user, I want temper's own hook kept only for what Safety Net can't express (the `gh` and `temper-board` allow-lists, writes outside the worktree), split by command family, so that it stays small and readable.
87. As a user, I want the VM's `gh` login to have push and PR rights only, so that the watcher can never merge to a protected main or change settings.

### Documentation and release

88. As a user, I want the README and docs updated for `/temper:ticket`, `/temper:project`, `temper-watch`, the key file and the GitHub flow, so that the docs match the commands.
89. As a user, I want plugin.json's version bumped, so that installs pick up the change.
90. As a user, I want step-by-step instructions to run the end-to-end test on my rig, so that I can prove it works on a real VM with a throwaway GitHub repo.

## Implementation Decisions

### Commands

- `/temper:project` replaces `/temper:auto`, with no alias. Its loop, its loop startup (finding `claude`, starting `temper-loop`, following the event log) and everything about bare repos, loop folders, `Origin:`, `Loop:` and `temper-repo` are removed. Its "go" runs `go` on the board and ends by pointing the user at `temper-watch status` and the events log.
- `/temper:ticket` is a new command. It creates one card of type Story, Bug, Chore or Improvement, with no parent, directly in Backlog. Its contents per type follow the same card-contents rules as `/temper:project` (acceptance criteria, Constraints and Out of scope at minimum). After writing it, it asks once whether to move the card to Ready now. When the grill shows the ask needs more than one card, roughly past 400 hand-written lines or with independent pieces, it offers the switch to `/temper:project`. Accepted, it creates the Initiative in Grilling with the grill record so far and carries on as `/temper:project` would, from its grill step.
- Both grills use a batched format: every open question whose prerequisites are settled, numbered, each with a recommended answer worded so "yes" accepts it. The user answers by number, a skipped number means the recommendation, and a new round follows only for questions that new answers opened. The "one question per message" rule and its wording are removed from the commands, the README and the text test that pins it.
- Both start by reading `.claude/temper.md`. With no `Board:` line or no `GitHub:` line they stop: "This repo isn't linked to a board yet: run /temper:setup first." They never create, link or rename a project.
- `/temper:setup` gains a fourth pass, linking. It reads the GitHub remote (`owner/repo`, normalised from SSH or HTTPS), reads the key file, picks the workspace (asking when more than one), lists the projects (marking those linked elsewhere), and offers an existing project or a new one (asking for a key under today's key rules). It then links: it adds the temper columns and labels the project lacks, and writes `GitHub: <owner>/<repo>` into the project's description, replacing any `Repo:`, `Origin:` or `Loop:` lines. It writes `- Board: kaneo project <id>` and `- GitHub: <owner>/<repo>` into the proposed `.claude/temper.md`, which, as today, is left uncommitted for the user. A project whose description carries a `GitHub:` line for another repo is refused.
- The other commands (`feature`, `bug`, `refactor`, `overhaul`, `review`, `cleanup`) do not change.

### The key file

- One small module owns reading `~/.config/temper/kaneo`: a two-line `KEY=VALUE` file with `url=` and `key=`. Before reading, it checks the file's mode and refuses anything with group or other bits set, naming the file, its mode and `chmod 600 <file>`. A missing file gives a message showing how to create it with a hidden prompt (`read -rs`), `umask 077` and `chmod 600`.
- `temper-board` takes its credentials from the key file when `TEMPER_KANEO_URL`/`TEMPER_KANEO_TOKEN` are absent. The watcher reads the file once at startup and passes the credentials to each card session's `temper-board` through the existing environment mechanism, which keeps them out of the card's commands. The `TEMPER_KANEO_*` variables stay only as that internal hand-off, no longer something the user exports.
- `temper-preflight creds` checks the key file instead of the environment.
- Card sessions are denied reading the key file, by a Safety Net `deny_paths` entry and a Claude Code `Read(...)` permission deny.

### The watcher

- A new executable, `temper-watch`, with verbs `run` (the service's entry point), `install`, `status`, and `uninstall` (stop, disable and remove the unit).
- `install` writes `~/.config/systemd/user/temper-watch.service`. The unit runs `temper-watch run` with absolute paths to Node, the plugin folder and `claude`, resolved at install time, and has `Restart=on-failure`. Then it runs `loginctl enable-linger $USER`, `systemctl --user daemon-reload` and `systemctl --user enable --now temper-watch`. `install` refuses on anything but Linux, and when `claude` can't be found as an executable on PATH.
- Files: clones under `~/.local/share/temper-watch/repos/<owner>/<repo>`; card settings, per-card state, `watch.pid`, `status.json` and `events.log` under `~/.local/state/temper-watch/`.
- `run` refuses macOS (as the loop does now), posts the unsandboxed warning, reaps leftovers from a previous run, then cycles for ever with backoff on errors. A 401 from Kaneo or a missing `claude` ends it, which leaves systemd to restart it.
- **Board discovery, each cycle.** It lists workspaces, then projects, keeping every project whose description has a `GitHub:` line. For each, it ensures the clone exists (`git clone https://github.com/<owner>/<repo>`, using the VM's `gh` credential helper) and fetches.
- **Cycle order.**
  1. Resume any card In Progress, on any board, since a restart may have left one there.
  2. PR upkeep for every open PR the watcher tracks: CI result, main moved, merged or closed.
  3. Land any card labelled `ready-to-land`.
  4. Follow-ups and roll-ups, as the loop does now.
  5. Pick the next card: across all boards, the Ready card longest in Ready, taken from its latest move-to-Ready comment or its creation time, skipping cards in paused or blocked projects and cards whose blockers aren't Done. Build it.

  Only idle, paused and waiting cycles sleep, for a poll interval between 30 and 60 seconds.
- **Claiming.** The watcher moves the card to In Progress before starting its session.
- **Branches.** A ticket's branch is `<kind>/<ticket>-<slug>`, from `origin/main`. A project's branch is `project/<initiative ticket>-<slug>`, created from `origin/main` when the project's first card starts and pushed at once. A project card's branch starts from `origin/project/…`. The card session's `temper:start` is told the base to branch from.
- **The session.** The card session runs as today: a fresh `claude` with the card's settings file, `/temper:card <ticket> [resume]`, in the watcher's clone, under the same supervision. **Budgets:** no total time limit. The stall limit is 20 minutes without progress. Progress is a new commit on the card's branch, a card move, a fix line, or any progress line the session posts: a relayed line in temper's progress shape `<phase>: <step> — <what>`. The cost ceiling is per card, summed over all its sessions from each session's reported `cost_usd`. It is `cardCostLimitUsd` in the watcher's settings file `~/.config/temper/watch.json`, default 25. It is checked before a session starts and whenever a session reports its cost. A session's cost is reported only when it ends, so one session can overshoot the ceiling before it is stopped. Reaching the ceiling moves the card to Blocked with `Needs you: budget exceeded — cost $<spent> of $<limit>`. Moving the card out of Blocked resets its spend, stall clock and fix rounds, as the time budget did. Fix rounds stay at 3.
- **Landing a ticket**, through GitHub host operations:
  1. Run the gates in a fresh clone of the branch.
  2. Push the branch (never forced) and open a PR to main, titled with the card's title and ticket and with its review record as the body.
  3. Record the PR on the card, as a `PR:` line and a comment.
  4. Watch CI. Green, or no checks reported, moves the card to In Review. Red posts the failed log as a `CI failed:` comment, then moves the card to In Progress for a resume session, as a fix round. A third red, after two fix tries, moves it to Blocked with a note.
- **Landing a project card.** The watcher merges onto the latest project branch locally, by squash. The commit subject is the card's title and ticket, and the body carries a `Temper-Card:` trailer. It runs the gates on the result in a fresh clone, pushes the project branch, removes the card's worktree and branch, and moves the card to Done. Failed gates send the card back for a fix round, as land failures do today. No PR per card, and no CI wait per card.
- **The project PR.** When the Initiative is labelled `wrapped`, the watcher opens the PR from the project branch to main, with the wrap-up as its body and the PR link on the Initiative. It moves the Initiative to In Review once CI is green (or there is none), with the same red-CI handling, where the fix session runs on the Initiative's project branch.
- **PR upkeep.** For each tracked open PR:
  - **Merged:** the card or Initiative goes to Done, and the local worktree and branch are removed.
  - **Closed unmerged:** it goes to Backlog, with the same cleanup.
  - **Main moved past the branch's merge base:** the watcher merges `origin/main` into the branch and pushes, never forced, which re-runs CI. A conflict moves the card to In Progress and resumes its session with a `Conflict:` comment listing the files. The session resolves the conflict and commits the merge, then the gates run in a fresh clone and the watcher pushes. If it fails, the card goes to Blocked with "Needs you: merge conflict with main in <files>".
- **Blocked pauses a project.** When any card of an Initiative's tree is Blocked, the watcher picks nothing else from that tree, moves the Initiative to Blocked with a note naming the card, and leaves other tickets and projects building. When the blocked card returns to Ready, the Initiative returns to In Progress.
- **Paused.** A `Paused` label on a ticket skips it. On an Initiative, it skips its whole tree.
- **Column meanings.** The card session no longer moves its card to In Review or Testing. In Review is set only by the watcher, for an open PR that is green or has no CI. Testing is used only by an epic's whole-flow run. Fix rounds are counted from the `check: fixes — round N` line (the loop's existing `FIX_LINE`) and from watcher-initiated resumes (CI red, conflict, land failure), not from column moves.
- **Kaneo throttle.** The Kaneo client keeps a sliding one-minute window of request times. Before a request that would make 80 in the window, it waits until the oldest drops out. The count is exposed for `status`. A 429 still backs off by `retry-after`.
- **Status.** The watcher writes `status.json` after every change: the current card and phase, queue, open PRs, Blocked and Paused cards, and the Kaneo request count. `temper-watch status` prints it, says whether the service is active (from `systemctl --user is-active`), and adds the last 20 lines of `events.log`.

### GitHub host

- A GitHub host module replaces the plain host. It is the only code that calls `gh` or pushes: `defaultBranch`, `clone`/`fetch`, `pushBranch` (never forced), `openPr`, `prState` (open, merged, closed), `checks` (pending, green, red or none), `failedLog`, and `mergeMain`. It calls `gh` with `--repo <owner>/<repo>` and parses its JSON output.
- The plain host, `temper-repo`, the `gh` shim, `TEMPER_ORIGIN`, `unshareObjects`/`verifyBare`, and the land's bare-repo-specific checks are deleted. The land module is reworked onto the GitHub host.
- The card session's one `gh` call (temper:start's default-branch query) runs the real `gh`, which the guard allows only in that form.

### Guardrails

- Card settings gain a PreToolUse hook entry, matcher `*`, running `npx -y cc-safety-net@<pinned exact version> hook --coding-cli`. It has `onFailure: "block"` and the environment `CC_SAFETY_NET_LEVEL=strict`, `CC_SAFETY_NET_WORKTREE=1` and `CC_SAFETY_NET_HOME=<watcher state>/safety-net`.
- The watcher writes that folder's `rule.json` and rulebook, holding temper's deny rules: `git push` in any form, the cloud CLIs today's guard lists, `docker`/`docker compose` with `-p`/`--project-name`, and HTTP clients pointed at Kaneo's `/api/`. It also writes a `policy.json` whose `deny_paths` include the key file and the Safety Net folder itself.
- What stays in temper's own hook: the `gh` allow-list (only the default-branch query), the `temper-board` allow-list (no admin verbs for cards), and keeping writes inside the card's worktree and `$TMPDIR`, including the Safety Net folder and the clone outside the worktree. The guard is split into one module per command family (git, gh, docker, board, paths) behind the existing `decide()` entry point. Rules Safety Net now covers (secret paths, destructive git and rm, risky git config) are removed from it, along with the local-path and bare-repo checks.
- The Claude Code permission denies in the card settings keep only what still applies: `git push`, `gh pr`/`gh api`/`gh repo create|delete`, and the watcher's own tools.

### Skills

- `skills/card` changes for GitHub mode. It no longer says plain git or bare repo. It keeps the card In Progress, with no In Review or Testing moves except an epic's Testing. It reads `CI failed:` and `Conflict:` comments on resume. It resolves a merge with main when resumed for a conflict. It branches from the base the prompt gives. The wrap-up loses temper-remote mode.
- The other shared skills (`start`, `check`, `finish`, `progress`, `baseline`, `reshape`) are unchanged, apart from what start's `gh` query needs.

### Release

- README sections for `/temper:auto` are rewritten as `/temper:ticket`, `/temper:project` and the watcher, with the key file, install, status, pausing and the GitHub flow. Diagrams are updated, and the grill is described as batched.
- plugin.json's version is bumped (0.12.0 → 0.13.0).

## Testing Decisions

- Tests check behaviour seen from outside, through the highest seam: board state in the fake Kaneo server, refs in the git repo standing in for GitHub, calls recorded by the fake `gh`, and events posted. They don't check internal function calls.
- **The watcher's cycle** (main seam), in the style of today's loop tests. It uses the fake Kaneo server and `bootBoard`, the fake `claude` scripted per card, hermetic git with a local bare repo as the clone's `origin` (the clone URL is a path in tests), and a new fake `gh` built with `fakeBin`, scripted for PR state, checks and failed logs, which records its calls. It covers:
  - claiming a ticket to In Progress;
  - resuming In Progress after a restart;
  - the oldest Ready card first across two boards;
  - a ticket going through push, PR opened, then In Review with the PR link (green, and no checks);
  - CI red, a fix round, then green, and red twice then Blocked;
  - merged to Done with cleanup, and closed to Backlog;
  - main moving, then main merged in and pushed, never forced;
  - a conflict, a resume session, then pushed, and a conflict that can't be resolved, then Blocked;
  - project cards squash-merged onto the project branch and going to Done, then the project PR after the wrap-up;
  - a Blocked card pausing its project only;
  - Paused on a ticket and on an Initiative;
  - the watcher never touching a folder outside its state and clone dirs.
- **The Kaneo client's throttle**, against the fake server with a controllable clock and sleep: it waits before the 80th request in a minute and resumes when the window moves.
- **The key file:** refused when its mode is looser than 0600 (0640, 0604, 0644), accepted at 0600 and 0400, and a missing file gives the setup hint. This is tested where every reader goes through: `temper-board` with no environment, and preflight.
- **Setup's linking:** the board verb that links a project writes the `GitHub:` line into the project description, replacing old `Repo:`/`Origin:`/`Loop:` lines, and refuses a project linked to another repo, all against the fake Kaneo server. Text tests pin `/temper:setup` writing both lines into `.claude/temper.md`, and pin ticket and project stopping with the setup message when either line is missing.
- **The guard and the card settings:** `decide()` is tested for what stays (the `gh` allow-list, `temper-board` admin verbs, writes outside the worktree, writes to the Safety Net folder). The settings builder is tested for the Safety Net entry: pinned version, `onFailure: block`, strict, worktree mode, a home outside the clone, and the rule files written with temper's denies. Tests for rules that moved to Safety Net are deleted.
- **Budgets:** in the watcher tests, a session that keeps posting progress lines past 20 minutes of fake time without commits is not stopped. Silence past 20 minutes is stopped. Spend summed across two sessions that reaches the ceiling (set low in a test settings file) blocks the card with the cost note, and the next session doesn't start. Moving the card out of Blocked resets the spend. There is no total-time stop.
- **`temper-watch` CLI:** `install` with fake `systemctl` and `loginctl` writes the unit with absolute paths and runs the expected commands, and refuses macOS and a missing `claude`. `status` prints `status.json` and the event tail.
- **Text tests:** the ticket, project and setup command wording; the batched grill wording (numbered, recommended answers, skipped means recommended) replacing the one-question assertion; no `/temper:auto`, plain-git or bare-repo wording left in commands, skills or README.
- Old behaviour's tests go when the new ones arrive: plain-host tests, `temper-repo`, `unshare`/`verify`, the `gh` shim, the bare-repo landing, and the guard's secret and destructive rules.
- The real CC Safety Net hook is not exercised in unit tests. Showing it blocks a destructive command in a card session is part of the rig test.
- Prior art: `test/loop.test.mjs`, `test/land.test.mjs`, `test/board.test.mjs`, `test/guard.test.mjs`, `test/settings.test.mjs`, `test/skills-text.test.mjs`, and the helpers `board-fixture`, `fake-kaneo`, `fake-claude`, `fake-bin` and `hermetic`.

## Out of Scope

- Parallel runs: the watcher builds one card at a time.
- The watcher reworking PRs after human review comments.
- Auto-merge, or any merge to main by temper.
- Sandboxing: card sessions remain unsandboxed with the user's rights, and CC Safety Net is a guard, not a sandbox.
- Migration code for plain-git setups: the user re-runs `/temper:setup`.
- Changes to `/temper:feature`, `bug`, `refactor`, `overhaul`, `review` and `cleanup`.
- Writing our own destructive-command or secret-read protection.

## Further Notes

- The end-to-end test runs on the user's Incus VM (`incus exec temper-rig -- su - rig`), which can't be reached from here. When the build is done, the user gets step-by-step instructions: a `gh` login with the smallest scopes needed for push and PR, creating a throwaway repo with CI, `/temper:setup`, the key file, `temper-watch install`, one ticket and a 2-card project through to their PRs, a check that the real CC Safety Net hook blocks a destructive command in a card session, and what to check on the board and on GitHub. The user pastes the output back. The repo is left for the user to delete.
- Safety Net facts (version, hook command, levels, worktree mode, deny-only custom rules, `git reset --hard <ref>` still blocked in worktree mode) are in `research/cc-safety-net.md`. The card skill's resume uses a bare `git reset --hard`, which worktree mode allows.
- Large change: one PR, as the user asked, even past the usual ~400-line split.
