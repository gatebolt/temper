# Spec: cut /temper:auto's per-card overhead (TEMPER-9)

Status: ready-for-agent

## Problem Statement

A `/temper:auto` card carries a fixed overhead that dominates small apps. Measured on the temper-rig
(`.scratch/kanban-driven-workflow/timings-before.md`, in the main checkout): the URL-shortener ran 93.3 min
wall-clock for 5 cards, and the one-file wc.js CLI ran 27.9 min (22.2 min of loop) for 2 cards plus 2 epics.

Where the 121 minutes went, across both runs:

- Building, including build-time reviews: 26.2. Even a 1-file story ran the full subagent-driven loop,
  with per-task reviewers, a whole-branch review and a fix wave.
- The review panel: 18.2. Every card sat 3–4 seats, even after build-time reviews. A resume after a
  land-only failure re-ran the whole panel (LINK-3: 4.0 min).
- Idle: 17.8. LINK-2's session stayed open after its epic was done, waiting on a background reviewer, and
  blocked the loop.
- Landing gaps: 15.7, about 1.5 min per card. The land gates took about 28 s (LINK) or under 1 s (WC) of that.
- Epic and initiative cycles: 7.1. The wc.js epics had one child each and nothing to land, yet each got a
  session and a land gap.
- Gate re-runs: about 5 min in all. Not worth changing.

The events log has no timestamps, so a run can't be measured from it.

## Solution

Faster cards with the same quality checks, in board mode only (`/temper:auto` and `temper:card`). Every other
temper command behaves exactly as before (R3).

1. **The panel is scaled to the diff.** A new review-plan tool decides the panel tier, the quality seat and the
   fixed point mechanically. `temper:check` gains an optional `panel: full | light` input that defaults to
   `full`.
   - **Full** when the diff touches a Risky path, or adds more than 150 hand-written lines outside tests.
   - **Light** otherwise: one `code-review` seat, covering standards and spec.
2. **Small plans build inline.** A Story or Improvement whose plan has 3 tasks or fewer builds with
   `superpowers:executing-plans`: TDD and a commit per task, but no per-task reviewers and no whole-branch
   review. Plans of 4 or more keep `subagent-driven-development` unchanged.
3. **One quality-seat rule for every card type.** The quality seat sits only when no whole-branch review ran at
   build time and the diff touches non-test, non-config code.
4. **Fixes after a clean verdict get a light review of the fix alone.**
   - The review record carries `Reviewed: <sha>`, the commit the clean verdict was given on.
   - A resume after `Land failed:` or a Testing finding checks from that sha, with the tier rule applied to the
     fix's own diff.
   - If that sha isn't an ancestor of HEAD (a rebased branch), it falls back to the normal check from the
     merge-base.
5. **The loop sleeps only when there's nothing to do.** It sleeps 30–60 s after an idle, paused or waiting
   cycle, and goes straight on after a cycle that ran or landed a card. Two such sleeps per card were most of
   the ~1.5 min landing gap.
6. **A finished card's session ends.**
   - The card skill tells the session to leave no background agent running when it ends, and to stop any it
     started.
   - As a backstop, the loop stops the session 60 s after its card reaches an end state: labelled
     `ready-to-land`, in Done, or in Blocked.
   - The stop is the same clean stop as the stall and hard limits: the process group, then the run-id reap,
     then the compose project. Nothing it started is left behind.
7. **Thin epics.** At roll-up, an epic with fewer than 2 child cards goes straight to Done, with a note,
   instead of to Testing. It gets no session and no land.
8. **Timestamps on the events log.** Every line starts with an ISO-8601 time, so the next run can be measured
   from the log alone.

## User Stories

