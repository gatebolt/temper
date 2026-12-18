# TEMPER-1 step 2 (a): start each card in its own Incus container

Status: ready-for-agent. Part (a) of step 2; part (b) (work out, push, session log) is a later PR.

## Problem Statement

With `"sandbox": "incus"` set, the watcher refuses to run any card, saying containers aren't built yet. Step 1 gave the
user a VM with Incus, a ZFS pool `temper-cards` and an image `temper-card`, but nothing uses them. Cards still can only
run on the VM as the watcher's own user, where only the guard stands between a card and the VM's logins.

Real sandboxed runs also need the network wall and the login proxy (step 3). Until then a container has no working Claude
login, no Kaneo access, and can reach the private network, so it must not run real cards. But the container side has to
be built and checked live on `sandbox-test` now (decision 16).

## Solution

When `"sandbox": "incus"`:

- The watcher still refuses real runs, now saying the network wall and login proxy (TEMPER-1 step 3) aren't built yet.
- A hidden switch, `TEMPER_SANDBOX_UNFINISHED=1` in the watcher's own environment (never in watch.json), lets it run
  cards in containers for the live check, with a loud warning at start-up, before every card and in every session
  comment.
- With the switch: before each card is claimed the sandbox checks run again; a broken one stops the watcher and leaves the
  card in Ready. Each card then gets a fresh container from `temper-card` on the `temper-cards` pool, with nesting and the
  limits from watch.json. The repo goes in as a git bundle and the watcher's own temper plugin is copied in. The card's
  Claude session runs inside as `ubuntu` with a placeholder login, and the container is always deleted afterwards. At
  start-up the watcher deletes any card containers left behind.
- `temper sandbox incus` shows what the checks found and what will change, then asks `Use Incus sandboxing? [y/N]`.
- temper is removed from the image: the card always runs the watcher's own temper.

With `"sandbox": "off"`, nothing changes.

## User Stories

