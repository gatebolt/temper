# TEMPER-98: temper behaves like a team

Triage: `ready-for-agent`

Source: the TEMPER-98 card on the TEMPER Kaneo board: its description (§1 to §10) and all its comments, including the 2026-12-21 rulings, the code design gate and the seam split recorded during the local grill. Where this spec and the card disagree, the newest user ruling wins. Build-time rules for the plan are in `build-notes.md` beside this file.

## Problem Statement

Today the watcher builds a whole card in one long headless session, and the model inside that session runs the process: it plans, builds, reviews, tests, fixes and decides when it's done. Every recent watcher failure lived inside that one session: TEMPER-82, 83, 91, 92 and 97, and ROW-50 ending mid-build.

The watcher also waits on the session: `cycle()` awaits `buildOne()` until the session ends. While a card builds, nobody polls the board, nobody can notice a stuck session, and no one can run alongside it.

The code itself is hard to change. The watcher is one 2,148-line file of 99 functions, and its tests drive whole processes, which is part of why `pnpm test` takes about 10 minutes.

The user can't see who is working on a card, why a model was picked, what anything costs, or why a card stopped. And when something goes wrong, the same session that broke things also diagnoses them, and sometimes "fixes" the tools.

## Solution

temper works like a small team. The user grills any ask with `/temper:team` (the renamed `/temper:project`, which now covers every size, from one bug to a whole project), sizes it in Fibonacci points, makes sure the repo has a QA file, and says **Go**. From there, the team builds it on its own. The user is involved only when there is a real problem, and merges every PR into main.

- **Short sessions, one role each.** Every stage is its own short session with one role: the Tech lead plans, Engineers build one task each, a Reviewer on a different model checks each task, QA runs the real product, the Check reviews the whole branch and only reports, and a read-only Investigator gathers evidence when something goes wrong.
- **Handoffs in files.** Each session reads only the card and the handoff files, writes its own handoff last, and posts one comment to the card naming its model, the reason for it, and its cost.
- **The watcher is the Flow lead.** It never waits on a session. It starts a session and keeps polling the board, checks on the session, and records each poll. It decides every next step from committed handoffs and its own counters, using pure decision logic that has no knowledge of Kaneo, git or Claude.
- **Ops is code.** Pushing, opening PRs and landing on project branches are done by code, never by a model.
- **A separate watchdog service** watches the watcher and the running session. It raises a flag for the Flow lead to act on and keeps one ticket per board.
- **Blocked cards wait for you.** A Blocked card holds one note with the questions, their options and a recommendation. Only the user's own `Answer:` comment unblocks it, and only the cards that depend on it wait.

## User Stories

### Grilling and Go

1. As the user, I want `/temper:team` to grill any ask, from one bug to a whole project, so that I have one command for handing work to the team.
2. As the user, I want `/temper:project` renamed to `/temper:team` with no alias, so that there is one name for it.
3. As the user, I want the grill to propose a Fibonacci size (1, 2, 3, 5, 8 or 13), with the anchors, for me to confirm, so that every card has an agreed size.
4. As the user, I want any 8 or 13 split with me during the grill, so that only cards of 5 or less are ever built.
5. As the user, I want the grill to decide after it ends whether the work is one card (its own branch and PR to main) or a project (an Initiative tree landing on a project branch, with one PR at the end), so that size picks the shape.
6. As the user, I want `/temper:team` to check for `.claude/skills/qa/SKILL.md` before Go and suggest `/temper:setup` if it is missing, so that QA always has instructions.
7. As the user starting a new app, I want `/temper:team` to accept "the QA file comes from card X" at Go, so that the foundations card can create the QA file.
8. As the user, I want `/temper:setup` to offer to write a starter QA file, so that new repos get one easily.
9. As the user, I want no plan approval after Go, so that the team runs on its own.
10. As the user, I want `/temper:work` left untouched, so that local work goes on as before. The command split is TEMPER-100.
11. As the user, I want cards with a `points:N` label, so that I can see each card's size on the board.
12. As the user, I want lines of code recorded but never used as a trigger, so that size stays a judgement in points.

### The Flow lead

