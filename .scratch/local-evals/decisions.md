**Status, 2026-12-24:** being grilled and built locally with `/temper:work`. Only what is under Decided is settled.

## Problem
Every run of the Evals workflow on GitHub fails with "Credit balance is too low", as the API credits ran out. The user doesn't want to spend API credits on evals.

## Goal
- CI no longer runs the evals.
- The evals run and pass on the user's Mac, on their Claude subscription.

## Decided
- Kind: improvement.
- Branch: `feat/TEMPER-135-local-evals`.
- Keep `evals.yml` but disable it, as it may be enabled again later. It no longer runs on pull requests or `main`, and its Run workflow button runs no evals. A comment in the file says it is disabled, why, and how to enable it.
- The evals may run on the user's Mac. This replaces the 2026-12-22 rule that they never run on the user's machines.
- No config changes to the Mac. If the evals don't run, investigate first, then propose a fix and wait for the user's answer.
- Command: `pnpm evals` runs all 29 evals, 3 runs each. `pnpm evals 'engineer-*'` or `pnpm evals engineer-build` runs some. It runs only when typed: never from `pnpm test`, temper's gates or CI.
- What it does, in `scripts/run-evals.ts`: builds the eval folder in a temporary location, adds a copy of Node 26 with npm and a small `git` wrapper that calls the real git, and runs the evals with a short PATH pointing at those. It drops any API key from its environment and refuses to start without a subscription login. The sandbox stays on. The evals and their checks don't change.
- Done means all 29 evals pass on the user's Mac, 3 runs each, before the pull request opens. A role that really gets something wrong is reported to the user; its check is not loosened.

## Why the evals failed on the Mac
Apple's `git` launcher, node through `fnm`'s link, and `npm test` all break in the eval's sandbox. The comment of 2026-12-24 has the evidence. With the workaround, all 29 passed once each.