1. As the watcher's operator, I want `"sandbox": "incus"` to keep refusing real card runs until step 3, so that no card runs without the network wall and the login proxy.
2. As the operator, I want the refusal to say the network wall and login proxy aren't built yet (TEMPER-1 step 3), so that I know why and what's missing.
3. As the operator, I want the refusal to still say how to go back (`temper sandbox off`), so that I can run cards on the VM meanwhile.
4. As the developer running the live check, I want `TEMPER_SANDBOX_UNFINISHED=1` in the watcher's environment to let cards run in containers, so that I can check step 2 on `sandbox-test`.
5. As the operator, I want that switch to be read only from the watcher's environment and never from watch.json, so that nothing a card or a stray edit writes can turn it on.
6. As the operator, I want a loud warning at start-up when the switch is set, so that I can never miss that it's on.
7. As the operator, I want the same warning before every card it runs, so that each card's log shows it.
8. As the operator, I want the warning in every session comment on the card, so that the board shows it too.
9. As the operator, I want the sandbox checks to run again before each card's container is made, so that an Incus that broke after start-up is caught.
10. As the operator, I want a broken check before a card to stop the watcher and say why, so that no card ever runs outside a working sandbox.
11. As the operator, I want that check to run before the card is claimed, so that the card stays in Ready untouched.
12. As the operator, I want each card to run in a fresh container from the `temper-card` image, so that no card sees another's leftovers.
13. As the operator, I want each container on the `temper-cards` pool, so that the disk limit holds (ZFS with refquota).
14. As the operator, I want `security.nesting=true` set at launch, so that Docker works inside the card (the image doesn't carry it).
15. As the operator, I want memory, CPU, disk and process limits set at launch, so that one card can't starve the VM.
16. As the operator, I want those limits in watch.json under `sandboxLimits`, so that I can change them without a release.
17. As the operator, I want the limits to default to 8GiB memory, 4 CPUs, 40GiB disk and 2000 processes, so that it works without setting anything.
18. As the operator, I want each limit key optional, so that I can set one and keep the other defaults.
19. As the operator, I want a bad `sandboxLimits` value to stop the watcher at start-up with a clear message, like a bad `sandbox` value, so that a typo never runs cards unlimited.
20. As the operator, I want each container tagged `user.temper.card=<ticket>`, so that the watcher can find its own containers and never mistakes another for one.
21. As the operator, I want each container named `temper-<ticket>-<short run id>` in lowercase, so that I can tell them apart in `incus list`.
22. As the operator, I want the image build container (`temper-card-build`) and any other untagged container left alone, so that clean-up never deletes something it didn't make.
23. As the operator, I want the repo copied in as a git bundle of main, the base branch and the card's branch if it exists, so that the clone's config, hooks and other cards' worktrees stay out of the container.
24. As the operator, I want the bundle cloned inside to `/home/ubuntu/<repo>`, owned by `ubuntu`, so that the session can work in it.
25. As the operator, I want `origin` inside set to the GitHub URL with no credentials, so that git and gh know the repo but can't push.
26. As the operator, I want the watcher's own temper plugin dir copied to `/opt/temper`, owned by root and read-only to `ubuntu`, so that the card always runs the same temper as the watcher and can't change it.
27. As the operator, I want Claude started with `--plugin-dir /opt/temper` and temper not installed in the image, so that exactly one temper loads.
28. As the operator, I want the session started by `incus exec` as `ubuntu` (uid and gid 1000) in the repo folder, so that it never runs as root.
29. As the operator, I want the session's environment built from an allow list only (HOME, a fixed PATH, TEMPER_CARD, TEMPER_SESSION_ID, a placeholder CLAUDE_CODE_OAUTH_TOKEN), so that nothing from the VM's environment leaks in.
30. As the operator, I want no GitHub token, Kaneo key or real Claude login in any `incus` argument or anything pushed in, so that no secret ever enters a container.
31. As the operator, I want Claude inside started with the same flags as today (settings sources user only, strict MCP config, stream JSON, the prompt and session id), so that a project's settings and MCP servers still don't run.
32. As the operator, I want no guard or Safety Net hooks inside the container, so that VM-only paths aren't needed where the container is the wall.
33. As the operator, I want the session's stream output read just as today, so that progress lines, usage, the result and stalls work the same.
34. As the operator, I want the container always deleted after the session, whether it ended, crashed, stalled, went over budget or was stopped, so that nothing is left running or holding disk.
35. As the operator, I want a failure to delete the container reported as a note, not swallowed, so that I can clean it up by hand.
36. As the operator, I want the watcher to delete every container tagged `user.temper.card` at start-up, saying how many, so that a power cut or kill leaves nothing behind.
37. As the operator, I want a failed launch or push to end that card's run as a failed session (Blocked with the reason), with the container deleted, so that a broken container never hangs the watcher.
38. As the operator, I want the VM-side card settings, wrappers, hooks, key file and compose clean-up skipped in container mode, so that no VM path or key is prepared for a session that can't use it.
39. As the operator, I want the "cards run unsandboxed" warning left out in container mode, so that the log tells the truth.
40. As the operator, I want progress in container mode to come from the session's progress lines, so that the stall timer works without seeing the branch head.
41. As the operator, I want `"sandbox": "off"` to behave exactly as today, so that nothing I rely on changes.
42. As the operator, I want `temper sandbox incus` to show each check's finding after they pass, so that I see what it found.
43. As the operator, I want it to show what will change (the current setting to `incus`, and whether a running watcher restarts), so that I know what yes does.
44. As the operator, I want it to ask `Use Incus sandboxing? [y/N]` and switch only on yes, so that nothing changes by accident.
45. As the operator, I want anything but yes (including just Enter) to change nothing and say so, so that the default is safe.
46. As the operator, I want it to refuse with no terminal unless given `--yes`, so that scripts must say so on purpose.
47. As the operator, I want a broken check to stop it before the question, as today, so that I'm never asked to switch to a broken sandbox.
48. As the operator, I want docs/sandbox.md's image steps to drop the two temper plugin lines, so that the image holds no temper.
49. As the operator, I want docs/sandbox.md to say the image needs rebuilding only for superpowers or mattpocock-skills updates, not temper's, and that an image built with temper in it should be rebuilt, so that I keep it right.
50. As the operator, I want docs/sandbox.md's "Turn sandboxing on" to describe the question and the new refusal wording, so that the docs match.

## Implementation Decisions

- **Refusal and the switch.** The incus branch of the watcher's sandbox refusal keeps refusing after the checks pass, with
  wording naming the network wall and login proxy (TEMPER-1 step 3) and `temper sandbox off`. If the watcher's own
  environment has `TEMPER_SANDBOX_UNFINISHED=1` and the checks pass, it doesn't refuse; it posts the warning
  `watch: warning — TEMPER_SANDBOX_UNFINISHED is set: cards run in containers with no network wall and no login proxy; for
  the step-2 live check only` at start-up and before every card, and the session comment carries it. Only the exact
  value `1` counts. The switch is not in docs/sandbox.md; it is documented in this spec and the PR.
- **Settings.** `readWatchSettings` gains `sandboxLimits: { memory: string; cpus: number; disk: string; processes: number }`
  with defaults `8GiB`, `4`, `40GiB`, `2000`. Each key is optional and merged over the defaults. Memory and disk must be
  Incus size strings (digits plus a unit such as `MiB`, `GiB`, `GB`); cpus and processes positive integers. Anything else
  throws at start-up naming the key, like the `sandbox` check.
- **Checks before each card.** In container mode, the run of one card starts by running the sandbox checks again, before
  the card is claimed or anything else touches it. Any broken check stops the watcher the same way a refusal at start-up
  does (`watch: refused — …`, back-off, stop).
- **A new card container module** owns everything said to Incus for a card, only through the `incus` command (run with
  argument arrays, never a shell):
  - `launch`: `incus launch temper-card <name> -s temper-cards -c security.nesting=true -c limits.memory=… -c
    limits.cpu=… -c limits.processes=… -d root,size=… -c user.temper.card=<ticket>`. Name: `temper-<ticket>-<short run
    id>`, lowercase. Waits until the container can run commands.
  - `pushRepo`: makes a bundle on the VM from the board's clone (main, the base branch, and the card's branch if one
    exists), pushes it, clones it inside to `/home/ubuntu/<repo>` as `ubuntu`, sets `origin` to the clone's GitHub URL
    with no credentials, checks out the right branch for a fresh start or a resume, and removes the bundle. The local
    bundle is a temp file deleted afterwards.
  - `pushPlugin`: pushes the watcher's plugin dir to `/opt/temper`, root-owned, not writable by `ubuntu`.
  - `exec`: the command and args for `incus exec <name> --user 1000 --group 1000 --cwd /home/ubuntu/<repo> --env … --
    claude …`, for the existing session runner to spawn. The env is the allow list only.
  - `remove`: `incus delete --force <name>`.
  - `removeLeftovers`: lists containers carrying `user.temper.card` and deletes each; returns what it deleted and what it
    couldn't.
  It takes the run function, so it can be tested against a fake runner.
