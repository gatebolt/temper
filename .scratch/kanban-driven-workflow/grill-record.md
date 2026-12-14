# Kanban-driven temper — design decisions

Grill session, 2026-12-13. Discussion only; nothing implemented. Proposed slug: `feat/kanban-driven-workflow`.
Becomes temper's first Initiative card once the Kaneo board is running.

## The ask

Describe a bug, feature, improvement or new app idea. Claude grills until it understands, documents
everything on a self-hosted kanban board, breaks the ask into cards, then builds them unattended.

## Fixed requirements

- **R1 — No input after requirements.** Once the card tree is agreed, Claude never waits on the user.
  Claude merges its own clean PRs.
- **R2 — Small, reviewable PRs.** Every PR must be understandable on its own, months later.
- **Goal — good-quality software, not hacky.** Drives the Definition of Done and testing standard.
- **R3 — Don't break the current workflow** (added 2026-12-14). `/temper:bug`, `feature`, `refactor`,
  `overhaul`, `review`, `setup`, `cleanup` keep working exactly as now. Board mode is a new command that
  **wraps** the existing skills; it never modifies them. Existing skills (`start`, `baseline`, `reshape`,
  `check`, `finish`, `progress`) stay unchanged; all new behaviour lives in new files (the new command, the
  loop, the board adapter, a board-only `land` skill that rebases, waits for CI, squash-merges and moves the
  card after `finish` opens the PR). The loop, not the shared skills, writes the card activity log. If a
  shared skill truly must change, it's a separate small PR proving the current commands behave the same.

## Shape

- **One entry point, `/temper:auto`** grills, writes cards, and routes each card through the existing
  pipeline for its kind. `/temper:bug`, `feature`, `refactor`, `overhaul` stay usable standalone and keep
  stopping at the PR.
- **Hierarchy:** Initiative → Epic → Story → Task. Sub-tasks are checklists inside a task.
  Standalone types: Bug, Spike, Chore, Improvement. Feature level dropped.
- **Story vs Task:** a story is user value with acceptance criteria; a task is one technical step.
- **One PR per Story** (and per Bug, Chore, Improvement). Tasks are commits. Spikes produce a written
  finding and no PR.
- **PR size:** target ~400 hand-written changed lines (tests, lockfiles, generated files, migrations
  excluded). Hard ceiling 2,000. Past the target needs a written reason in the PR. Oversized stories split
  at planning; a story that grows mid-build ships at the last clean task, the rest becomes a linked new story.

## Decisions Claude makes unattended

- Small calls: decide, record on the card and in the PR (decision, reason, alternatives), carry on.
- Hard-to-undo calls (data model others build on, paid services): become a Spike first — research,
  decide, record, then build.

## Definition of Done

- **Task:** unit test written first, seen failing, now passing; gates green; checklist ticked.
- **Story:** all tasks done; every acceptance criterion proven by an integration or e2e test linked on the
  card; live throwaway test passed with log on card; `check` clean, every review finding fixed or answered
  (tests reviewed too); ≥90% changed-line coverage; no skipped or flaky tests; size rule met; PR
  description gives what, why, decisions, and links the card; CI green on the PR.
- **Epic:** all stories done; whole flow passes as committed e2e tests and a live throwaway run.
- **Initiative:** all epics done; wrap-up on the card (built, decisions, gaps); gaps become Backlog cards.

## Testing standard

| Layer | Proves | Kept | When |
|---|---|---|---|
| Unit | one piece of logic | committed | every task, test-first |
| Integration | pieces together, real deps, mock only third parties | committed | every story, ≥1 per acceptance criterion |
| E2E | user flow, scripted | committed | every story with UI/API; whole flow per epic |
| Live throwaway | the shipped service works for a real user | scripts discarded, log kept on card | every story before merge; whole flow per epic |

- Live throwaway: `docker compose up` the service as it ships with real deps, use it like a user (browser,
  curl, CLI), run the acceptance criteria then try to break it, tear down, log on card. Findings get a fix
  plus a committed regression test before merge.
- Rules: test behaviour not internals; mock only what we don't own; regression test for every bug; no
  flaky/skipped tests; ≥90% changed-line coverage; review panel reviews the tests.
