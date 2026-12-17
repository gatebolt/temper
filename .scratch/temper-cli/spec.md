# Spec: one `temper` CLI on npm

Status: ready-for-agent
Card: TEMPER-36. Decisions: `decisions.md` beside this file. Tool facts: `research/installer-facts.md`.

## Problem Statement

Setting up a watcher VM is manual. `temper-watch install` does only the last step, the command is hard to reach (it lives in the plugin's versioned folder, off PATH), and the service keeps running old code after a plugin update until someone reinstalls it. Nothing tells the user whether a VM is healthy, replaces an expired token safely, pauses work for maintenance, frees disk space or removes temper cleanly.

The watcher ships inside the Claude Code plugin, though it only ever runs on the VM. Its code is untyped JavaScript with no linter or formatter.

## Solution

One command, `temper`, from one TypeScript project published to npm as `@gatebolt/temper`. The user installs it with npm on a VM that already has Node, and runs `temper install`. The same command then reports health, updates, pauses, stops, rotates secrets, shows logs, prunes and uninstalls.

The watcher and the code it shares with the plugin move into that project and become TypeScript, behaving exactly as before. The plugin keeps the Claude Code commands and skills. `temper-watch` is removed.

Releases come from a button in GitHub.

## User Stories

Setting up

1. As a VM owner, I want to install temper with one npm command, so that I don't have to find a script inside a plugin folder.
2. As a VM owner, I want `temper install` to check every requirement before changing anything, so that a failed install leaves nothing half done.
3. As a VM owner, I want every problem listed at once with its reason and fix, so that I don't fix them one run at a time.
4. As a VM owner, I want temper never to install system tools or use sudo, so that I stay in charge of my machine.
5. As a VM owner, I want a Node that is too old refused with a clear message, so that I know what to upgrade.
6. As a VM owner, I want install to check that Claude is signed in, so that the first card doesn't fail on it.
7. As a VM owner, I want install to check git's name and email, so that the watcher can commit.
8. As a VM owner, I want install to check lingering and print the command that turns it on, so that the watcher keeps running after I log out.
9. As a VM owner, I want a missing Docker to be only a warning, so that I can run repos that don't need it.
10. As a VM owner, I want install to set up Superpowers and Matt's skills, so that card sessions find the skills they load.
11. As a VM owner, I want to type the Kaneo key and GitHub token at a hidden prompt, so that they never appear on screen, in history, in a process list or in a log.
12. As a VM owner, I want each secret tested before it is saved, so that a bad paste is caught at once.
13. As a VM owner already signed in to gh, I want to be asked whether to use that sign-in, so that temper never replaces it without my say.
14. As a VM owner, I want to run install again safely, so that it skips what is done and asks only for what is missing or no longer works.
15. As a VM owner, I want to set up without building yet, so that I can look around first.
16. As the owner of a VM running the old `temper-watch` service, I want install to switch it over in place, so that my key, clones and unfinished cards carry on.
17. As a VM owner, I want install refused as root, so that the service and sign-ins belong to the right user.
18. As a macOS user, I want the VM commands refused with the reason, so that I don't run cards unsandboxed on my own machine.

Seeing what is going on

19. As a VM owner, I want `temper status` to lead with running, paused or stopped, so that I know the state at a glance.
20. As a VM owner, I want each failed check to print its fix, so that I can act on it.
21. As a VM owner, I want status to check each linked repo, so that I learn that a token can't reach it, or that `/temper:setup` hasn't been run, before a card fails.
22. As a VM owner, I want status to say that push rights can't be proven, so that I don't read too much into a pass.
23. As a VM owner, I want to see the current card, queue, open PRs, Blocked cards and last events, so that one command answers "what is it doing?".
24. As a VM owner, I want status to change nothing, so that I can run it at any time.
25. As a script author, I want a non-zero exit when a check fails, so that monitoring can use it.
26. As a VM owner, I want events and service crashes in one stream, so that I see a crash where it happened.
27. As a VM owner, I want logs for one card, so that I can follow what went wrong with it.
28. As a VM owner, I want to print logs without following, so that I can paste them somewhere.

Controlling the watcher

29. As a VM owner, I want `pause` to finish the current card and start no more, so that I lose no work.
30. As a VM owner, I want open PRs followed while paused, so that a merged card still moves to Done.
31. As a VM owner, I want a pause to survive a reboot, so that it ends only when I say so.
32. As a VM owner, I want `stop` to switch the watcher off at once, so that I can end something going wrong.
33. As a VM owner, I want `stop` to name a card being built and ask first, so that I don't cut it off by mistake.
34. As a VM owner, I want a stopped watcher to stay off across reboots until `start`, so that it doesn't quietly begin spending again.
35. As a VM owner, I want each command to say exactly what it does, in its help and when run, so that I never confuse pause with stop.

Keeping it current

36. As a VM owner, I want `temper update` to wait for the current card, so that its files don't change under it.
37. As a VM owner, I want to cancel that wait, so that the watcher carries on as before.
38. As a VM owner, I want `--now` to skip the wait, so that I can update at once.
39. As a VM owner, I want a paused or stopped watcher left that way after an update, so that updating never restarts work.
40. As a VM owner, I want a failed start reported with the command for the previous version, so that I can go back.
41. As a VM owner who updates with npm directly, I want the watcher to notice between cards and restart itself, so that it never stays on old code.
42. As a VM owner, I want to replace the GitHub token or Kaneo key in one command, so that an expired secret is a quick fix.
43. As a VM owner, I want the old secret kept when the new one fails its test, so that a bad paste can't break the watcher.
44. As a VM owner, I want to be told how to revoke the old secret, so that a leaked one stops working.

Diagnosing

45. As a board reader, I want each session comment to name the temper, Claude Code and plugin versions, so that I can tie a failure to a version.
46. As a board reader, I want a temper change during a session called out on the card, and in its Blocked note, so that the likely cause is visible.
47. As a board reader, I want the PR comment to name the temper version, so that I know what opened it.
48. As a VM owner, I want every start and version change in the events log, so that I can trace changes made between cards.

Cleaning up

49. As a VM owner, I want `prune` to list leftovers with sizes and ask before deleting, so that I know what goes.
50. As a VM owner, I want anything uncommitted or unpushed kept and named, so that prune never loses work.
51. As a VM owner, I want unfinished cards never offered, so that they can carry on.
52. As a VM owner, I want prune to delete nothing when Kaneo can't be reached, so that it never guesses which cards are finished.
53. As a VM owner, I want `uninstall` to remove only what is temper's, so that my other tools are untouched.
54. As a VM owner, I want uninstall to ask before deleting temper's files, and to name branches that exist only on the VM, so that a half-built card isn't lost by accident.

Building and releasing temper

55. As a maintainer, I want the code in TypeScript with standard tools, so that mistakes are caught before they run.
56. As a maintainer, I want the conversion to change no behaviour, so that I can trust it.
57. As a plugin user, I want the plugin to work without a build step or anything new to install, so that nothing changes for me.
58. As a maintainer, I want to release by pressing a button and choosing patch, minor or major, so that PRs carry no version numbers.
59. As a maintainer, I want npm to trust the workflow rather than a stored token, so that there is no secret to leak.
60. As a maintainer, I want npm and the plugin to share one version, so that they can't drift apart.

## Implementation Decisions

### The project

- One project in this repo: pnpm, `tsc`, ESLint with typescript-eslint, Prettier. Package `@gatebolt/temper`, binary `temper`, public, MIT, the same Node range as today.
- All watcher and shared modules become TypeScript in place. No module is split, merged or renamed beyond its extension, and no logic is reordered. Converted files stay out of Prettier until PRs #24 and #25 have landed.
- Only syntax that Node can strip is used (no enums, namespaces or parameter properties), and relative imports name the `.ts` file, so the plugin runs the source directly. Checked on Node 22.21.0.
- Node refuses to strip types under `node_modules`, so the npm package ships JavaScript compiled by `tsc`, with imports rewritten. The package also carries everything a card session loads from the plugin folder: skills, agents, the plugin manifest and the internal helpers. The watcher passes the package's own folder as the plugin folder.
- Small JavaScript launchers without an extension stay for the internal helpers, whose names don't change. The check that has to run on an old Node in order to refuse it stays in old-Node syntax.
- `temper-watch` is removed. The service name and the state, share and config folders keep their names, so an existing VM's data carries on. The guard refuses card sessions the `temper` command, as it did `temper-watch`.

### The command

- One entry takes the arguments and its surroundings (home, environment, platform, terminal, command runner) and returns an exit code. Flags use Node's own `parseArgs`. Exit codes: 0 fine, 1 failed or a check broken, 2 wrong usage.
- Every VM command refuses macOS and any platform but Linux. All refuse root.
- Each health check is one unit: a name, a result (ok, broken, warning), what was found, and its fix. Install's first step, `status` and `/temper:setup`'s credential check draw on the same checks.
- A secret is described in one place: what to ask for, how to test it, where and how it is saved, how to revoke it, and whether the watcher must restart. Install and rotate both use it. PR #25's switch to the bot's email and password changes only that place.
- Secrets are read from the terminal in raw mode with no echo, and the terminal is restored on every way out, Ctrl-C included. Without a terminal the command refuses. A secret reaches another program only on its standard input. The Kaneo file is written whole or not at all, mode 0600. The GitHub token goes to gh's own storage in a file, since a user service has no keyring.
- A GitHub token is tested before it replaces the stored one, by reading each linked repo with it. The result says that push rights can't be proven, and lists the permissions needed.

### The watcher's new behaviour

- A pause is a file in the state folder. The watcher reads it before starting any session, fix sessions included; landing and PR upkeep carry on. The status file records that the watcher has seen the pause and is idle, which is what the waiting commands watch for, so a card that starts just as the pause is written is still waited for.
- `update` and `rotate kaneo` wait by using the pause, and remove only a pause they made, also when cancelled.
- `stop` disables and stops the service; `start` enables and starts it.
- Before each card the watcher compares its own version with the one on disk. When they differ it logs both and exits in the way that makes systemd start it again.
- The status file gains the running version, the pause and when the current card started.
- The session comment, the Blocked note, the PR comment and the events log carry versions as stories 45 to 48 say. A version that can't be read is written as unknown and never blocks a card.

### Update, prune and uninstall

- `update` asks npm for the latest version. When it is newer: wait, stop, install that exact version globally, update the two plugins, write the service file again, start, check. When there is nothing newer but the running version differs from the installed one, it waits and restarts. A global npm folder the user can't write to is a failed check whose fix is npm's own advice, not sudo.
- `prune` takes a card as finished when it is Done or gone from Kaneo. It keeps any worktree with uncommitted changes or commits not on GitHub, and skips the repo being built. Docker leftovers are found by the compose project names temper gives cards.
- `uninstall` stops and removes the service, then asks one question about the state, share and config folders and temper's Docker leftovers. It ends by printing how to remove the npm package, and that gh still holds the token and Claude the plugins.

### Releases

- CI runs the install, lint, type check, tests on Node 22.21 and 24, the build and the plugin validation.
- The release workflow is started by hand on main with patch, minor or major. It runs CI, raises the version in both manifests in a pull request, merges it, tags, publishes from a GitHub-hosted runner through npm trusted publishing, and creates a GitHub release. It can be run again after a failure part way through.
- This pull request sets 0.17.0. The first publish is made by the user, since npm can only trust a workflow for a package that exists.

### Docs

- The README's board, watcher, uninstall and layout sections describe `temper`. `/temper:setup`, `/temper:ticket` and `/temper:project` name `temper install` where they named `temper-watch`. This repo's own gates gain the install step, lint and type check.

## Testing Decisions

- A good test drives the command the way a user does and checks what they would see: the output, the exit code, the files left behind and the commands run. It doesn't reach into helpers.
- **One new seam: the command's entry**, called with a temporary home, fake `systemctl`, `loginctl`, `journalctl`, `npm`, `gh`, `claude` and `docker` programs, the fake Kaneo server, a chosen platform and a scripted terminal. This follows the existing service tests, fake programs and hermetic git fixtures.
- **The existing watcher seam** (a watcher cycle against the fake Kaneo, gh and claude) covers pausing, the version check, and the versions on cards.
- **The conversion** is proven by the existing tests with only their import paths changed. The tests of `temper-watch`'s own verbs are replaced by tests of the new commands.
- **The package** is tested as packed: unpack it under a `node_modules` folder, run `temper --help` and an internal helper, and check that the skills and manifest are there. Another test checks that the two versions match.
- Every command that takes a secret has a test that the secret appears in no output, argument, log or repo file, on failure too.
- Every command has a test that running it twice is safe.
- Tests stay on Node's own runner; new ones are in TypeScript.
- Real systemd, journald, npm publishing, GitHub's token behaviour, Docker and Claude's plugin loading can't be tested here. They go on the Linux rig list.

## Out of Scope

- Unattended install from secret files (after TEMPER-1).
- Creating the VM, sandboxing card sessions (TEMPER-1).
- Installing Node, git, gh, Claude or Docker.
- Splitting the large watcher modules (TEMPER-32) and upkeep inside live mirrors (TEMPER-31).
- The bot account (PR #25), unless it merges first. Then install and rotate ask for its email and password.
- Automatic rollback, and choosing release versions from PR titles.

## Further Notes

- PRs #24 and #25 are open and change files converted here. When the user says one has merged, main is merged into this branch (never a rebase or force-push) and its changes are carried into the TypeScript files.
- To check early in the build, since the design rests on them: a card session started with the npm package as its plugin folder loads Superpowers and Matt's skills; and adding a package manifest at the repo root doesn't change how Claude Code installs the plugin.
- To check on the release workflow: the repo's rule about extra approval for unattributed changes may hold up a bot's pull request. The user must turn on "Allow GitHub Actions to create and approve pull requests".
- npm's docs say a new trusted publisher must complete its first publish within two days of being set up.
- The pull request ends with the list of what only the Linux rig can test.
