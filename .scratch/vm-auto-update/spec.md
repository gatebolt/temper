# Watcher VMs update temper by themselves (TEMPER-69)

Status: ready-for-agent
Card: TEMPER-69 on the TEMPER board (Grilling). Follow-up: TEMPER-70 (central report).
Grill decisions: `.scratch/vm-auto-update/decisions.md`, also posted on TEMPER-69.

## Problem Statement

Each watcher VM runs temper (the npm package `@gatebolt/temper`) as a systemd user service. Keeping several VMs current
means logging in to each one and running `temper update` by hand. VMs that the user forgets drift behind, and every
release costs one login per VM.

## Solution

Each VM runs the existing `temper update` by itself, once a night, from a systemd user timer that sits beside the
watcher's service. It always waits for the card being built, takes every new version except one whose first number
changed, and records what it did where `temper status` and `temper logs` show it. It is on by default. The new
command `temper auto-update on|off` switches it, and off stays off until the user switches it on again. The user's
last `temper update` by hand on each existing VM brings the timer with it; after that the VM keeps itself current.

## User Stories

1. As a VM owner, I want each VM to update temper by itself every night, so that I don't log in to every VM after each release.
2. As a VM owner, I want the automatic update to wait for the card being built, so that no card is ever cut off by an update.
3. As a VM owner, I want the automatic update to wait however long that card takes, so that a long card still finishes.
4. As a VM owner, I want the runs spread over a random delay of up to an hour after 03:00, so that my VMs don't all update at the same moment.
5. As a VM owner, I want a VM that was off at 03:00 to run the update when it next starts, so that a VM that sleeps at night still catches up.
6. As a VM owner, I want a failed automatic update to leave the old version running, so that a bad night never takes a VM down.
7. As a VM owner, I want a failed automatic update not to be retried before the next night, so that a broken npm or a bad release never makes a VM loop.
8. As a VM owner, I want a version whose first number changed (1.0.0, 2.0.0, …) to be skipped, so that I install big changes myself, when I choose.
9. As a VM owner, I want every other new version taken, so that small fixes reach every VM without me.
10. As a VM owner, I want a skipped version named in `temper status` with what to run, so that I know a big version waits for me.
11. As a VM owner, I want automatic updates on by default on new VMs, so that a new VM needs nothing more from me.
12. As a VM owner, I want my existing VMs to get automatic updates from their next `temper update` by hand, so that I log in to each one only once more.
13. As a VM owner, I want `temper auto-update off`, so that I can keep one VM on the version it has.
14. As a VM owner, I want `temper auto-update on`, so that I can switch it back on.
15. As a VM owner, I want `temper auto-update` with no argument to say whether it's on, so that I can check without reading files.
16. As a VM owner, I want off to stay off through `temper update` and `temper install`, so that nothing switches it back on behind my back.
17. As a VM owner, I want switching it on or off to need no watcher restart and ask no question, so that it's instant and safe to run anytime.
18. As a VM owner, I want the switch to keep my other settings in watch.json, so that switching never loses my sandbox or limits.
19. As a VM owner, I want watch.json's `autoUpdate` checked as strictly as `sandbox`, so that a typo is reported, not taken as a guess.
20. As a VM owner, I want `temper status` to show whether it's on, when it last ran, what it did and when it runs next, in one line, so that one look tells me the state.
21. As a VM owner, I want `temper status` to warn when it's on but the timer is missing or disabled, with `temper auto-update on` as the fix, so that a silently dead timer is caught.
22. As a VM owner, I want each automatic run to leave one line in `temper logs`, so that I can see its history next to the watcher's.
23. As a VM owner, I want a line when the automatic update starts waiting for a card, so that I can see why the queue is held at night.
24. As a VM owner, I want `temper update` run by hand to log how it ended in the same shape, so that every update leaves the same kind of line.
25. As a VM owner, I want `temper install` to create the timer unless I switched it off, so that a new VM is complete after install.
26. As a VM owner, I want `temper uninstall` to always remove the timer, so that nothing of temper is left running.
27. As a VM owner, I want each update to put the timer back as that version writes it, so that the timer always matches the version installed.
28. As a VM owner, I want the night's update to log a failure and try the next night when another temper command is at work, so that it never fights a command I'm running.
29. As a VM owner, I want no secrets in the timer files or in watch.json, so that the update adds nothing worth stealing.
30. As a VM owner with automatic updates off, I want temper to behave exactly as today, so that switching it off is a full way back.
31. As a maintainer, I want the timer files checked by real systemd in `pnpm test`, on my Mac and in CI alike, so that a broken timer can't ship while the fakes pass.

## Implementation Decisions

- **One update path.** The timer never runs a second update. It starts a one-shot user service that runs a hidden
  command, `temper scheduled-update`. Like `finish-update`, it is left out of `temper --help`. It reads the setting
  and does nothing when it's off. It asks npm for the newest version and applies the first-number rule. Then it
  calls the existing update code (`run` with now = false), unchanged, and records the result. The first-number rule
  is the only check added before the update. The update's own lock, pause, wait, install, plugin update, finish step
  and failure handling are reused as they are.
- **Where the outcome comes from.** The update today returns only an exit code. The hidden command needs to tell
  updated X→Y, already newest, skipped and failed-with-why apart. Get that from the version installed before and after,
  the exit code, and the first line of what the update said on stderr. If a small return value from the update's
  internals is cleaner, that is allowed, as long as the update itself does not change.