1. As a user running `/temper:auto` on a small app, I want the whole run to finish noticeably faster, so that small asks don't cost an hour and a half.
2. As a user, I want the same gates, live test and review guarantees on every card, so that speed doesn't cost quality.
3. As a user, I want a small, low-risk card to get one reviewer, so that a config change doesn't pay for a four-seat panel.
4. As a user, I want any card that touches a Risky path to get the full panel, whatever its size, so that sensitive code is always reviewed in full.
5. As a user, I want any card that adds more than 150 hand-written non-test lines to get the full panel, so that big changes are reviewed in full.
6. As a user, I want the tier decided by a rule in code, not by the session's judgement, so that it's predictable and tested.
7. As a user, I want lockfiles, generated files and tests left out of the 150-line count, so that a lockfile bump doesn't trigger the full panel.
8. As a user, I want a small Story to be built without per-task reviewer subagents, so that a one-file feature doesn't run a five-reviewer loop.
9. As a user, I want a Story built inline to still get a quality review, so that nothing reaches main that nobody reviewed as a whole.
10. As a user, I want a Story with 4 or more planned tasks built exactly as today, so that larger work keeps its per-task reviews.
11. As a user, I want test-only and config-only cards (an epic's e2e tests, a gates chore) to skip the quality seat, so that they get one reviewer.
12. As a user, I want a small bug fix that changes code to get `code-review` plus quality, so that a fix with no build-time review is still reviewed for quality.
13. As a user, I want a resume after a failed land to review only the fix, so that a one-line build fix doesn't re-run the whole panel.
14. As a user, I want the fix's own diff judged by the same tier rule, so that a fix that grows large or touches a Risky path still gets the full panel.
15. As a user, I want a resume whose recorded `Reviewed:` sha is no longer an ancestor of the branch (after a rebase) to get the normal check from the merge-base, so that a rewritten history is never under-reviewed.
16. As a user, I want the review record to name the commit its clean verdict was given on, so that a later resume knows what was already reviewed.
17. As a user, I want the loop to start the next card or land right after a card ends, so that no card waits 30–60 s for nothing.
18. As a user, I want the loop to keep polling slowly when there's nothing to do, so that an idle loop doesn't hammer Kaneo.
19. As a user, I want a card session to end once its card has reached an end state, so that a background reviewer can't block the loop for 18 minutes.
20. As a user, I want the backstop stop to leave no process, background subagent or compose project behind, so that a stopped session can't keep running or holding resources.
21. As a user, I want the backstop to fire only after a grace period, so that a session finishing its last step isn't cut short.
22. As a user, I want a backstop stop after an end state treated as a normal end, not a failure, so that a finished card isn't Blocked.
23. As a user, I want an epic with only one child to close when that child is Done, so that it doesn't get an empty Testing session and a land gap.
24. As a user, I want an epic with 2 or more children to keep its whole-flow Testing cycle, so that stories that must fit together are still tested together.
25. As a user, I want each events-log line timestamped, so that I can measure where a run's time went from the log alone.
26. As a user, I want card sessions able to run the review-plan tool, with the guard allowing it, so that the tier rule works unattended.
27. As a user, I want `/temper:feature`, `/temper:bug`, `/temper:refactor`, `/temper:overhaul` and `/temper:review` unchanged, so that nothing outside board mode moves (R3).
28. As a user, I want the plugin version bumped, so that installs pick up the change.
29. As a user, I want before-and-after numbers from a fresh wc.js-like demo on the rig, so that I can see the saving.

## Implementation Decisions

- **A new review-plan module, one deep module with a small interface.** A `lib/` function and a `bin/`
  command, `temper-review-plan`.
  - **Input:** the worktree, an optional reviewed sha, and whether a whole-branch review ran at build time.
  - **Output** (JSON, and the same as lines for the skill to read):
    - the fixed point: the reviewed sha when given and an ancestor of HEAD, otherwise the merge-base with
      `origin/<default branch>`;
    - the tier: `full | light`;
    - the quality seat: yes or no;
    - the reason for each, for the card's Decisions record.
  - It reads `Risky paths:` from the repo's `.claude/temper.md`.
  - It counts added lines with `git diff --numstat` from the fixed point to HEAD, leaving out test files,
    lockfiles, generated or vendored files, and binary files.
  - It classifies "config" (Dockerfile, compose files, `*.json`, `*.yml`/`*.yaml`, `*.toml`, dotfiles such as
    `.gitignore`) and "docs" (`*.md`) for the quality-seat rule.
  - Thresholds: full above 150 added non-test lines, or on any Risky-path match. Quality only when no
    whole-branch review ran and some changed file is neither test, config nor docs.
- **`temper:check`** gains an optional `panel` input:
  - `full`, the default, is today's behaviour for every existing caller;
  - `light` seats only the Standards + Spec `code-review` run, plus the quality seat when the caller says yes.
  - In the light tier, Comments and Security don't sit, and the verdict reports them as `not run — light panel`.
  - Fix rounds and the scoped recheck are unchanged.
- **The card skill (`temper:card`):**
  - before each `temper:check`, it runs `temper-review-plan` and passes the fixed point, the panel and the
    quality seat it returns;
  - Story and Improvement: a plan of 3 tasks or fewer is built inline with `superpowers:executing-plans`, and the
    whole-branch-review flag is then false;
  - the review record gains `Reviewed: <sha>`;
  - a resume after `Land failed:` or a Testing finding passes that sha;
  - a new rule: no background agent may outlive the card's end; stop any before ending.
- **The loop:**
  - `runLoop` sleeps `pollMs` only after a cycle whose status is idle, paused or waiting;
  - `supervise` watches for the card reaching an end state, and 60 s after that calls `session.stop()`. The rest
    is the existing path: `session.reap()`, then removing the card's compose project;
  - a backstop stop is not a budget breach and is not Blocked.
- **Roll-up:** an epic whose last child is Done moves to Done, not Testing, when it has fewer than 2 children.
  This lives in both roll-up paths, the land's roll-up and the loop's `rollUps`, through the shared roll-up
  rule.
- **Events:** `appendEvent` prefixes each line with an ISO-8601 timestamp. The relay to the user's terminal is
  unchanged unless it reads the same file.
- **Wrappers and guard:** the loop writes a `temper-review-plan` wrapper beside `temper-board` and `temper-gates`.
  The guard must not treat it as a loop-only tool.
- `plugin.json` version: 0.9.0 → 0.10.0.
- Gate re-runs are unchanged: check, finish and land keep their runs.

## Testing Decisions

- Tests check outward behaviour, through the highest seam: what the loop does to the board, the log and the
  processes, and what the review-plan tool prints for a real repo. They don't check internals.
- **The loop seam** uses the existing fake Kaneo and `fakeClaude` harness in the loop tests. It covers:
  - no sleep after `ran` or `landed`, and the sleep after `idle`;
  - the backstop: a fake session labels its card `ready-to-land`, starts a background child and a compose
    project, and lingers. The loop stops it about 60 s later (a shortened grace in the test), the child and the
    compose project are gone, and the card is not Blocked;
  - a one-child epic goes to Done with no session, and a two-child epic goes to Testing;
  - events-log lines carry timestamps.
- **The review-plan seam** uses real throwaway git repos in a temp folder, like the land tests. It covers:
  - a small change → light;
  - more than 150 non-test lines → full;
  - a Risky-path match → full;
  - a lockfile or test lines → not counted;
  - quality yes/no across code, test-only and config-only diffs;
  - a reviewed sha that's an ancestor → the fixed point is that sha;
  - a rebased branch whose reviewed sha isn't an ancestor → the fallback to the merge-base.
- **The guard seam** uses the existing guard tests: a card session may run `temper-review-plan`. The loop test
  checks that its wrapper is written.
- **The skill text** gets the existing kind of text check: the card skill calls `temper-review-plan`, and
  `check` keeps `full` as the default panel.
- Tests run in a copy of the repo, never the real one. Each commit is checked once, at the end.

## Out of Scope

- Changing gate re-runs in check, finish or land.
- Grill changes for "fewest cards / no epics for small apps".
- Parallel runs, time entries, the bot user, and the Kaneo request diet.
- The sandbox (TEMPER-1).
- Any change to non-board commands (R3).
- Touching the Kaneo board.

## Further Notes

- The rig after-demo is run by the user. The PR compares it with `timings-before.md`.
- Expected for wc.js, not measured: landing gaps 4.6 → ~1 min, epic cycles gone, review about halved, loop
  ~13–15 min instead of 22.2.
- If the branch passes about 400 hand-written lines, split the review changes (Solution 1–4) into their own PR
  (R2).
