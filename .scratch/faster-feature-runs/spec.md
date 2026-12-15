# Speed up /temper:feature, /temper:bug and /temper:refactor

Labels: ready-for-agent

## Problem Statement

A `/temper:feature` run spends most of its time on work that buys no safety. Measured on the run that produced PR #18 (`.scratch/faster-feature-runs/measure-pr18.md`): 54 minutes from the start line to the pull request, of which the build took 42.8 min, check 9.3 min and finish 2.3 min.

- Test commands were half the build (1,309 s of 2,569 s). The full suite never ran inside the build; the cost was implementers re-running one slow test file (about 70 s) 14 times, including 5 times for a task that touched only skill text and plugin.json, and two filtered runs that hung until the 120 s timeout.
- Because implementers ran only the files they touched, a repo-wide rule test went unrun until check, whose first gate run failed and cost a fix round and two more full-suite runs.
- Finish re-ran the full gates (85 s) on a commit whose only difference from check's last gated commit was deleting `.scratch/<slug>/`.
- The review panel is always full, and features always build through per-task subagents, whatever the size of the change. `/temper:auto` already sizes both since PR #18; the interactive commands don't.

`/temper:bug` and `/temper:refactor` share check and finish and carry the same overhead.

## Solution

The faster path becomes the default for all three commands, with `--full` as an escape hatch that restores today's thoroughness:

- Implementers test what their change can break, found by reference rather than guessed from file type, and the full suite runs once at the end of the build.
- Small feature plans are built inline.
- The review panel and quality seat are sized by `temper-review-plan`, as `/temper:auto` already does; risky paths and large diffs still get the full panel.
- Check and finish don't run the gates again on code they have already proved.

## User Stories

1. As a temper user, I want `/temper:feature` to reach a pull request faster, so that I spend less time waiting on a run that buys no extra safety.
2. As a temper user, I want the faster path without passing any flag, so that I don't have to remember one on every run.
3. As a temper user, I want to pass `--full` to `/temper:feature`, `/temper:bug` or `/temper:refactor`, so that I can get the full panel and subagent build on a change the sizer calls small but I consider delicate.
4. As a temper user, I want `--full` given in part A of a feature to still apply in part B (`/temper:feature build`), so that the choice survives the `/to-spec` hand-over.
5. As a temper user, I want an implementer to run the test files that mention each file it changed, so that its feedback loop covers what it could break.
6. As a temper user, I want an implementer whose changed files no test mentions to run no tests while working, so that a change nobody tests doesn't pay for a slow unrelated file.
7. As a temper user, I want skill and command text treated like code when a test reads it, so that a "docs" change that a text test pins is still tested.
8. As a temper user, I want the full suite to run once at the end of the build, before the final whole-branch review, so that repo-wide rule tests fail inside the build rather than in check.
9. As a temper user, I want a feature plan of 3 tasks or fewer built inline with `superpowers:executing-plans`, test-first with a commit per task and one whole-branch review at the end, so that small features skip per-task subagent overhead.
10. As a temper user, I want a feature plan of 4 or more tasks to keep `superpowers:subagent-driven-development`, so that larger work keeps per-task review.
11. As a temper user, I want `--full` to force subagent-driven development at any plan size, so that the escape hatch covers the build too.
12. As a temper user, I want each command to run `temper-review-plan` before check and pass check its panel and quality seat, so that review is sized to the change.
13. As a temper user, I want a diff touching a Risky path, or over 150 hand-written lines outside tests, to always get the full panel, so that sizing never removes review where it matters.
14. As a temper user, I want a feature's check told the build ended with a whole-branch review (`--whole-branch-reviewed`), so that the quality seat isn't spent twice.
15. As a temper user, I want a bug's or refactor's quality seat to sit when the diff changes code and not otherwise, so that a test-only or config-only fix doesn't pay for it.
16. As a temper user, I want `--full` to force the full panel and the quality seat wherever today's command seats one, so that the escape hatch restores today's review exactly.
17. As a temper user, I want check to skip its first gate run when the main session has just run every gate on the current `HEAD` with a clean tree and the output is still in front of it, so that the same commit isn't gated twice in a row.
18. As a temper user, I want a gate result reported by a subagent not to count for that skip, so that the skip rests on evidence the session itself saw.
19. As a temper user, I want finish to skip its re-gate only when `git diff --name-status` from check's gate commit to `HEAD` shows nothing but deletions under `.scratch/<slug>/`, so that the skip is proved by git rather than assumed.
20. As a temper user, I want finish to run the gates as today whenever anything else changed, so that no unproved commit reaches a pull request.
21. As a temper user, I want finish to say in its progress line why it skipped the gates, so that the record shows the skip and its proof.
22. As a temper user, I want the pull request's "How it was checked" to record the panel chosen and its reasons, so that a reviewer sees what review the change got.
23. As a temper user, I want `/temper:refactor`'s reshape to keep running the full gates after every step, so that the refactor's green-throughout guarantee against its baseline is unchanged.
24. As a temper user, I want `/temper:bug`'s debugging step to follow the same by-reference test rule, so that a bug fix doesn't re-run slow unrelated files either.
25. As a recovering session after compaction, I want the test rule written in the plan's "Handing back to temper" section, so that it survives where the build loop's ledger points.
26. As the maintainer, I want the plugin version bumped, so that installs pick up the change.
27. As the maintainer, I want each new rule pinned by a skills-text test, so that a later edit can't silently drop it.