- Every project needs a working `docker compose` setup.

## Board flow

- Columns: **Backlog → Ready → In Progress → In Review → Testing → Done**, plus **Blocked**, plus a
  **Grilling** state for Initiatives being grilled.
  - In Progress: tasks built test-first, gates green.
  - In Review: PR open, review panel on code and tests, findings fixed.
  - Testing: e2e plus live throwaway against Docker, log written, CI green. Testing after Review so the
    live test checks exactly what merges.
  - Failures in Review or Testing go back to In Progress.
- Ready is the only column the user controls (the single "go" at the end of the grill).
- Epics and Initiatives roll up from their children; an epic enters Testing for its integration run when
  its last story is done.
- Blocked cards lead with a **"Needs you:"** line. The loop carries on with any card not depending on them.
- **The board is the source of truth.** No pushes or digests; the user looks at the board.

## Running it

- **Grill** happens interactively in Claude Code, one question at a time, written to the board live:
  Initiative card in Grilling, draft cards appear in Backlog as the picture forms. The final "go" approves
  the tree (and, for a new app, the project setup) and moves it to Ready.
- **Build loop:** local, board-driven, a fresh Claude session per card. One card at a time, picked by
  recorded blocked-by dependencies (room for parallel workers later).
- **Running `/temper:auto`** (decided 2026-12-14): one session per project, in the project's folder; board
  found via the `Board:` line. The "go" starts the loop in the background of that session (terminal stays
  open). Live one-line updates in the session in today's `progress` shape, prefixed with the card
  (`#12 check: gates — pass (41s)`), plus a line on every column change; the same events go to the card's
  activity log, plus a heartbeat on the Initiative. Stop gently with a "Paused" label on the Initiative
  (finishes the current card first) or at once by closing the terminal. Resume: any new session in the
  folder, `/temper:auto` with no argument, offers unfinished Initiatives and continues a half-done card
  from its last committed task. `/temper:auto "<ask>"` starts a new ask.
- **Per-card pipelines** (the card is the spec; no per-card grill):
  - Story / Improvement: `start` → `writing-plans` from the card → `subagent-driven-development` →
    `check` → Testing → `finish` → squash-merge.
  - Bug: `start` → `systematic-debugging` (root cause on card) → regression test → fix → `check` →
    Testing → `finish` → merge.
  - Chore: `start` → `baseline` → `reshape` → `check` → Testing → `finish` → merge.
  - Spike: no worktree/PR; `research` → finding and decision on card → affected cards updated.
- `finish` is unchanged; the board-only `land` skill merges and moves the card after it (R3). The loop writes a line to the card's
  activity log.
- **Merging:** squash. Title = story title + card ID; body = PR summary and decisions. Rebase onto latest
  main and pass CI again before merging; delete branch and worktree after.
- **Changing scope after "go":** small edits directly on the board; scope changes via a re-grill recorded
  on the Initiative; cards In Progress or later are never changed mid-build (follow-up card instead);
  pause switch respected before each pickup.

## New app / new project

- On "go", Claude creates a **private GitHub repo** (protected default branch, PRs and CI required) and a
  **new board** linked to it. Stack decided in the grill, or chosen by Claude with a recorded reason.
- First epic is always **Foundations** (Chores): skeleton, `docker compose`, all four test layers, CI,
  `/temper:setup`. Features start after Foundations is Done.
- Existing repo without a board: "go" creates the board, plus a Chore for missing Docker/CI.

## Card contents

- **Initiative:** original ask, full grill record, agreed scope and out-of-scope, wrap-up.
- **Epic:** goal, scope, child stories, integration and live test results.
- **Story:** "As a…, I want…, so that…"; acceptance-criteria checklist; task checklist; blocked by /
  blocks; Decisions; activity log; PR and branch links.
- **Spike:** question, investigation, decision, affected cards.
- **Bug:** repro steps, expected vs actual, root cause, regression test link.
- Every card: type label and parent epic, for filtering.
- The loop keeps a live hierarchy tree in each Initiative's description if the board's own view isn't enough.

## Guardrails for unattended sessions

- Allowed: files in the card's worktree; project commands (tests, build, `docker compose`); install declared
  deps; push own branch; open and merge own PR; read and write its own project's board.
