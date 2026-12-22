# Make the team evals runnable

Ticket: TEMPER-116
Status: ready-for-agent

The grill decisions Q2 to Q11 are comments on the card. This spec follows them.

## Problem Statement

temper ships 27 evals, three for each of the team's nine roles, but they cannot give real results:

- An eval loads only the plugin under test. temper needs four other plugins, so temper itself does not load and every skill call fails.
- On Ubuntu, a security rule stops Claude Code's sandbox from starting, so every shell command in an eval fails.
- The Skill checks count calls, not successes, so a skill that failed to load still passes.

A change to a role's brief can therefore make the role worse with nobody noticing.

## Solution

The evals run in CI, on every pull request and every push to `main`, and from a Run workflow button. Each run loads temper with all four of its plugins, in a working sandbox. A Skill check passes only when the skill loaded. A failure shows red and blocks nothing.

## User Stories

1. As the maintainer, I want all 27 evals to run on every pull request, so that I see when a change makes a role worse.
2. As the maintainer, I want them to run on every push to `main`, so that I know how the roles do on what is released.
3. As the maintainer, I want a Run workflow button, so that I can run the evals by hand without setting up a machine.
4. As the maintainer, I want to name one case or a pattern when I run by hand, so that I can check one role without paying for all of them.
5. As the maintainer, I want a failed eval to show red without blocking a merge, so that a chance failure does not hold up work.
6. As the maintainer, I want the evals kept apart from the CI that releases wait for, so that an eval can neither stop a release nor time it out.
7. As the maintainer, I want each run to load temper and all four plugins, so that the roles use their real skills.
8. As the maintainer, I want the evals to use the plugins a new user would install, so that I notice when a plugin update breaks a role.
9. As the maintainer, I want each run to print the plugin versions, so that I can tell a plugin update from a change of ours.
10. As the maintainer, I want no plugin copies in the repo, so that there is nothing to keep up to date.
11. As the maintainer, I want a run to stop with a clear message when a plugin is not installed, so that I do not pay for sessions that cannot work.
12. As the maintainer, I want a Skill check to fail when the skill did not load, so that a pass can be trusted.
13. As the maintainer, I want a role's shell commands to work inside the sandbox, so that it can run tests and commit.
14. As the maintainer, I want my own machines left as they are, so that evals never weaken them.
15. As the maintainer, I want a new push to a pull request to cancel its older eval run, so that I do not pay for out-of-date code.
16. As the maintainer, I want the runs billed to a key with its own spending limit, so that a fault cannot cost more than I allow.
17. As someone contributing from a fork, I want the evals skipped, so that my pull request is not red for want of a secret I cannot have.
18. As the maintainer, I want the report and results kept with the run, so that I can see why an eval failed.
19. As someone changing a role, I want the README to say how the evals run and what they need, so that I can use them without asking.
20. As the maintainer, I want the first full run's results and cost on the card, so that I can decide later whether to run fewer.

## Implementation Decisions

- **A separate workflow.** `evals.yml` holds the eval job. The existing CI workflow and the release workflow do not call it, and it is not a required check. It runs on pull requests, on pushes to `main`, and by hand with an optional case pattern. A newer push cancels the older run on a pull request; runs on `main` are not cancelled.
- **Forks.** The job is skipped on a pull request from a fork, because GitHub gives those no secrets.
- **Plugins are installed, not pinned here.** The job installs the four plugins with the README's commands. Two of their marketplaces are already pinned to a commit there; the other two plugins follow the official marketplace.
- **The eval folder.** One new script assembles a throwaway folder from temper and the four installed plugins, found through `claude plugin list --json`. The plugins come from the dependencies temper's own manifest declares, so there is no second list. The script writes the copies into each case's `plugins:` in the throwaway folder only; the repo's case files do not change for this. It prints each plugin's name and version, and stops, naming the plugin, when one is not installed.
- **The run.** `claude plugin eval` runs on that folder with `--trust-plugin`, `--scaffold`, the tools the cases need through `--allow-tools`, and no comparison arm (`--ablation none`). Each case keeps its 3 runs, so a full run is 81 sessions. `--trust-plugin` is approved for this workflow only.
- **The sandbox.** The job installs `bubblewrap` and `socat` and loads the AppArmor rule from Claude Code's docs, on the CI machine only. It checks that the sandbox starts before any session is paid for.
- **Skill checks.** The 30 graders for skills change from `tool_used` to `regex` on the session trace. They match the result a successful load writes, `Launching skill: <name>`, as the content of a tool result, so the role merely mentioning the words does not pass. The other 10 `tool_used` graders stay.
- **The key.** The job reads `ANTHROPIC_API_KEY` from a repo secret. The user creates it, in its own workspace with a monthly spending limit, and adds it. It is given only to the step that runs the evals and the one after it, which deletes the results if they hold the key: the repo is public, so anyone signed in to GitHub can download them.
- **Size.** At most 400 lines of code, tests not counted. The grader files are counted; if the plan is bigger, the build stops and the user is told.

## Testing Decisions

- A good test runs the real script or reads the real files and checks what comes out. It does not check how the script works inside.
- **The eval folder script** is tested as a command: a stand-in `claude` lists plugins in temporary folders, and the test checks the folder it makes, the versions it prints, and the message and exit code when a plugin is missing. The existing eval script tests and the fake commands in the test helpers are the prior art.
- **The Skill checks** are tested in the existing eval layout test. Each skill a role must load has a grader that matches a successful load and does not match a failed one. That test's rule that every case has a `tool_used` grader goes, because it is no longer true for every case.
- **The workflow** is tested by reading it, as the release workflow's tests do: its triggers, that forks are skipped, and that the CI and release workflows do not use it.
- **What only a real run can prove** is proved on the draft pull request: the sandbox starts on the CI machine, and a `regex` grader on the trace sees skill results. If either is false, the build stops and the user is told.

## Live test

1. The gates pass locally and the user has added the key.
2. The pull request opens as a draft. A temporary commit narrows the run to one case.
3. When that case gives a real result, the temporary commit is reverted and all 27 run.
4. The results and the cost go on TEMPER-116, then the pull request is marked ready.

Done means all 27 ran with every plugin loaded and gave real results. They need not all pass.

## Out of Scope

- Improving a role that does badly. Each gets its own card in Grilling.
- Running only the evals a change affects, or making the evals a required check. The user may choose either later.
- Running the evals on the user's Mac, `snrdev-temper-01` or incus1. Nothing changes on those machines.
- Changing `claude plugin eval`. A note for `/feedback` asks for a must-succeed option on `tool_used` and for evals to load a plugin's dependencies; the user sends it.

## Further Notes

- The cost and length of a full run are not known. The job's time limit is set from the live test.
- Results can change when the official marketplace updates a plugin. The printed versions show when that happened.
