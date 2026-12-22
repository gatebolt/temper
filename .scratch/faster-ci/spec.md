# Faster CI: every job under 5 minutes, on Node 26

Status: ready-for-agent
Kind: improvement

## Problem Statement

Every CI run takes about 10 minutes (9m–11m30s across recent PRs and pushes to main). Waiting on it has become frustrating and blocks progress: each push, fix round and merge waits on it.

Almost all of that time is the test suite. Install, typecheck, build, lint and plugin validation add up to under a minute; `pnpm test` takes 8m40s–10m17s. The Blacksmith runner has 2 vCPUs, and Node's test runner by default runs `availableParallelism() - 1` files at once, which is one, so the 85 test files run one after another (about 520s on CI). The suite then runs a second time in full on a second Node version.

## Solution

Every CI job finishes in under 5 minutes, enforced as a hard limit, with no test removed, skipped or loosened.

- The test files are split across 6 jobs that run at the same time on the same 2-vCPU runner, each taking a sixth of the files. Every test runs exactly once.
- CI tests on one Node version only: the latest LTS release, which follows new LTS releases on its own (Node 26 today).
- temper's minimum Node becomes 26, so what temper promises is exactly what CI tests. The user is temper's only user, and the one watcher box already runs Node 26.15.1.
- A split that passes 4 minutes puts a warning on the run, telling the reader to raise the split count; at 5 minutes it fails.

Measured locally and scaled to CI speed (CI runs about 0.6× local time per file), 6 splits put the slowest split near 2m10s of tests, or about 2½ minutes with setup and build, leaving half the limit spare as tests are added.

## User Stories

1. As the developer, I want every CI job to finish in under 5 minutes, so that waiting on CI no longer blocks my progress.
2. As the developer, I want a PR's checks to go green in about 2½ minutes, so that I can merge soon after a push.
3. As the developer, I want pushes to main to finish just as fast, so that the post-merge run isn't a bottleneck either.
4. As the developer, I want every one of my tests to keep running on every PR, so that they keep protecting the product.
5. As the developer, I want each test file to run in exactly one split, so that no test runs twice and none is missed.
6. As the developer, I want the split jobs to run on the runner I use now, so that the runner rate doesn't change.
7. As the developer, I want a job that runs past 5 minutes to fail, so that CI can't drift back to 10 minutes unnoticed.
8. As the developer, I want a warning on the run when a split passes 4 minutes, naming the split, its time and what to change, so that I can widen the split before anything fails.
9. As the developer, I want the split count, the warning time and the hard limit together in one place in the workflow, so that adjusting them is a one-line change.
10. As the developer, I want new test files to spread across the splits without any upkeep, so that adding tests needs no CI change.
11. As the developer, I want typecheck and lint to run once in a job of their own, not in every split, so that the splits only install, build and test.
12. As the developer, I want CI to test on the latest LTS Node release, so that I catch breakage on the version I actually run.
13. As the developer, I want CI to move to a new LTS on its own when one is released, so that the tested version never goes stale.
14. As the developer, I want one summary check that goes green only when every split has passed, so that main's merge rule needs only one test name.
15. As the developer, I want main's ruleset to require `validate` and `test` once this lands, so that PRs aren't blocked waiting for check names that no longer exist.
16. As the developer, I want to approve the ruleset change before it is made, so that nothing outside the repo changes without me.
17. As the developer, I want temper's minimum Node to be 26, so that the promise matches what CI tests.
18. As someone installing temper on an older Node, I want the startup check to say "temper needs Node 26+" and the version found, so that I know exactly what to upgrade.
19. As someone setting up a VM, I want `temper status` to name a Node below 26 as the problem, with its fix, so that I don't hit an unclear failure later.
20. As someone reading the README, I want the install steps to get me Node 26, so that I don't install a version temper refuses.
21. As the developer, I want `.nvmrc`, the validate job and the release workflow on the same Node as CI's tests, so that the repo names one version everywhere.
22. As the developer, I want the release workflow, which calls CI, to keep working with the split jobs, so that releasing is unaffected.
23. As the developer, I want superseded PR runs still cancelled when I push again, so that the split jobs don't pile up.
24. As the developer, I want my local `pnpm test` and the local gates unchanged, so that nothing about working locally changes.

## Implementation Decisions