13. As the user, I want the watcher to claim Ready cards and start each role in turn, so that a card moves through the team without me.
14. As the user, I want the watcher to keep polling the board, checking the session, and writing its poll to `status.json` while a session runs, so that it never stops listening.
15. As the user, I want at most one building session at a time, plus at most one investigator alongside it, so that the machine isn't overloaded.
16. As the user, I want each card to show a `role:<name>` label and a task count, so that I can see who has it and how far it has got.
17. As the user, I want the card's stage worked out only from committed handoffs, so that a crash never leaves the state ambiguous.
18. As the user, I want each session's handoff at its own path, `handoffs/<task>.<role>.r<round>.<session-id>.md`, with the session id coming from the watcher, so that an old `done` can never pass for a new round.
19. As the user, I want only the handoff of the session that just ran to count, so that stale files are never read as progress.
20. As the user, I want counters (fix rounds, questions, retries used, "still working" looks, the trail) kept in the watcher's board state file, so that they survive restarts.
21. As the user, I want each stage to have a written resume rule, so that a restart always picks up correctly.
22. As the user, I want a card the old flow left In Progress, with no handoffs, to start at the Tech lead, so that the cutover needs no migration code.

### The Tech lead

23. As the user, I want the Tech lead (Opus) to plan from the card, treating the card as the spec, so that there is no separate spec step.
24. As the user, I want the plan to have fixed lines per task (`### Task N: <name>`, `- Model: <Haiku|Sonnet|Opus> — <reason>`, `- Files: <paths>`), so that code can read the plan.
25. As the user, I want task models picked by difficulty (exact code: Haiku; described in words or several files: Sonnet; design or risky: Opus; unsure: Sonnet), with the reason posted, so that cost matches the work.
26. As the user, I want the Tech lead to re-estimate points at planning, and to estimate cards that have none, so that cards that skipped the grill are still sized.
27. As the user, I want anything over 5 points, at planning or later in the build, to become a size question for me, so that the team never resizes on its own.
28. As the user, I want a card that grows into a project to become the parent, with its dependents re-linked to the new last card and the drafts placed in Grilling for my Go, so that resizing is clean.
29. As the user, I want the Tech lead to find a bug's root cause and show the failing test failing in its handoff, so that a bug fix is proven test-first.
30. As the user, I want the Tech lead to run Spikes, so that research has an owner.
31. As the user, I want the Tech lead to judge repeated questions and decide Path C questions it can, so that I'm asked only what it can't settle.

### Engineers and Reviewers

32. As the user, I want one Engineer session per task, writing code, running targeted tests and updating the docs that ship with it, then committing with test evidence, so that each task is small and checkable.
33. As the user, I want a bug's failing test committed together with its fix, so that history shows both.
34. As the user, I want a Chore to run targeted tests after each move, with the full gates run once at the check, so that refactors stay green without slow runs.
35. As the user, I want a Reviewer that checks each task's diff against the plan, reading the Engineer's evidence instead of rerunning it, so that each task is reviewed cheaply.
36. As the user, I want the Reviewer to be Sonnet at least, Opus for large or risky tasks, and always a different model from the Engineer, except that an Opus Engineer gets an Opus Reviewer in a fresh session, so that review is independent.
37. As the user, I want minor findings sent to the PR and only blocking ones to start a fix round, so that small things don't loop.
38. As the user, I want each fix round to step up one model (Opus stays Opus), and the fix to be reviewed one model up as well, Opus at most, so that repeated trouble gets more capability.
39. As the user, I want a task sent to the Tech lead, then to me, on the same finding after 2 rounds or any finding after 3, whichever comes first, so that fix loops end.

### QA

40. As the user, I want QA (Sonnet) to check the card's acceptance criteria on the running product using the repo's QA file (L1), so that cards are proven to work, not just tested.
41. As the user, I want QA screenshots attached to the card, so that I can see what it saw.
42. As the user, I want feature journeys checked when an Epic's last Story lands (L2), with results on the Epic, so that stories work together.
43. As the user, I want the whole-app e2e and regression run at the Initiative wrap-up (L3), with results on the Initiative, so that the project as a whole works.
44. As the user, I want QA L2 and L3 to run in a session the Flow lead starts on the project branch's checkout, so that they test what will merge.
45. As the user, I want a failure after cards have landed to become a new Bug card that blocks its Epic or Initiative, so that regressions are tracked.
46. As the user, I want a second failure at the same QA level to go to the Tech lead, then me, with no new Bug card, so that QA can't loop.
47. As the user, I want the QA file checked on `origin/main` when a card is claimed, with a missing file treated as Path A, so that no card builds without one.
48. As the user, I want the card to bring in its base (the project branch head, or main for a single card) before QA L1, so that QA tests current code.

### The check