- **Session runner.** The existing session runner spawns `incus exec …` in place of `claude`; its stream reading,
  stderr log, stop and reap stay. Stopping the session stops `incus exec` locally; deleting the container ends
  everything inside it.
- **The card run in container mode**: checks → claim → launch → push repo and plugin → exec session → supervise as today
  (progress lines only, no branch head) → reap → always remove the container (in the same `finally` that guards today's
  session clean-up). Skipped in container mode: the VM-side card settings file, wrappers, card hooks, card git config,
  session Kaneo key file, and the VM's compose project removal. A launch or push failure Blocks the card with the reason
  and removes the container.
- **Claude's flags inside**: `-p <prompt> --session-id <id> --setting-sources user --strict-mcp-config --permission-mode
  bypassPermissions --output-format stream-json --verbose --plugin-dir /opt/temper`. No `--settings` file (no guard or
  Safety Net). The command is `claude` on the image user's PATH (`/home/ubuntu/.local/bin`).
- **Environment inside**: `HOME=/home/ubuntu`, a fixed PATH (`/home/ubuntu/.local/bin:/usr/local/sbin:/usr/local/bin:
  /usr/sbin:/usr/bin:/sbin:/bin`), `TEMPER_CARD`, `TEMPER_SESSION_ID`, `CLAUDE_CODE_OAUTH_TOKEN=<fixed placeholder>`.
- **Start-up**: in container mode the watcher removes leftovers after the checks pass and posts how many it deleted, and
  a note for each it couldn't. It doesn't post the unsandboxed warning.
- **`temper sandbox incus`**: after the checks pass, prints each check's finding, then what will change (`sandbox: <now>
  → incus`, and whether a running watcher restarts after its card or at once with `--now`), then asks `Use Incus
  sandboxing? [y/N]`. Only `y` or `yes` (any case) switches. Anything else prints that nothing changed and exits 1 (a
  refusal, as with a broken check). With no terminal on stdin it refuses with "run it in a terminal, or pass --yes";
  `--yes` skips the question. `temper sandbox off` and no argument are unchanged.
- **Docs**: docs/sandbox.md's image steps lose `claude plugin marketplace add gatebolt/temper` and `claude plugin install
  temper@temper`; "The image must never hold" lists the temper plugin, since the watcher brings its own; "After an
  update" says rebuilds are for superpowers and mattpocock-skills only, and that an image built with temper in it should
  be rebuilt; "Turn sandboxing on" describes the question and the new refusal wording.

## Testing Decisions

- Good tests check behaviour you can see from outside: the `incus` calls and their arguments, what is posted, what lands
  on the board, the exit codes and what the command prints. Not internal function calls.
- **The watcher** (`test/watch.test.mjs`, prior art: the sandbox refusal tests with `fakeBin` and a PATH of only the
  fake's folder): a fake `incus` logs every call; its `exec` runs the existing fake-claude so a card runs end to end.
  Covers: the new refusal wording; the switch (exact `1` only) with its warnings at start-up, before each card and in the
  session comment; checks before each card, with a broken one stopping the watcher and leaving the card in Ready; launch
  flags, pool, nesting, limits (defaults and from watch.json) and tag; bundle and plugin pushes; the exec user, cwd,
  env allow list and Claude flags; that no secret the watcher holds appears in any `incus` argument; the container
  deleted after a normal end, a crash, a stall and a stop; a failed launch Blocking the card; start-up clean-up of tagged
  containers only; no unsandboxed warning; `"sandbox": "off"` making no `incus` call at all.
- **readWatchSettings** (same file, prior art: the `sandbox` setting tests): `sandboxLimits` defaults, a partial
  override, and each bad value refused with its key named.
- **The card container module**, unit-tested directly against a fake run function: the exact argument lists for launch,
  pushes, exec and delete; naming; leftover listing that picks only tagged containers; errors surfaced.
- **`temper sandbox`** (`test/vm-sandbox-command.test.ts`, fake VM, prior art: its existing tests): findings and the
  change shown; yes switches, no and Enter don't; no terminal refuses without `--yes`, and `--yes` switches; broken
  checks stop it before the question.
- **The docs**: if `test/skills-text.test.mjs` or similar checks the docs' text, update it; otherwise no test.
- The live check on `sandbox-test` is manual and run by the user, below.

## Out of Scope

- Part (b): the git bundle out of the container, checking it, accepting only the card's branch and pushing from the VM;
  copying Claude's session log out and back in for a resume; saving a leftover container's commits before deleting it;
  regular bundles during the work.
- Step 3: the network wall and the login proxy (Claude and Kaneo). Step 4: the package store. Step 5: landing checks in
  a container.
- Kaneo access from inside the container: the card session has no key in step 2, so it can't move or comment on its card.
- Installing anything: temper never installs Incus and never uses sudo.
- Rebuilding the image, or warning when it's out of date (TEMPER-59). Other sandbox types (TEMPER-38, TEMPER-58).
  Parallel cards (TEMPER-3).

## Further Notes

- **The live check** (decision 16), run by the user on `sandbox-test` with a test card on a test board: set
  `"sandbox": "incus"`, start the watcher with `TEMPER_SANDBOX_UNFINISHED=1`, move the test card to Ready. Expected: the
  warnings; a container `temper-<ticket>-…` with the limits and tag (`incus config show`); the repo and `/opt/temper`
  inside; Claude starts as `ubuntu` and fails with a 401 from the placeholder login; the card is Blocked with that
  reason; the container is gone afterwards. Then kill the watcher mid-card and restart it: the leftover is deleted.
- Decisions behind this: `.scratch/kanban-driven-workflow/sandbox-decisions.md` (1, 2, 6, 12–14, 16, 19, 20) in the main
  checkout, and the grill on 2026-12-18 (refuse with a hidden switch; deleting the container moves into part (a); the
  watcher's own temper replaces the image's).
- TEMPER-1 couldn't be read during the grill (Kaneo 401); the decisions file was the source.