- **Splitting** uses Node's built-in `--test-shard=<index>/<total>` on the existing test glob. It deals files out in turn, in name order (file 1 to split 1, file 2 to split 2, …), across `.mjs` and `.ts` files together; this was confirmed by experiment. 6 splits, chosen from per-file timings: 4 splits would put the slowest near 3 minutes, and 8 gains little while adding checks.
- **Jobs in the CI workflow:**
  - a checks job: install, typecheck, lint (run once);
  - a test job as a matrix over the split index (1–6): install, build (the tests use the built output), then the test split;
  - a `test` summary job that needs every split and passes only when all of them passed (it must fail, not skip, when any split fails or is cancelled);
  - `validate`, unchanged apart from its Node version.
- **Node version:** every Node set-up in CI uses `lts/*`. `.nvmrc` says 26. The release workflow's own Node set-ups follow the same version.
- **Limits:** `timeout-minutes: 5` on every CI job. The test step times itself and, past a warning time of 240 seconds, writes a GitHub warning annotation naming the split, its time, and that the split count in the CI workflow should be raised. The split list, the warning time and the timeout sit together on the test job.
- **Concurrency:** the existing workflow-level concurrency group, cancelling superseded runs off main, stays.
- **Workflow call:** the CI workflow stays callable by the release workflow, and the release's `ci` job keeps depending on it as a whole.
- **Minimum Node 26:** `engines` becomes `>=26`; the preflight Node check accepts 26 and above and refuses anything below, with the message "temper needs Node 26+; found v<version>."; the VM status check's message says "temper needs 26+". The reason the old floor was 22.21 (the env-proxy support that 23 lacked) no longer shapes the check; any comment that explains the old floor goes or changes to match.
- **README:** every mention of 22.21+ or 24+ becomes 26+; the Ubuntu 26.04 `apt install nodejs npm` step goes, as that package is Node 22.22.1, and the NodeSource route points at 26.
- **Ruleset (outside the repo):** main's "Protect default branch" ruleset changes its required checks from `validate`, `test (22.21)`, `test (24)` to `validate`, `test`, once this PR's CI is green and just before merging. The exact command is shown to the user and run only with their yes.
- Facts gathered: the suite passes in full on Node 26.15.1 (1689 tests, 1686 pass, 0 fail, 3 skipped by platform conditions that skip on any Node). The watcher box `snrdev-temper-01` runs Node 26.15.1 through fnm.

## Testing Decisions

- A good test checks behaviour from the outside: what temper accepts, refuses and prints, not how the check is written.
- **Node minimum:** tested through the existing version-check tests: the preflight `checkNode` test, the package test that checks the printed refusal, and the VM status test. Only the version numbers in them change: 26.x and newer accepted; 25.x, 24.x, 22.21 and older refused, with the new message. No test is added, removed, skipped or loosened.
- **CI speed-up:** tested on real CI, with no test of the workflow file. This PR's own run must show:
  - every job under 5 minutes, and the slowest split near 2½ minutes (if any split is over 3 minutes, raise the split count before the PR is opened);
  - the 6 splits together running all 85 test files exactly once, counted from the run's logs;
  - the same total test count as a full local run on Node 26;
  - the `test` summary job green only after all splits pass.
- Prior art: the preflight and VM status tests already cover the Node check this way, and the existing CI runs show per-step timings to compare against.

## Out of Scope

- Making the slowest tests themselves faster (`vm-prune`, `land`, `release`, `conventional`); a later card, if wanted.
- Removing, skipping or loosening any test, or changing what any test checks beyond the version numbers above.
- Changing the runner type or size.
- Testing on more than one Node version.
- Changing local `pnpm test` or the local gates in `.claude/temper.md`.
- Duplicate runs from two PRs carrying the same commits; that came from how those branches were set up.

## Further Notes

- Per-file local timings (870s in total serially on the Mac, about 520s on CI): `vm-prune` 77s, `land` 46s, `watch-session-end` 43s, `vm-install` 40s, `watch-projects` 39s. Splitting can't break up a single file, so one file past about 4 minutes on its own would need that file made faster; the biggest today is about 45s on CI.
- Simulated slowest split, local seconds: 4 splits 256, 5 splits 242, 6 splits 214, 8 splits 174.
- The 4-minute warning exists so that test growth is seen before the 5-minute limit fails a run.