- **Units.** Two new user units sit beside `temper-watch.service`:
  - `temper-update.timer`: `OnCalendar` daily at 03:00 local, `RandomizedDelaySec=1h`, `Persistent=true`, enabled for
    `timers.target`.
  - `temper-update.service`: `Type=oneshot`, no `Restart=`, no start timeout (a card may take hours). It has the same
    node, script and PATH as the watcher's unit, and holds no secrets. Its `ExecStart` runs `temper scheduled-update`.
  - The service module writes, reads, renews and removes them, the same way it does `temper-watch.service`.
- **Setting.** `"autoUpdate": "on" | "off"` in `~/.config/temper/watch.json`. A missing key means on. Any other value
  is an error, the same kind and wording as an unknown `sandbox`. It belongs to watch.json's existing settings reader.
- **Command `temper auto-update [on|off]`.**
  - No argument says which is set.
  - `on` / `off` writes the key, keeping every other key, the file's mode and the link refusal, the same way
    `temper sandbox` writes `sandbox`. Then it creates and enables the timer, or disables and removes it.
  - It doesn't touch the watcher, asks nothing and has no `--now`. It takes temper's command lock, so it can't race
    an update.
  - It logs `auto-update: on — switched on by temper auto-update on` (and the same for off).
  - Wrong usage gives exit code 2, as the other commands do.
- **Lifecycle.**
  - `temper install` creates and enables the timer unless the setting is off.
  - The update's finish step (`finish-update`, by the newly installed version) writes the timer anew unless the
    setting is off. It removes the timer when the setting is off. This is how an existing VM gets the timer.
  - `temper uninstall` always disables and removes both units.
  - Off stays off: nothing but `temper auto-update on` creates the timer while the setting is off.
- **Last result.** Each run writes `auto-update.json` in temper's state folder:
  - `at` (ISO time)
  - `result`: `updated` | `newest` | `skipped` | `failed`
  - `from` and `to` versions, where they apply
  - `why`, the first line, with secrets hidden
  - It is written whole (as other state files are), and only the latest run is kept.
- **Log lines.** These go in the events log, in its `<who>: <what> — <detail>` shape:
  - `auto-update: updated — 0.19.0 → 0.20.0`
  - `auto-update: nothing to do — 0.20.0 is the newest`
  - `auto-update: skipped — 1.0.0 is out; run temper update to install it`
  - `auto-update: failed — <first line of why>`
  - `auto-update: waiting — LINK-20 is being built` (when the wait for a card begins)
  - `temper update` run by hand adds `update: updated — X → Y` / `update: failed — <why>` beside its existing
    "installing" line, so every update logs how it ended.
- **Status.** One line goes under the header line:
  - On: `Auto-update: on — last ran 03:41, updated 0.19.0 → 0.20.0; next run tomorrow 03:22`. The middle part can
    also be "0.20.0 is the newest", "skipped 1.0.0: run temper update", "failed: <why>" or "hasn't run yet".
  - Off: `Auto-update: off — temper auto-update on switches it on`.
  - "next run" comes from systemd (the timer's next elapse time), read with the same time-zone care as
    `runningSince`.
  - A warning check is added when the setting is on but the timer is missing or not enabled, with the fix
    `temper auto-update on`.
  - A watch.json that can't be read is already a broken check; the line then says the setting can't be read.
- **Another command at work.** When the night's run can't take the lock, it records `failed` with "another command is
  at work" and exits. The timer tries again the next night.
- **README.** One short section under "Update it". It says the update runs nightly by itself, that a new first number
  waits for you, and how to switch it with `temper auto-update on|off`.

## Testing Decisions

- A good test types `temper` commands on the fake VM and checks only what a user could see or find: the output, the
  exit code, watch.json, the unit files, `auto-update.json`, the events log, and the commands sent to the fake
  systemctl and fake npm. No test reaches into the update's internals.
- The prior art is the update tests (fake npm with versions, fake systemctl, the card-wait and failure cases), the
  sandbox command tests (setting written, other keys kept, bad watch.json) and the status tests. The new tests follow
  their helpers.
- The night's run is tested by running `temper scheduled-update` the way the timer would. Cover each outcome:
  updated, newest, skipped for a new first number, failed (npm down, install failed: the old version still runs),
  setting off (does nothing), another command at work, and waiting for a card then updating.
- Command tests: on, off, no argument, bad argument, bad watch.json, other keys kept, timer created or removed.
- Lifecycle tests: install with on and with off, the finish step restoring or removing the timer per setting,
  uninstall removing it, and off staying off through update and install.
- Status tests: each result line, "hasn't run yet", off, and the missing-timer warning.
- Real systemd checks the unit files inside `pnpm test`. A test runs systemd's own checker (`systemd-analyze verify`
  on both units, `systemd-analyze calendar` on the schedule) inside a Docker container. The image is pinned by digest
  and has systemd. It is the same container on the user's Mac, GitHub and Blacksmith CI (Ubuntu 24.04, Node 22 and
  24). There's no skip and no environment switch: without Docker the test fails and says Docker is needed. Keep the
  image small and its run short. The CI workflow needs no new step.

## Out of Scope

- Rolling back by itself to an older version.
- Updating Claude Code itself.
- Reporting updates anywhere but `temper status` and `temper logs` (TEMPER-70).
- Retrying a failed night before the next night.
- A limit on how long the update waits for a card.

## Further Notes

- temper is 0.19.0, so under the first-number rule every version until 1.0.0 is taken automatically.
- While the night's update waits for a card, no new card starts, and other changing temper commands are refused (as
  with `temper update` by hand). `temper status` and `temper logs` still work.
- The README already says that `npm install -g` alone skips the plugins. The timer always goes through
  `temper update`, so the plugins are updated too.