- Never (enforced by settings and hooks, not prompt): force-push; push to main; change branch protection;
  touch other repos or boards; deploy or touch production or cloud; secrets beyond a per-project local
  `.env`; spend money (becomes a Spike, then Blocked if truly needed); delete data outside its worktree
  and containers.
- Per-card budget (decided 2026-12-14): **stall limit 20 min without progress** (a task committed, a column
  change, or a review finding fixed); **hard limit 1 hour** per card; **at most 3 fix rounds** back to
  In Progress; tokens recorded per card, not capped yet. Hitting any limit sends the card to Blocked with
  "Needs you: budget exceeded" and where it got to; the loop carries on. Every card records its duration
  so the limits can be tightened from real numbers.

## Board: Kaneo

- Self-hosted by the user; temper needs only its URL and API token. One server, one board per project.
- **Repo ↔ board link:** a `- Board: kaneo project <id>` line in the repo's `.claude/temper.md` (decided
  2026-12-14). Only `/temper:auto` reads it; existing commands ignore it (R3). `/temper:auto` adds it at the
  "go" when it creates the Kaneo project (in Foundations for a new app; uncommitted for the user to commit in
  an existing repo, like `setup`). Missing line = no board yet, offer to create one. `/temper:setup` only
  changes confirmed fields, so it keeps the line.
- **Credentials:** `/temper:auto` asks for the Kaneo URL and token at the start of every session (decided 2026-12-14); never stored in the repo, config, cards or logs, and passed to loop sessions via their environment. Pasted tokens land in the local transcript; accepted for now since everything is local.
- **Why Kaneo:** lightest serious option (2 containers: app + Postgres), MIT, nothing paywalled, very
  active (repo created 2024-12-31, v2.52.0 on 2026-12-10, ~10k stars), nested list view shows hierarchy,
  blocks/subtask relations, webhooks, MCP server.
- **Gaps accepted:** card types are labels; no server-side filter by parent (the loop walks relations for
  roll-ups).
- **Risks:** young and fast-moving, two main maintainers. Mitigations: pin the Kaneo version; temper talks
  to the board only through one thin adapter (next Ready card, move, comment, link, label).
- **Verify at build time:** whether project columns can be created via the API; whether the MCP server
  covers relations.
- Considered: OpenProject (meets everything, too heavy), Vikunja (no types, no tree view), It's a Plan
  (best fit on paper, single maintainer, upsell), Plane CE (types paywalled), Redmine + Board+ (dated, tree
  only in Gantt); others ruled out.

## Board requirements (for reference)

Open source, Docker self-host; multiple boards and create via API; custom columns; types or labels;
parent/child ≥3 levels; blocked-by links; markdown, checklists, comments; full API; actively maintained.
Nice: webhooks, cross-project overview, mobile view, simple deployment.

## Building it (decided 2026-12-14)

- **One PR** via `/temper:feature`, **one commit per piece**, in order: Kaneo adapter → guardrails →
  `/temper:auto` (grill to board, project creation, `Board:` line, resume) → loop (per-card pipelines,
  relayed progress, budgets) → `land`. Pieces are useless alone, so no partial merges to main.
- Only new files (R3); bump `plugin.json` version.
- Verify Kaneo facts against the user's instance and record them in the PR.
- Before the PR: prove it end to end with `/temper:auto` on a small throwaway ask, grill to merged PR.

## Feature grill, 2026-12-14 (build decisions)

