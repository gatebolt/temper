# Run the role evals locally on the Claude subscription, not in CI

Card: TEMPER-135. Status: ready-for-agent.

## Problem Statement

The role evals run on every pull request push and every push to `main`, and each run spends API credits. The credits have run out, so every run now fails with "Credit balance is too low", though the roles are fine. I don't want to spend API credits on evals. I have a Claude subscription on my Mac, but the evals don't pass there: `git`, `node` and `npm test` break inside the eval's sandbox on macOS.

## Solution

GitHub runs no evals. The workflow stays in the repo, fully disabled, with a comment that says so and how to enable it.

One command, `pnpm evals`, runs the evals on my Mac on my subscription. It works round the three broken tools for its own run only, so nothing on the Mac is configured or installed.

## User Stories

1. As the maintainer, I want pull requests to run no evals, so that they spend no API credits.
2. As the maintainer, I want pushes to `main` to run no evals, so that merging spends no API credits.
3. As the maintainer, I want the Run workflow button to run no evals, so that a stray press spends nothing.
4. As the maintainer, I want the workflow file kept, so that I can enable it later without writing it again.
5. As the maintainer, I want a comment at the top of the workflow that says it is disabled, why, and how to enable it, so that nobody takes it for broken.
6. As the maintainer, I want pull requests to stop showing failed eval checks, so that a red mark means something.
7. As the maintainer, I want `pnpm evals` to run all 29 evals, 3 runs each, so that I hold the roles to the bar CI used.
8. As the maintainer, I want `pnpm evals 'engineer-*'` to run one role's evals, so that I can check a change to one brief quickly.
9. As the maintainer, I want `pnpm evals engineer-build` to run one eval, so that I can work on a single failure.
10. As the maintainer, I want to add the eval tool's own options, such as `--runs 1` or `--keep-temp`, so that I can try something cheaply or read a failed session's log.
11. As the maintainer, I want the evals to use my subscription, so that they cost no API credits.
12. As the maintainer, I want an API key in my shell to be ignored, so that it can't be billed by accident.
13. As the maintainer, I want the command to refuse to start without a subscription login, so that it never falls back to paid use.
14. As the maintainer, I want `git` to work inside the evals, so that roles can commit instead of reporting themselves stuck.
15. As the maintainer, I want `node` and `npm test` to work inside the evals, so that roles can run the tests.
16. As the maintainer, I want the command to refuse a Node older than the repo needs and tell me which to use, so that evals don't fail because of test output in another format.
17. As the maintainer, I want my Mac's settings, installed programs and shell set-up left alone, so that running evals has no side effects.
18. As the maintainer, I want the sandbox to stay on, so that a role's shell commands can't read my home folder.
19. As the maintainer, I want the temporary files removed when a run ends, passed or failed, so that they don't fill my disk.
20. As the maintainer, I want a pass or fail for each eval, the path of the full report, and a non-zero exit when any eval fails, so that I can see what happened.
21. As the maintainer, I want the report never published to claude.ai, so that eval results stay on my machine.
22. As the maintainer, I want `pnpm test`, temper's gates and CI never to start the evals, so that they use my plan's limits only when I ask.
23. As the maintainer, I want a missing plugin named, so that I know what to install.
24. As a contributor, I want the README to say how to run the evals and that CI doesn't, so that I don't wait for a check that never comes.

## Implementation Decisions

- **The workflow** keeps only its manual trigger, and its job's condition is always false, so no trigger runs an eval. The pull request and `main` triggers, and the job's old condition that skips forks, stay as comments beside the code they replace. The comment at the top begins with "DISABLED" and points to the README. The steps are unchanged.
- **The command** is a new package script, `evals`, that runs a new script beside the other eval scripts. Its first argument is a case name or pattern, all cases by default. Anything after it goes to `claude plugin eval` as it is.
- **The eval folder** is built by the existing eval-folder script, unchanged, in a new temporary folder.
- **The tools folder** sits inside that eval folder, as the sandbox lets sessions read it. It holds a copy of the running Node and its npm, copied without using disk space where the file system allows, and a `git` wrapper that calls the real `git` by its full path. On macOS the real path comes from the active developer tools, not from the PATH.
- **The environment** of the eval command is the current one with two changes. The PATH is the tools folder and then the system folders. The variables that hold an API key or token are removed. `claude` is called by its full resolved path.
- **The login check** reads `claude auth status` in that same environment, and requires a claude.ai login with a subscription.
- **Checks come first:** the Node version, the login and the plugins are checked before any session starts.
- **The options** are the ones the workflow uses: the same tool grants, the scaffold and trust options, no baseline arm, 8 sessions at once and no publishing. The report goes to the git-ignored results folder under the evals.
- **The exit status** is the eval tool's own.
- The evals, their prompts and their graders do not change.

## Testing Decisions

- A good test runs the command as the user does and checks what it did, not how it is written inside.
- **One seam:** the script, run as a child process with a fake `claude` on the PATH that records its arguments and environment. The eval-folder tests already work this way. No test starts a real session.
- At that seam, the tests cover:
  - all cases by default, and a pattern and extra options passed on;
  - an API key in the environment does not reach `claude`;
  - no subscription login, an old Node and a missing plugin are each refused, and no eval starts;
  - `git`, `node` and `npm` found on the recorded PATH all run, and no folder on that PATH is under the user's home;
  - the exit status is passed on, and the temporary folder is gone after a pass and after a failure.
- **The workflow** keeps its existing layout tests for the steps. The tests for its triggers and its fork condition go. One that says no trigger runs the job replaces them.
- **By hand, before the pull request:** all 29 evals pass on the user's Mac, 3 runs each. A role that really gets something wrong is reported to the user, and its check is not loosened.

## Out of Scope

- Enabling the workflow again, or running evals on a subscription in CI.
- Any configuration change to the Mac.
- Changing the evals, the role briefs or the graders.
- Running the evals on Linux or on the dev VM.
- Running the evals on a schedule or from a git hook.
- Deleting the `ANTHROPIC_API_KEY` secret on GitHub. The user can do that at any time.

## Further Notes

- The evidence for the three broken tools, and the commands that passed, are in the research note beside this spec. All 29 evals passed once each with this approach on 2026-12-24.
- The user's shell defaults to Node 22, and the repo's `.nvmrc` says 26, so `fnm use` may be needed before `pnpm evals`.
- A full run is 87 Claude sessions and counts towards the plan's usage limits.