## Implementation Decisions

- **Default, not opt-in.** The faster path needs no flag. `--full` is read from the command's arguments in all three commands. In a feature it is recorded under `.scratch/<slug>/` in part A so that part B reads it.
- **What `--full` changes:** full panel; quality seat as each command seats it today (feature no, since its build loop ran a whole-branch review; bug and refactor yes); subagent-driven build at any plan size. It does not turn off by-reference testing or the git-proved re-gate skip, since neither removes review.
- **By-reference testing.** While working, for each changed file, run the test files that mention it by path or basename (a search over the repo's test folder). None mention it → no tests while working. No full suite inside a task. One full-suite run at the end of the build, before the final whole-branch review; in an inline build the main session runs it.
  - For a feature, the rule goes into the "Handing back to temper" section the command pins into the plan.
  - For a bug, it goes into the debugging step.
- **Inline small plans (feature only).** Same threshold as the card skill: 3 `### Task` headings or fewer → `superpowers:executing-plans`, test-first, a commit per task, then one whole-branch review; 4 or more → `superpowers:subagent-driven-development`. The plan-writing step's execution choice follows that size.
- **Sized review.** Feature, bug and refactor run `temper-review-plan --cwd .` before loading `temper:check` and pass its panel and quality seat. Feature adds `--whole-branch-reviewed`. The tool's existing rules decide: a Risky path or more than 150 hand-written lines outside tests means the full panel. The existing tool is used as it is; no change to its logic. How an interactive session reaches the binary (on `PATH` from the plugin, or by the plugin's path) is checked during planning.
- **Check's gate reuse.** Check's step 1 may skip running the gates only when the main session ran every gate on the current `HEAD`, the tree is clean, and that output is still in front of it. A subagent's report doesn't count. Otherwise the gates run as now. The verdict's "Gates" line still records the commit and results.
- **Finish's re-gate skip.** Finish compares check's gate commit (from the verdict) with `HEAD` using `git diff --name-status`. Every line `D` under `.scratch/<slug>/` → skip, and say so. Anything else, or the verdict's commit missing → run the gates as now. Written into finish's text; no new script.
- **Refactor's reshape is unchanged.** It keeps full gates after every step. Refactor gains only sized review, check's gate reuse and finish's re-gate skip.
- **One pull request**, split only if it passes about 400 hand-written lines. Plugin version bumped.
- **Replaced behaviour:** bug and refactor's fixed "quality seat yes" and feature's fixed "Subagent-Driven" become size-driven. Any test that pins the old text changes with it.

## Testing Decisions

- A good test here pins the rule a command or skill states, not its wording: the presence of `temper-review-plan --cwd .`, `--full`, the `.scratch`-only diff condition, the 3-task threshold, the end-of-build full run. It doesn't pin whole sentences.
- The tests go in the existing skills-text test file, which already pins card's sizing and inline-plan rules (prior art: "the card skill scales its review to the diff with temper-review-plan", "the card skill builds a plan of 3 tasks or fewer inline"). Commands are read from the commands folder in the same way skills are.
- The plugin-version test is updated to the new version.
- `temper-review-plan`'s own behaviour is already covered by its own test file and isn't changed.
- Tests run in a copy of the repo. Each commit is checked once, at the end.

## Out of Scope

- `/temper:auto`, `commands/auto.md` and `skills/card/SKILL.md` (another session is changing them).
- Speeding up temper's own test suite, including `loop.test.mjs` (Kaneo card TEMPER-11).
- Faster gates inside refactor's reshape steps.
- Any change to the Kaneo board.
- `/temper:review` and `/temper:overhaul`.

## Further Notes

- Measurement: `.scratch/faster-feature-runs/measure-pr18.md` (PR #18 run). Before check, measure the builders-follow-grill-decisions run once it's done, and change course only if it contradicts these numbers.
- The plugin-version test pins an exact version, and the other session's PR may bump it too. Rebase onto `origin/main` before the PR and take the higher version.