- Code: Node ≥22 LTS, no dependencies, `node:test`; add `node --test` to the Gates line. `/temper:auto` checks the Node version at startup and stops with a clear message. README documents Node as a requirement of `/temper:auto` only.
- Board writes poll every 30–60 s, respect `Retry-After`; no webhooks.
- Guardrails, three layers, passed to card sessions only via `claude -p --settings` (never plugin hooks — those fire in every session, breaking R3):
  1. GitHub branch protection, checked at "go": PR required, required status checks with "up to date before merging" (strict), no force-push, include administrators, no mandatory approving review (own PRs can't be approved). Missing → refuse to start the loop, say why. New repos get it at creation.
  2. Bash sandbox: writes limited to the worktree (plus the main repo's `.git`), secret reads denied, `allowUnsandboxedCommands: false`, `failIfUnavailable: true`, plus `Read(...)` deny rules. Docker: required live test; if the socket is blocked, narrowest exception that lets `docker compose` work, recorded in the PR.
  3. Deny rules + PreToolUse hook under `bypassPermissions`. Required live test that a hook deny holds under bypass; fallback `dontAsk` + allowlist if not.
- Structure:
  - `bin/temper-board`: adapter CLI, only code that talks to Kaneo; each write also appends to the event log.
  - `bin/temper-loop`: Node runner started by `/temper:auto` with Bash run_in_background after "go". Polls; checks Paused; before each pickup checks the main checkout is clean and on the default branch, else waits and posts `auto: waiting — main checkout has uncommitted changes`; picks next Ready card whose blockers are Done; spawns `claude -p "/temper:card <ticket>"` with guardrail settings and `TEMPER_KANEO_URL`/`TEMPER_KANEO_TOKEN` in env only; enforces budgets (stall progress = new commit in card worktree, column change, fix line); heartbeat on Initiative.
  - Budget kill or crash: resume discards uncommitted changes in the card's worktree and redoes the interrupted task from the last commit.
  - `skills/card/`: per-kind pipelines and the Testing step; "unattended: where a loaded skill asks, take what it leads with and record a ruling". Slug = ticket ID + title words. Calls `skills/land/` after `finish`.
  - Progress relay: runner parses each card session's stream-json, copies progress-shaped lines as `#12 check: gates — pass (41s)` into `~/.claude/temper-auto/<project>/events.log`; the user's session follows it with a Monitor `tail -F`, re-armed when the watch ends.
  - Card activity logs get milestones only: column changes, PR opened, review verdict, live test log, merged, decisions.
  - Verify `bin/` is on PATH in the user's session and in `claude -p` card sessions; else call by full path.
- Grill and projects:
  - `/temper:auto "<ask>"` in a folder without a `Board:` line creates the Kaneo project at grill start (columns Backlog, Ready, In Progress, In Review, Testing, Done, Blocked, Grilling). Existing repo: repo URL in the project description.
  - Resume (`/temper:auto` no arg): match project description against the folder's git remote; also list any project with an Initiative in Grilling and offer it.
  - "go" for a new app: proposal includes clone folder (default `~/Developer/<app-name>`); create private repo + protection, clone there, loop runs from the clone; rename Kaneo project to the agreed name; `Board:` line written in Foundations.
  - Existing repo: "go" adds a Chore for missing Docker/CI; `Board:` line left uncommitted.
  - Workspace: used without asking if only one, else asked once per session. Labels `type:initiative|epic|story|bug|spike|chore|improvement`, plus `Paused`.
- Tasks are a checklist on the Story (cards are Initiative → Epic → Story via `subtask` relations, plus standalone types). Plan rewrites the checklist from `### Task N:` headings; each tick carries the short SHA (`- [x] Add reset_tokens table (a1b2c3d)`); changes to the grill's rough list get a one-line Decisions entry.
- Epic Testing: the loop picks up an epic as a card: start → whole-flow e2e tests → check → live throwaway against docker compose, log on card → finish → land (PR with the tests only; skipped if no new tests, log only). Bugs found become Bug cards blocking the epic. 3-fix-round budget applies; 4th failure → Blocked, "Needs you:". An epic in Testing holds up only cards blocked by it.
- Wrap-up: when all epics are Done, a short session writes the Initiative wrap-up; gaps go to Backlog and stay there, waiting for the user's "go".
- Tests for temper: `node:test` with an in-test fake Kaneo server; live checks: hook deny under bypass, sandbox via --settings, Docker under sandbox, bin on PATH, Kaneo columns/MCP/webhooks.
- Proof: `/temper:auto` on a throwaway new app, `temper-auto-demo` (single-endpoint HTTP service), created at "go", Foundations first, to merged PRs.
- PR: exceeds ~400 lines on purpose — pieces are useless alone, one PR, one commit per piece; say so in the PR. Spec must be self-contained; add a `/temper:auto` section to the README. Kaneo findings recorded in the PR.
