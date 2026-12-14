# Spec: `/temper:auto`, kanban-driven unattended temper

Status: ready-for-agent

## Problem Statement

Today every temper command (`/temper:bug`, `feature`, `refactor`, `overhaul`) needs the user at several points: a grill, `/to-spec`, a start line, and a pull request the user merges. For an ask bigger than one PR (a new app, a feature spanning several stories), the user has to break the work down, run each piece, wait on it, merge it, and keep track of what is left. Nothing records the overall plan, the decisions made along the way, or where each piece stands. The user wants to describe an ask once, be grilled until Claude understands it, approve a breakdown, and then have the work built, tested, reviewed and merged in small, readable pieces (in this build's plain-git mode, a kept story branch plus a review record) without being asked anything else, with a self-hosted kanban board (Kaneo) as the single place to see progress.

## Solution

A new command, `/temper:auto`, wraps the existing temper skills without changing any of them (requirement R3).

- **The grill writes to the board live.** `/temper:auto "<ask>"` grills one question at a time. An Initiative card sits in a Grilling column and draft cards (Epics, Stories, Bugs, Spikes, Chores, Improvements) appear in Backlog as the picture forms.
- **One "go" approves the tree.** It approves the card tree (and, for a new app, the project setup: the local bare repo that holds `main`, the working clone, the stack) and moves the tree to Ready. That is the last time the user is asked anything (R1).
- **Plain git, no GitHub.** `main` lives in a local bare repo; a "PR" is a kept story branch plus a review record on the card. Repo access goes through a small git-host adapter, so a GitHub mode can be added later.
- **A background loop builds the cards.** It runs in the user's session, takes one card at a time in dependency order, and runs each card in a fresh, guarded, unattended Claude session through the existing pipeline for its kind. The card session ends "ready to land"; the loop runner's own code, never Claude, then rebases the branch, runs the repo's gates sandboxed, squash-merges into the bare repo and moves the card.
- **The board is the source of truth.** Milestones go on the cards. A live one-line progress stream appears in the user's session, prefixed with the card.
- **Stopping and resuming:** the run stops gently with a Paused label, or at once by closing the terminal. `/temper:auto` with no argument resumes.

The existing commands keep working exactly as they do now.

## Fixed requirements

- **R1, no input after requirements.** Once the card tree is agreed, Claude never waits on the user. Claude merges its own clean PRs.
- **R2, small, reviewable PRs.** Every PR must be understandable on its own months later. In plain-git mode a "PR" is a kept story branch plus a review record on the card, merged into `main` as one squash commit.
- **Goal:** good-quality software, not hacky. Drives the Definition of Done and the testing standard.
- **R3, don't break the current workflow.**
  - `bug`, `feature`, `refactor`, `overhaul`, `review`, `setup` and `cleanup`, and the skills `start`, `baseline`, `reshape`, `check`, `finish` and `progress`, keep working exactly as now and their files do not change.
  - All new behaviour lives in new files.
  - If a shared skill truly must change, that is a separate small PR proving the current commands behave the same.

## User Stories

### Starting and grilling

1. As a developer, I want to run `/temper:auto "<ask>"` in a project folder, so that I can describe a bug, feature, improvement or new app once and have it built end to end.
2. As a developer, I want `/temper:auto` to check that Node is 22.21+ or 24+ when it starts and to stop with a clear message if not, so that I don't hit confusing failures later.
3. As a developer, I want to export `TEMPER_KANEO_URL` and `TEMPER_KANEO_TOKEN` in the shell that starts `claude`, so that `/temper:auto` and everything it starts inherit them, and they are never pasted into chat or stored: my credentials stay out of the transcript, the repo, config, cards and logs.
4. As a developer with more than one Kaneo workspace, I want to be asked once per session which one to use, and not at all when I have only one, so that setup is quick.
5. As a developer, I want the grill to be one question at a time with a recommended answer, so that I can answer quickly.
6. As a developer, I want the grill written to the board live, with an Initiative card in Grilling and draft cards appearing in Backlog, so that I can watch the breakdown form.
7. As a developer starting an ask in a folder with no `Board:` line, I want a Kaneo project created when the grill starts, with all the board columns, so that the grill has somewhere to write.
8. As a developer with an existing repo, I want the new Kaneo project's description to hold the repo URL, so that a later session in the same folder can find it.
9. As a developer, I want the Initiative card to hold the original ask, the full grill record, agreed scope and out-of-scope, so that the "why" survives.
10. As a developer, I want each Story card written as "As a…, I want…, so that…" with an acceptance-criteria checklist, a rough task checklist, blocked by / blocks links, a Decisions section and an activity log, so that each card is a complete spec.
11. As a developer, I want each Spike card to hold its question, investigation, decision and affected cards, and each Bug card its repro steps, expected vs actual, root cause and regression test link, so that every card type carries what it needs.
12. As a developer, I want every card labelled with its type and linked to its parent epic, so that I can filter the board.
13. As a developer, I want hard-to-undo choices (data models others build on, paid services) turned into Spikes before any build, so that they are researched and recorded first.
14. As a developer, I want oversized stories split during the grill, against a ~400 hand-written-line target and a 2,000-line hard ceiling, so that every PR stays reviewable.

### The "go"

15. As a developer, I want a single "go" at the end of the grill that approves the tree and moves it to Ready, so that I control exactly one moment.
16. As a developer starting a new app, I want the "go" proposal to include the app name, the stack (decided in the grill or chosen by Claude with a recorded reason), the bare repo (default `~/git/<app-name>.git`) and the working clone (default `~/Developer/<app-name>`), so that I approve the whole setup at once.
17. As a developer starting a new app, I want the "go" to create the bare repo, clone it to the agreed folder, and run the loop from that clone, so that the app has a home and resuming happens there.
17a. As a developer with an existing repo and no remote, I want the "go" to create the bare repo from it and set it as `origin`, so that the loop can merge into it.
17b. As a developer with an existing repo that has a GitHub (or any) remote, I want that remote left alone, the bare repo added as a remote named `temper`, and the loop run from a separate clone of the bare repo (default `~/Developer/<repo>-temper`), so that temper never pushes to GitHub and my folder is untouched.
18. As a developer, I want the Kaneo project renamed at the "go" to the name agreed in the grill, so that the board matches the app.
19. As a developer starting a new app, I want the first epic to always be Foundations (Chores: first the gates Chore that brings the `Gates:` line up to standard (build, lint, typecheck, committed test layers against `docker compose`, coverage), then skeleton, `docker compose`, all four test layers, `/temper:setup`), with features starting only once Foundations is Done, so that every feature lands on solid ground.
20. As a developer with an existing repo whose `Gates:` line or Docker setup falls short, I want the "go" to add a Chore for what's missing (the gates Chore always first), so that local gates can stand in for CI.
21. As a developer, I want `- Board: kaneo project <id>` and `- Origin: <bare repo path>` lines in `.claude/temper.md` (in the initial commit for a new app; left uncommitted for me to commit in an existing repo), so that the repo is linked to its board and the sandbox knows what to protect.
22. As a developer, I want card sessions unable to write to the bare repo (sandbox write rules), so that only the loop runner's code can change `main`, standing in for branch protection.

### The loop

23. As a developer, I want the loop to start in the background of my session at the "go", so that my terminal stays usable and shows progress.
24. As a developer, I want the loop to take one card at a time, choosing the next Ready card whose blockers are all Done, so that dependencies are respected.
25. As a developer, I want each card built in a fresh, unattended Claude session, so that cards don't share context and each starts clean.
26. As a developer, I want the loop to check, before each pickup, that the main checkout is clean and on the default branch, and if not to wait and post `auto: waiting — main checkout has uncommitted changes` without blocking the card, so that my own edits are never trampled.
27. As a developer, I want the loop to poll the board every 30–60 seconds and respect Kaneo's `Retry-After`, so that it stays under the rate limit.
28. As a developer, I want one-line progress updates in my session in temper's progress shape, prefixed with the card (`#12 check: gates — pass (41s)`), plus a line on every column change, so that I can see what's happening without asking.
29. As a developer, I want card activity logs on the board to hold milestones only (column changes, review verdict, live test log, ready to land, merged, decisions), so that cards stay readable and we stay under the rate limit.
30. As a developer, I want a heartbeat on the Initiative, so that I can tell the loop is alive from the board alone.
31. As a developer, I want to pause the loop with a "Paused" label on the Initiative, which finishes the current card first, so that I can stop gently.
32. As a developer, I want closing the terminal to stop everything at once, so that I always have a hard stop.
33. As a developer, I want `/temper:auto` with no argument in a project folder to offer unfinished Initiatives and continue a half-done card from its last committed task, so that interruptions cost little.
34. As a developer resuming a new app's grill (no repo yet), I want `/temper:auto` with no argument to list any Kaneo project with an Initiative still in Grilling and offer to resume it, so that an unfinished grill isn't lost.
35. As a developer, I want a card interrupted by a budget kill or a crash to resume by discarding anything uncommitted in its worktree and redoing the interrupted task from the last commit, so that half-written work never leaks into a PR.

### Per-card pipelines

36. As a developer, I want Story and Improvement cards to go through `start` → `writing-plans` from the card → `subagent-driven-development` → `check` → Testing → finish-equivalent (no PR) → runner land, so that they use the same quality bar as `/temper:feature`.
37. As a developer, I want Bug cards to go through `start` → `systematic-debugging` (root cause on the card) → regression test → fix → `check` → Testing → finish-equivalent → runner land, so that every bug gets a root cause and a regression test.
38. As a developer, I want Chore cards to go through `start` → `baseline` → `reshape` → `check` → Testing → finish-equivalent → runner land, so that chores prove behaviour is unchanged.
39. As a developer, I want Spike cards to produce no worktree or PR, only `research` → finding and decision on the card → affected cards updated, so that spikes settle questions cheaply.
40. As a developer, I want the card to be the spec, with no per-card grill, so that nothing waits on me after "go".
41. As a developer, I want a card session that hits a question from a shared skill (such as `start`'s slug question) to take the option the skill leads with and record it as a ruling, so that unchanged skills work unattended.
42. As a developer, I want each card's slug to be its ticket ID plus title words (e.g. `KAN-12-health-endpoint`), so that branches and worktrees map to cards.
43. As a developer, I want the Story's task checklist rewritten from the plan's tasks when the plan is written, and each task ticked with its short commit SHA (`- [x] Add reset_tokens table (a1b2c3d)`), so that the card shows real progress.
44. As a developer, I want any change the plan makes to the grill's rough task list (adds, drops or splits) recorded as a one-line Decisions entry, so that drift is explained.
45. As a developer, I want small unattended calls decided, recorded on the card and in the PR (decision, reason, alternatives), and carried on, so that nothing stalls.
46. As a developer, I want a story that grows mid-build to ship at its last clean task, with the rest becoming a linked new story, so that PRs stay small.
47. As a developer, I want cards that are In Progress or later never changed mid-build (changes become a follow-up card), so that the build stays coherent.

### Testing and Done

48. As a developer, I want a Testing step after Review that runs e2e tests plus a live throwaway run (`docker compose up` the service as it ships, use it like a user, run the acceptance criteria, try to break it, tear down) with the log on the card, so that what merges is what was tested.
49. As a developer, I want findings from the live run fixed with a committed regression test before merge, so that nothing found is lost.
50. As a developer, I want failures in Review or Testing to send the card back to In Progress, so that the board shows reality.
51. As a developer, I want each Story's Definition of Done enforced: tasks done; every acceptance criterion proven by an integration or e2e test linked on the card; live run passed and logged; `check` clean with every finding fixed or answered (tests reviewed too); ≥90% changed-line coverage; no skipped or flaky tests; size rule met; review record with what, why, decisions and test results; every `Gates:` command green on the rebased branch at landing. That way "Done" means done.
52. As a developer, I want an epic whose last story is Done picked up as a card that writes whole-flow e2e tests, runs `check`, runs a live throwaway of the whole flow with the log on the epic, then `finish` and `land` (or skips the PR and only logs the run when no new tests are needed), so that each epic's flow is proven.
53. As a developer, I want a bug found in an epic's whole-flow run to become a Bug card that blocks the epic, so that the epic waits for its fix.
54. As a developer, I want an epic in Testing to hold up only cards blocked by it, so that other epics' stories keep moving.
55. As a developer, I want a short wrap-up session (which, when my folder has its own remote, tells me to run `git pull temper main` to fetch the results), once every epic is Done, that writes the Initiative's wrap-up (what was built, decisions, gaps) and turns gaps into Backlog cards that are never moved to Ready automatically, so that follow-ups wait for my "go".

### Landing

56. As a developer, I want a card session to end with its work committed on its story branch, a review record on the card, and a `ready-to-land` label, so that it never merges anything itself.
57. As a developer, I want the loop runner, never Claude, to land a ready card: rebase its branch onto the latest `main` in a scratch worktree, run every `Gates:` command sandboxed (the same sandbox as card sessions), squash-merge with the card ID in the title, push `main` and the kept branch to the bare repo, and move the card to Done, so that merging is deterministic code.
57a. As a developer, I want a rebase conflict or a red gate at landing to send the card back to In Progress as a fix round, so that broken work never reaches `main`.
57b. As a developer, I want the review record on the card to give what changed, why, decisions, test results, the live-test log, the merge commit, and the review commands (`git log main..<branch>`, `git diff main...<branch>`), so that I can review after the fact without anything blocking.
57c. As a developer, I want story branches kept after merging, so that the task commits stay reviewable.
57d. As a developer, I want comments I leave on a merged card to become follow-up cards, so that after-the-fact review feeds back into the board.

### Budgets and Blocked

58. As a developer, I want each card limited to 20 minutes without progress (a task committed, a column change, or a review finding fixed), 1 hour in total, and 3 fix rounds back to In Progress, so that a stuck card can't burn the night.
59. As a developer, I want a card that hits any limit moved to Blocked with "Needs you: budget exceeded" and where it got to, while the loop carries on with cards not depending on it, so that one problem doesn't stop the run.
60. As a developer, I want every card to record its duration and token use (tokens recorded, not capped), so that budgets can be tightened from real numbers.
61. As a developer, I want Blocked cards to lead with a "Needs you:" line, so that I can see at a glance what needs me.
62. As a developer, I want spending money to become a Spike and then Blocked if truly needed, so that nothing is ever bought unattended.

### Guardrails

63. As a developer, I want unattended card sessions guarded by settings and hooks passed only to those sessions, never by plugin-wide hooks, so that my normal temper commands are unaffected.
64. As a developer, I want card sessions to run in Claude Code's Bash sandbox (writes limited to the card's worktree and what git needs, secret reads denied, no opting out, and refusing to start without a sandbox), so that a script that misbehaves is still confined.
65. As a developer, I want deny rules and a PreToolUse hook blocking force-push, pushes to the default branch (including `git -C` and refspec forms), changing branch protection, touching other repos or boards, deploying or touching production or cloud, reading secrets beyond the project's local `.env`, and deleting outside the worktree, so that the common forms are refused before they run.
66. As a developer, I want `docker compose` to work inside card sessions with the narrowest possible sandbox exception, so that the live throwaway test can run.
67. As a developer, I want my Kaneo token never to appear in the event log, the generated settings file, or anything written to the board, so that it doesn't leak.

### Docs and install

68. As a developer, I want the README to have a `/temper:auto` section and to say that Node 22.21+ or 24+ is needed only for `/temper:auto`, so that users of the other commands know nothing changed for them.
69. As a developer, I want the plugin version bumped, so that installs pick up the new command.

## Implementation Decisions

### Modules

- **Board adapter (`temper-board` executable).**
  - The only code that talks to Kaneo. A command-line interface on PATH whenever the plugin is enabled, via the plugin's executables folder. If live verification shows it isn't on PATH in the user's session or in `claude -p` card sessions, callers use its full path.
  - Reads `TEMPER_KANEO_URL` and `TEMPER_KANEO_TOKEN` from the environment only.
  - Verbs (deep, small surface):
    - workspaces;
    - create, get and rename a project;
    - ensure the columns;
    - create, get and update a card;
    - list cards with their column, labels and relations;
    - move a card to a column;
    - comment;
    - label and unlabel;
    - link (`blocks`, `subtask`);
    - next card;
    - find projects by repo path or URL;
    - find Initiatives in Grilling.
  - Every comment it writes starts with a fixed temper marker, so comments the user writes by hand can be told apart. The token is the user's own, so the author is the same either way.
  - Every write also appends one event line to the run's event log. That is how activity logging lives in new code, never in the shared skills.
  - Output is JSON on stdout. Errors are a non-zero exit with Kaneo's `{message, code}`.
  - Retries on 429, honouring `Retry-After`.
  - Pages through list endpoints.
  - Redacts the token from any message it writes.
- **Git-host adapter.**
  - The only code that sets up or pushes to the repo's origin. Plain git is the one backend in this build; a GitHub backend can be added behind the same interface later.
  - Operations:
    - **Create a new app.** Make the bare repo and the working clone. The initial commit holds a README, a `.gitignore` with `.claude/worktrees/`, and `.claude/temper.md` with `Board:`, `Origin:` and a placeholder `Gates:` line, which the gates Chore brings up to standard. Push `main`.
    - **Attach an existing repo.** With no remote, create the bare repo from it and set it as `origin`; the loop folder is the user's folder. With any remote, leave that remote untouched, add the bare repo as a remote named `temper`, and make a separate clone whose `origin` is the bare repo; that clone is the loop folder.
    - **Read the default branch** from the bare repo's `HEAD`.
    - **Publish:** push a merge commit to the default branch, and push a kept story branch.
  - The loop folder is always a clone whose `origin` is the bare repo. That's required because `start` and `check`, which are unchanged, fetch `origin` and compare against `origin/<default>`.
  - It never calls `gh` and never pushes to any remote other than the bare repo.
- **Unattended guard.**
  - **A settings generator** builds the `--settings` JSON passed to each card session. It contains:
    - the sandbox settings;
    - permission deny rules, including `Read(...)` denies for secret paths;
    - the PreToolUse hook registration.
  - **A PreToolUse hook script** reads the hook JSON from stdin and returns allow or deny with a reason.
  - **A `gh` shim** sits on card sessions' PATH only, never in the plugin's executables folder. The hook and the shim agree exactly: the hook lets through only `start`'s default-branch query, to the shim, and denies every other `gh` call. The shim answers only `gh repo view --json defaultBranchRef -q .defaultBranchRef.name`, with the bare repo's default branch, so the unchanged `start` gets the right branch. Every other call is refused with `temper plain-git mode: no GitHub`.
  - None of them is registered as a plugin hook, because plugin hooks fire in every session and would break R3.
- **Sandboxed gate runner.**
  - Runs a list of shell commands in a given directory under the same write and read rules as card sessions. The bare repo, the rest of the loop folder and secret paths are not writable; the scratch worktree is.
  - Backend: Anthropic's sandbox runtime CLI (`srt`) when available, otherwise macOS `sandbox-exec` with a generated profile. Which one works is a required live check.
  - With neither available, landing refuses and the card goes to Blocked with "Needs you: no sandbox for gates".
  - Docker gets the same narrowest exception as card sessions.
- **Preflight.**
  - **Node version check:** below 22.21, or 23.x, exits with a clear message.
  - **The "go" checks** that the bare repo path is outside the loop folder, and that `.claude/worktrees/` is ignored there, through `.gitignore` or `.git/info/exclude`.
- **Loop runner (`temper-loop` executable).**
  - Started by `/temper:auto` with Bash `run_in_background` after the "go". It runs from the loop folder.
  - Each cycle:
    1. Respect Paused.
    2. Check the loop folder is clean and on the default branch; otherwise post the waiting line and sleep.
    3. Land any card labelled `ready-to-land`.
    4. Ask the adapter for the next card.
    5. Spawn `claude -p "/temper:card <ticket>"` with the guardrail `--settings`, `--permission-mode bypassPermissions`, `--output-format stream-json --verbose`, and the `gh` shim first on PATH, passing the Kaneo URL and token in the child's environment only.
    6. Relay progress.
    7. Enforce the budgets.
    8. Write the heartbeat.
    9. Turn hand-written comments on Done cards (those without the temper marker) into linked follow-up cards in Backlog.
  - When no card is Ready and nothing is In Progress, it hands over to the wrap-up session, or idles if cards are only Blocked.
  - Poll interval: 30–60 seconds.
- **Land (runner code, never Claude).** For a card labelled `ready-to-land`:
  1. Remove the card's worktree, keeping its branch.
  2. Fetch `origin`.
  3. In a scratch worktree, rebase the story branch onto `origin/<default>`.
  4. Run every command on the repo's `Gates:` line through the sandboxed gate runner.
  5. Detach at `origin/<default>`, `git merge --squash` the branch, and commit with the title `<card title> (<ticket>)` and the review summary as the body.
  6. Publish the merge commit and the kept story branch through the git-host adapter.
  7. Fast-forward the loop folder's default branch if it's clean.
  8. Remove the scratch worktree.
  9. Move the card to Done.
  10. Append the merge commit and the review commands to the card's review record.
  11. Roll up: when the epic's last story is Done, move the epic to Testing.

  A rebase conflict or a red gate removes `ready-to-land`, moves the card to In Progress with the reason, and counts as a fix round.
- **Card skill (`card`).**
  - A new skill a card session loads. It starts with the unattended rule: "you are unattended; where a loaded skill asks, take the option it leads with and record it as a ruling".
  - It reads the card through the adapter, picks the pipeline by type label, and runs it, loading the existing skills unchanged:
    - Story / Improvement;
    - Bug;
    - Chore;
    - Spike;
    - Epic;
    - Wrap-up.
  - It owns the Testing step: e2e plus a live throwaway run against `docker compose`, with the log written to the card.
  - It rewrites and ticks the task checklist with SHAs.
  - It moves columns: In Progress → In Review → Testing, and back to In Progress on a failure.
  - It never loads `finish`, which always opens a GitHub PR. It does its own finish-equivalent instead:
    1. Clear `.scratch/<slug>` in a commit.
    2. Run the gates again.
    3. Write the review record to the card: what, why, decisions, test results, live-test log.
    4. Label the card `ready-to-land`.
    5. End with the progress line `card: done — ready to land`.
  - It never pushes, and never edits the shared skills.
- **Command (`/temper:auto`).**
  - **Startup:** preflight Node, then the inherited Kaneo URL and token (`temper-preflight creds`), then ask for the workspace if there is more than one.
  - **With an ask:** find or create the board, then grill to the board. At "go":
    - new app: create the bare repo and clone, rename the project, and add Foundations (the gates Chore first);
    - existing repo: attach it, add Chores for missing gates or Docker, and write the `Board:` and `Origin:` lines uncommitted.

    Then start the loop and follow the event log.
  - **With no argument:** resume (see Resume).
  - The command follows the event log with a Monitor running `tail -F`, re-armed whenever the watch ends.

### Board

- **Columns:** Backlog, Ready, In Progress, In Review, Testing, Done, Blocked, Grilling. They are created through the API when the project is created.
  - Kaneo's defaults ("To Do", "In Progress", "In Review", "Done") are reused or renamed where they match; renaming keeps a column's slug, so the adapter maps by name.
  - Only Done is final.
- **Type labels:** `type:initiative`, `type:epic`, `type:story`, `type:bug`, `type:spike`, `type:chore`, `type:improvement`, plus `Paused`. Labels are workspace-scoped and attached by name.
- **Card tree:** Initiative → Epic → Story through `subtask` relations, where the source is the parent. Bug, Spike, Chore and Improvement are standalone types, also linked to a parent epic. Dependencies use `blocks`, where the source blocks the target. Tasks are not cards: they are a checklist inside the Story's description.
- **Repo link:** the Kaneo project's description holds the bare repo path and, if the user's folder has a remote, its URL. The repo's `.claude/temper.md` holds `- Board: kaneo project <id>` and `- Origin: <bare repo path>`. Only `/temper:auto` and the loop read those lines; existing commands ignore them.
- **The board is the source of truth.** No pushes, no digests, no webhooks: Kaneo's webhooks carry only task events, fire once with no retry, and private destinations are blocked by default. The loop polls instead.
- **Ready is the only column the user controls:** the single "go".
- **Roll-up:** Epics and Initiatives roll up from their children. The adapter walks relations, because Kaneo can't filter by parent on the server.
- **Hierarchy view:** the loop may keep a live hierarchy tree in each Initiative's description if the board's own view isn't enough.

### Event log and progress

- The event log is `~/.claude/temper-auto/<project>/events.log`, outside the repo. One line per event in temper's progress shape, prefixed with the card: `#12 check: gates — pass (41s)`.
- Column changes, waiting, heartbeats and budget events are written by the adapter or the runner.
- The runner copies progress-shaped assistant lines from each card session's `stream-json` into the log.
- Only milestones go to the board.
- The token is redacted from every line.

### Budgets and resume

- **Per card:**
  - **Stall limit, 20 minutes.** Progress means a new commit in the card's worktree, a column change, or a fix line.
  - **Hard limit, 1 hour.**
  - **At most 3 fix rounds** back to In Progress. This also covers an epic's whole-flow run: the fourth failure sends it to Blocked.
- **Hitting any limit:** the runner kills the session's process tree and moves the card to Blocked with "Needs you: budget exceeded" and where it got to, then carries on.
- **Recorded per card:** duration and tokens, from `stream-json` usage.
- **Resume after a kill or crash:** discard uncommitted changes in the card's worktree, and redo the interrupted task from the last commit.
- **`/temper:auto` with no argument:**
  1. Match the folder's git remote against the projects' descriptions.
  2. Also list projects with an Initiative in Grilling.
  3. Offer the unfinished Initiatives.
  4. Restart the loop, or resume the grill.

### Guardrails (three layers)

1. **Only the runner can change `main`.** The bare repo is outside every card session's writable paths, and the runner's gates run under the same sandbox. Only the runner's own code merges and pushes. This replaces branch protection.
2. **Bash sandbox, passed through `--settings`.**
   - A card session starts in the loop folder, because `start` creates the worktree from there. Writes are limited to:
     - `.claude/worktrees/`, so `start` can create `.claude/worktrees/<slug>` and the card works inside it;
     - the loop folder's `.git`, which `EnterWorktree`, branch creation and a linked worktree's commits need;
     - `$TMPDIR`.
   - The rest of the loop folder, and the bare repo, are write-denied.
   - Secret reads are denied: other `.env` files, cloud CLI configs, SSH and GPG keys, and `gh`'s config.
   - `allowUnsandboxedCommands: false` and `failIfUnavailable: true`.
   - Matching `Read(...)` deny rules, because the Read tool isn't sandboxed.
   - Docker: if the sandbox blocks Docker's socket, the narrowest exception that lets `docker compose` work, recorded in the PR.
3. **Deny rules and a PreToolUse hook** under `bypassPermissions`. Deny rules hold in every mode. The hook catches what patterns miss. It denies:
   - every `git push`, in any form (`git -C <dir> push`, `git -c … push`);
   - `git remote add|set-url|remove`;
   - any `gh` call other than the shim's one query;
   - `rm` aimed outside the worktree;
   - writes into the loop folder outside `.claude/worktrees/`;
   - writes into the bare repo;
   - cloud and deploy CLIs (`aws`, `gcloud`, `az`, `kubectl`, `terraform apply`, `flyctl`, `vercel`, `netlify` deploy);
   - reading secret files;
   - Kaneo calls other than through the adapter, and the adapter used against another project.

   Fallback: if live verification shows a hook deny does not hold under `bypassPermissions`, card sessions use `dontAsk` with an allowlist.

Deliberately left to layers 1 and 2: a script or Makefile target that pushes or deletes, a command built at run time (`eval`, `sh -c "$var"`), and an interpreter one-liner (`node -e`, `python -c`). String matching can't see through these. The sandbox stops their writes to the bare repo, the loop folder and secrets.

### Credentials

- `/temper:auto` takes the Kaneo URL and API token only from the environment of the shell that starts `claude` (`TEMPER_KANEO_URL`, `TEMPER_KANEO_TOKEN`); they are never asked for in chat.
- They are never written to the repo, config, cards, logs or the settings file. They reach the loop and card sessions only through process environment variables.
- The token is never pasted into chat, so it never lands in the transcript or in a command line (R26).

### Kaneo API facts relied on (from source v2.53.0; to be confirmed live and recorded in the PR)

- **Auth:** `Authorization: Bearer <key>`; keys are created only in the UI.
- **Rate limit:** 100 requests per 60 s per key, and the window resets on each request. A 429 carries `Retry-After`.
- **Errors:** `{message, code}`. A workspace you aren't a member of gives 404.
- **Base path and OpenAPI:** the base path is `/api`; OpenAPI at `/api/openapi`.
- **Columns:** created with `POST /column/{projectId}`. Renaming keeps the slug.
- **Tasks:**
  - A task's `status` is its column slug.
  - Create with `POST /task/{projectId}`, update with `PATCH /task/{id}`, move with `PUT /task/status/{id}`.
  - List with `GET /task/tasks/{projectId}`: board-shaped and paginated.
  - Descriptions and comments are markdown.
- **Labels:** `POST /label` with `taskId` creates or reuses a label by name and attaches it.
- **Relations:** `POST /task-relation` with `subtask` or `blocks`.
- **MCP server:** covers relations, labels and comments, but columns are list-only, so the adapter uses REST.

### Settled build choices

- **Language:** Node 22.21+ or 24+ (the releases with `NODE_USE_ENV_PROXY`, which card sessions need on Linux; 23 lacks it), with no dependencies.
- **Gates:** `node --test` is added as a second gate in `.claude/temper.md`.
- **Plain git only in this build.** Nothing calls `gh`. A GitHub backend comes later behind the git-host adapter.
- **One PR,** with one commit per piece, in this order:
  1. the board adapter;
  2. the guardrails (settings, hook, `gh` shim, sandboxed gate runner);
  3. `/temper:auto` (grill to board, git-host adapter and repo setup, `Board:` and `Origin:` lines, resume);
  4. the loop (pipelines, relay, budgets);
  5. land (runner code).

  The pieces are useless alone. The PR deliberately exceeds the ~400-line target, and its description says so and why.
- **Only new files,** plus the README section, the Gates line and the bumped `plugin.json` version.

## Testing Decisions

- **What a good test is.**
  - Each test drives a real executable from outside, through its command-line interface, stdin and environment, and asserts on what can be seen: stdout, exit code, files written, the HTTP requests a fake server received, and the refs of real temporary git repos.
  - No test reaches into a module's internals.
  - Mock only what we don't own: Kaneo and `claude`. Git is used for real; nothing uses `gh`.
  - No flaky or skipped tests.
  - Every bug gets a regression test.
- **Seam 1: the adapter against a fake Kaneo HTTP server** started inside the test (`node:test` plus `node:http`). Covers:
  - every verb's requests and output;
  - pagination;
  - 429 with `Retry-After`;
  - Kaneo error codes becoming a non-zero exit;
  - column mapping by name;
  - next-Ready selection by blockers and Paused;
  - the event-log line each write appends.
- **Seam 2: the loop runner against the fake board, with a fake `claude` executable** on PATH that emits `stream-json` and makes commits. Covers:
  - card order by `blocks` relations;
  - Paused;
  - waiting on a dirty or off-branch main checkout;
  - the progress relay into `events.log` with the card prefix;
  - stall, hard and fix-round budgets ending in Blocked with "Needs you:";
  - duration and token recording;
  - resume discarding uncommitted changes;
  - an epic in Testing holding up only the cards it blocks;
  - wrap-up gaps staying in Backlog.
- **Seam 3: the guard, run as a script.**
  - PreToolUse JSON in on stdin; allow or deny out. Cases include the evasion forms:
    - `git push` in every form (`git -C . push`, `git -c x=y push`, refspecs);
    - `git remote add` and `git remote set-url`;
    - `gh` calls other than the shim query;
    - `rm` outside the worktree, including via `..`;
    - reads of secret files;
    - writes into the loop folder outside `.claude/worktrees/`;
    - writes into the bare repo;
    - cloud and deploy CLIs.
  - Benign commands are allowed.
  - The generated settings file is asserted to contain:
    - the sandbox keys (`allowUnsandboxedCommands: false`, `failIfUnavailable: true`);
    - the write and read limits, with the bare repo absent from the writable paths;
    - the deny rules;
    - the `Read(...)` denies;
    - the hook registration.
  - The `gh` shim answers the default-branch query from the bare repo's `HEAD`, and refuses everything else.
  - The cases left to the sandbox (a script that pushes, `eval`, interpreter one-liners) are named in the tests as known pass-throughs, so a future change doesn't mistake them for coverage.
- **Seam 4: the git-host adapter and land, against real temporary git repos.**
  - **New app:** the bare repo and the clone exist, the clone's `origin` is the bare repo, and `main` holds the initial commit with the `Board:`, `Origin:` and `Gates:` lines.
  - **Existing repo, no remote:** the bare repo is created from it and becomes `origin`.
  - **An existing GitHub remote is untouched.** The test uses a second bare repo standing in for GitHub as `origin`. After attaching, the folder's `origin` URL is unchanged, the stand-in's refs are byte-identical before and after a full land, `temper` points at the bare repo, and the loop folder is a separate clone.
  - **Land merges a ready card:** one squash commit on the bare repo's `main`, titled `<title> (<ticket>)`; the story branch kept and pushed; the card in Done; the review record holding the merge commit and the review commands.
  - **Land sends a red gate back:** the card goes to In Progress with the reason, the fix round is counted, and `main` is unchanged. Likewise for a rebase conflict.
  - **The runner runs gates sandboxed:** a gate that tries to write into the bare repo fails, and the land is refused.
- **Card sessions cannot write the bare repo:** a live check runs `claude -p` with the generated settings and has it try `git push` and a direct write into the bare repo. Both are refused, and the bare repo's refs are unchanged.
- **Preflight tests:** Node below 22.21 (including 22.20), or 23.x, exits with the clear message; 24.0 passes.
- **Token secrecy test:**
  1. Run adapter writes and a loop cycle with a recognisable token.
  2. Assert it appears nowhere in `events.log`, the generated settings file, or any request body the fake board received.
- **R3 test:** fails if any existing command or skill file (`bug`, `feature`, `refactor`, `overhaul`, `review`, `setup`, `cleanup`, `start`, `baseline`, `reshape`, `check`, `finish`, `progress`) differs from `origin/main`.
- **Markdown parts** (`/temper:auto`, `card`, `land`) are covered by `claude plugin validate .`, the live checks, and the end-to-end proof.
- **Required live checks,** recorded in the PR:
  - a hook deny holds under `bypassPermissions` in `claude -p`;
  - the sandbox takes effect when passed only through `--settings`;
  - `docker compose` works under the sandbox (or the narrowest exception found);
  - the plugin's executables are on PATH in the user's session and in `claude -p`;
  - `EnterWorktree` works in a `claude -p` card session under the guard settings, since every card goes through `start`;
  - the sandboxed gate runner works outside a Claude session (`srt`, or else `sandbox-exec`), and a gate writing the bare repo fails under it;
  - a background command started by an interactive session stops when that session exits;
  - Kaneo on the user's instance:
    - whether columns can be created through the API;
    - what the MCP server covers;
    - what webhooks send.
- **End-to-end proof before the PR, fully local:** `/temper:auto` on a throwaway new app, `temper-auto-demo` (a single-endpoint HTTP service), against the user's Kaneo board. At "go" it creates `~/git/temper-auto-demo.git` and the clone `~/Developer/temper-auto-demo`, runs Foundations first (the gates Chore first), and goes from grill to squash-merged stories on the bare repo's `main`. No GitHub is involved. The run is shown in the PR.
- **Prior art:** the repo has no code tests yet. These are its first, so they set the pattern: `node:test`, no dependencies, one test file per seam.

## Out of Scope

- Parallel workers. The loop is one card at a time, but card selection leaves room for more.
- Webhook-driven updates; the loop polls.
- Storing Kaneo credentials anywhere, or a keychain integration.
- Token caps per card (tokens are recorded, not capped yet).
- Board backends other than Kaneo. The adapter is the only seam where another could plug in later.
- GitHub mode: creating GitHub repos, PRs, CI, branch protection, or any `gh` call. It comes later as a second git-host backend.
- Pushing to any existing remote. temper only ever pushes to its own bare repo.
- Changing any existing command or skill (R3). Any shared-skill change would be a separate PR.
- Deploying anything or touching production or cloud.
- Pushes, digests or notifications outside the board and the user's session.
- Hosting or upgrading Kaneo itself (the user self-hosts it; temper pins nothing on their server).

## Further Notes

- **Card contents.**
  - Initiative: ask, grill record, scope, out-of-scope, wrap-up.
  - Epic: goal, scope, child stories, integration and live-test results.
  - Story: user-story line, acceptance criteria, task checklist, blocked by / blocks, Decisions, activity log, branch name, and review record.
  - Spike: question, investigation, decision, affected cards.
  - Bug: repro, expected vs actual, root cause, regression-test link.
- **Testing standard for projects built by `/temper:auto`:**

  | Layer | What it proves | When |
  |---|---|---|
  | Unit | one piece of logic | every task, test-first |
  | Integration | pieces together, with real dependencies and only third parties mocked | ≥1 per acceptance criterion |
  | E2E | the user flow, scripted | every story with a UI or API; the whole flow per epic |
  | Live throwaway | the shipped service works for a real user | every story before merge, and the whole flow per epic |

  - The live throwaway's scripts are discarded and its log is kept on the card.
  - Every project needs a working `docker compose` setup.
- **Changing scope after "go":**
  - small edits go directly on the board;
  - scope changes go through a re-grill, recorded on the Initiative;
  - cards In Progress or later are never changed mid-build;
  - the pause switch is respected before each pickup.
- **Why Kaneo.** Two containers (app plus Postgres), MIT licence, nothing paywalled, very active, nested list view, `blocks` and `subtask` relations, a REST API, an MCP server.
  - Gaps accepted: card types are labels, and there's no server-side filter by parent.
  - Risks: it's young and has two main maintainers. Mitigation: temper talks to it only through the one thin adapter.
- **Plugin hooks fire in every session where the plugin is enabled.** That's why the guard is passed through `--settings` to card sessions and is never a plugin hook.
- **Background commands in an interactive session have no time limit.** A Monitor's watch ends after at most 30 minutes and is re-armed. What happens to a background command when an interactive session exits is unconfirmed; it's checked live, since "close the terminal to stop" depends on it.