49. As the user, I want one whole-branch check, with the gates run once and the review panel (including Security as a seat), that only reports, so that every change is reviewed and nothing is changed unreviewed.
50. As the user, I want a failing check to go through an Engineer fix round, the Reviewer, QA again for the affected criteria, then the check again, so that QA always matches the final code.
51. As the user, I want a second failing check to go to the Tech lead, then me, so that it can't loop.

### When something goes wrong

52. As the user, I want a role that can't finish its own job to write only the raw error and stop, so that it doesn't guess. Red tests during normal work are not a failure.
53. As the user, I want an independent, read-only Investigator (Sonnet) to gather evidence and report the cause, the evidence and what it affects, with required `path: A|B|C` and `affects: this card|every card` fields, so that the path is decided by evidence.
54. As the user, I want Path A (a broken tool: anything outside the repo's tracked files) to come to me, with AI never fixing tools, and the watcher pausing if every card is affected, so that tools stay mine.
55. As the user, I want Path B (the product fails: anything in the repo) to give the Engineer one fix round, then the Tech lead, then me, so that product failures are fixed in order.
56. As the user, I want Path C (a decision is needed) to go to the Tech lead, then me, so that decisions are made at the right level.
57. As the user, I want problems to go only upward, each role to see a question once, and at most 2 hops before me, so that escalation is short.
58. As the user, I want caps of 3 questions per task and 3 per card, set in settings and reset by my answer, so that questions are bounded.
59. As the user, I want at most 3 "still working" verdicts in a row on a quiet session, with the next one required to be "stuck", so that a dev server or watch-mode runner can't hold a card for ever.
60. As the user, I want a dead session retried once, with leftover uncommitted work saved as a WIP commit and the retry told so, then the card sent to me, so that crashes recover without loops.
61. As the user, I want a quiet session (15 minutes) to trigger only an evidence-based investigation, never a guess, so that slow work isn't killed.
62. As the user, I want any stall limit below 15 minutes raised to 15, so that the evidence rule always applies first.
63. As the user, I want a Claude usage limit or API outage recognised by code, to pause the watcher until the reset with one posted line, and never to count as a failure or a retry, so that outages don't block cards.
64. As the user, I want `git status` recorded before each session, and build output and screenshots kept in ignored paths, so that worktrees stay clean.

### The user and the board

65. As the user, I want a Blocked card to carry one note with its questions, options and a recommendation, so that I can answer quickly.
66. As the user, I want only my own comment starting `Answer:` to unblock a Blocked card (never the bot's, never on a `watchdog` card), with the answer going to the top role in the trail, so that unblocking is deliberate.
67. As the user, I want moving a Blocked card to Ready with no `Answer:` to retry the stuck role once, and the card to come back if the same problem returns, so that I can say "try again".
68. As the user, I want Backlog to park a card and Done to close it with nothing built, so that board moves mean what they say.
69. As the user, I want a card Blocked by a pause to need only `temper resume`, so that pauses are easy to clear.
70. As the user, I want "changes requested" or my review comments on a PR to start a fix round (Engineer, Reviewer, QA if affected, check), after which Ops pushes, so that PR review feeds back into the team.
71. As the user, I want merging main into the branch locally allowed for conflicts, with only merging into main left to me, so that branches stay current.
72. As the user, I want a finished Spike to go to Blocked with options and a recommendation, and its dependents to wait for my `Answer:`, so that research conclusions are mine to choose.
73. As the user, I want only cards that depend on a Blocked card to wait, so that the rest of the board keeps moving.
74. As the user, I want each role's cost on its handoff comment, plus a running total on the card, with no ceiling added, so that I can see spend.
75. As the user, I want board writes batched to stay under Kaneo's 100 requests a minute, so that the board never throttles the watcher.
76. As the user, I want `temper limits` left as it is, off by default, so that no new budgets appear.

### Projects

77. As the user, I want main merged into the project branch at each Story landing, so that the final PR doesn't drift.
78. As the user, I want a landing conflict on the project branch treated as Path B, so that conflicts are fixed like product failures.
79. As the user, I want a Story's `.scratch/<slug>/` deleted in its last commit before it squash-lands, and a single card's deleted before its PR, so that handoffs never reach main.

### The watchdog

80. As the user, I want a separate watchdog service that spots anything stuck, including the watcher itself (from the polls recorded in `status.json`), so that a frozen watcher is noticed.
81. As the user, I want the watchdog to write a flag file that the Flow lead reads on its next poll and acts on, by starting the Investigator, so that only the Flow lead runs sessions.
82. As the user, I want one watchdog ticket per board, with a checklist of open issues, closed when all are resolved and never reopened, with the next problem getting a new ticket, so that problems are tracked in one place.
83. As the user, I want only the watchdog to write its ticket, and when Kaneo is down to log to `temper logs` and `temper status` and retry the ticket later, so that nothing is lost.
84. As the user, I want the watchdog installed, removed and reported together with the watcher, so that it runs wherever the watcher does.

### Code quality and proof

85. As the user, I want the Flow lead's decisions behind a pure interface (state and event in, next action out, with no processes and no Kaneo, git or Claude), so that every scenario is a fast unit test and the decisions can change without touching the I/O.
86. As the user, I want short files with one job each, and no file like today's 2,148-line watcher, so that the code is easy to read, test and change.
87. As the user, I want parts that talk only through defined contracts (handoffs, the investigator's report, the plan's fixed lines, `status.json`, the flag file), so that each part can change without breaking the others.
88. As the user, I want the agreed code design checked against the final code, with every difference listed in the PR, so that the design I approved is the one that ships.
89. As the user, I want one eval suite per role, run on demand or before a release, so that role skills can be measured.
90. As the user, I want a live rowember run after merge and release (TEMPER-101), so that the team is proven on a real repo.

## Implementation Decisions

- **The build is replaced outright.** The single-session card build goes, along with the `/temper:card` skill and the watcher's use of Superpowers' build loop. snrdev-temper-01 is the only watcher machine, so there is no fallback or flag.
- **One skill per role:** Tech lead, Engineer, Reviewer, QA, Check and Investigator. Each skill reads the card and the handoff directory, does one job, writes its handoff last (ending with `done`), and prints what the watcher needs to post one comment. Ops is code, not a skill. Bug, Chore and Spike follow their local processes inside these roles.
- **The Flow lead's decision core is pure.** It is a function of state and an event (the board's cards and comments, the latest handoff, a session that ended or went quiet, a watchdog flag, a pause, a limit), returning the next action (start a role with a model, block with questions, post, label, move, push, open a PR, land, pause, retry, start the Investigator, or wait). It has no knowledge of Kaneo, git, processes or Claude. A thin shell runs those actions and feeds the results back as events. The plan's `## Code design` defines the exact types.
- **A watcher loop that never waits.** Sessions are tracked child processes, never awaited by the cycle. Every 30 to 60 seconds the loop polls the board, checks the session, and records the poll in `status.json`.
- **Handoff contract:**
  - Path: `.scratch/<slug>/handoffs/<task>.<role>.r<round>.<session-id>.md`. Each file has the role's required fields and ends with `done`.
  - The Investigator's report carries `path:` and `affects:`.
  - Handoffs are committed with the code and deleted before the PR (or before a Story squash-lands).
- **Plan contract:** each task has the fixed lines `### Task N: <name>`, `- Model: <Haiku|Sonnet|Opus> — <reason>` and `- Files: <paths>`. Code parses the model and the files; a plan that doesn't parse is Path C to the Tech lead.
- **State:**
  - Counters (fix rounds, questions, retries, looks, the trail) live in the watcher's board state file.
  - The stage comes from committed handoffs.
  - Each stage has a resume rule.
  - Leftover work is committed as WIP before a retry.
- **Card display:** a `role:<name>` label, a task count, a `points:N` label, and one comment per handoff with its model, reason and cost, plus a running total. Board writes are batched.
- **Escalation and limits:**
  - Paths A, B and C, with the loop guards and caps as listed in the user stories.
  - The question caps (3 per task, 3 per card) are settings.
  - The "still working" cap is 3.
  - The stall limit has a floor of 15 minutes.
  - Usage-limit and outage exits are recognised by code (exit text or status) and pause the watcher.
- **Unblocking:** only the user's own `Answer:` comment on a Blocked, non-watchdog card. Ready, Backlog, Done and `temper resume` behave as in stories 67 to 69.
- **PR review:** "changes requested" or review comments start a fix round, then Ops pushes.
- **Bases:**
  - Before QA L1, code merges the base (the project branch head, or main) into the card's branch.
  - Main is merged into the project branch at each Story landing.
  - A landing conflict is Path B.
- **QA:**
  - The QA file lives at `.claude/skills/qa/SKILL.md`. `/temper:team` checks for it before Go, and the watcher checks it on `origin/main` at claim.
  - `/temper:setup` offers a starter file.
  - L2 and L3 run on the project branch's checkout. Screenshots are uploaded to the card with the existing image upload.
- **The watchdog** is a separate service from the same package. It is installed, removed and reported with the watcher, reads `status.json` and the session's activity, writes a flag file, owns the watchdog ticket, and falls back to local logs when Kaneo is down.
- **Commands:**
  - `commands/project` becomes `/temper:team`, covering every size and doing points, the size decision, the QA-file gate and Go.
  - `/temper:work` is unchanged. `temper limits` is unchanged.
- **Code design** is the building session's proposal, in the plan's `## Code design`, and is agreed by the user at the start line (see `build-notes.md`). Required:
  - the pure decision interface above;
  - files with one job each, and no long files;
  - the contracts listed above;
  - a stated fate for the current watcher file, whose build path is removed;
  - §10 met point by point.
- Existing pieces are reused where they already fit: the session record and readable transcript, time and cost, the pause, the drain, the systemd service, the board client and its upload, landing, PR upkeep, and the git safety layer.

## Testing Decisions

- **Good tests check external behaviour.** For the decision core, that means state and event in, action out. For the process, it means what lands on the fake board, the git fixture and `status.json`. Never test internals.
- **Seam 1a (the main one): the Flow lead's decision core, as fast unit tests with no processes.** Every scenario's logic is tested here:
  - claim and stage order;
  - model choice and step-ups, and the Reviewer model rule;
  - points ≤ 5, over 5, and none;
  - fix-round exits (2 same or 3 any);
  - Paths A, B and C, and the investigator fields;
  - question caps and their reset;
  - "still working" ×3, then stuck;
  - a dead session retried once;
  - usage-limit pause;
  - `Answer:`, Ready, Backlog and Done, a pause plus `temper resume`, a bot or watchdog-card `Answer:` ignored;
  - only dependents wait;
  - a Spike to Blocked;
  - check failure rounds;
  - QA L1, L2 and L3, a failure after landing becoming a Bug card, and a second failure escalating;
  - stale-base merges and landing conflicts;
  - resize into a project;
  - PR changes requested;
  - a QA file missing at claim;
  - resume from handoffs, including a stale handoff from an older round being ignored.
- **Seam 1b: the whole watcher process** (fake `claude`, fake Kaneo, git fixture), for a handful of end-to-end paths only:
  - claim to PR, the happy path;
  - a dead session retried;
  - "never waits": polls and writes `status.json` while a session runs;
  - Blocked, then `Answer:`, then the card continues;
  - a usage-limit pause.

  The fake `claude` is extended to key its script on ticket, role, task and round, and to write and commit handoffs.
- **Seam 2: the watchdog process**, with a fake `status.json`, the fake Kaneo and a fake clock. It covers a frozen watcher, a quiet session setting the flag, one ticket per board with its checklist, the ticket closing and never reopening, Kaneo being down, and only the watchdog writing its ticket.
- **Seam 3: skill-text tests** for each role skill, `/temper:team` (points, size decision, QA-file gate, Go), the QA-file offer in `/temper:setup`, and the removal of `/temper:card`.
- **Evals:** one `claude plugin eval` suite per role, written in this PR, run on demand or before release, and not in the gates.
- **Removal:** the single-session tests in the watcher's test file go together with the code they test. Tests for behaviour that is kept (landing, upkeep, pause, keys, status) stay. Where they drove the old build to reach that behaviour, they move to the new path.
- **Speed:** the full suite must not get slower. The logic is tested at seam 1a, and seam 1b stays to a handful of tests.
- **Prior art:**
  - for seam 1b and seam 2: the existing watcher tests, `fake-claude`, `fake-kaneo` and the git fixture;
  - for seam 1a: pure unit tests like the pause, time-cost and review-plan tests;
  - for seam 3: the existing skill-text tests.

## Out of Scope

- `/temper:work` and the command split (TEMPER-100).
- Performance and accessibility/visual QA (TEMPER-99).
- Parallel builds and splitting the watcher into a board watcher and runners.
- Any new budget or ceiling. `temper limits` is unchanged.
- A Designer/UX role.
- The sandbox (TEMPER-1).
- Running the evals in the gates.
- The live rowember run (TEMPER-101, after merge and release).
- AI fixing tools, and AI merging into main.

## Further Notes

- **One PR**, as the user ruled, with commits per plan task.
- The plan's `## Code design` is shown in full at the start line and agreed before building. Drift from it is a ruling with its reason, the architecture reviewer compares the final code with it, and the PR lists every difference (`build-notes.md`).
- The check runs with the quality seat and the architecture reviewer on, and `/simplify` runs before the PR (§10).
- Related cards: TEMPER-39, 73, 82, 83, 91, 92, 96, 97, 99, 100 and 101.
