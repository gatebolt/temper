# Nightly self-update for watcher VMs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each watcher VM runs the existing `temper update` by itself each night from a systemd user timer, switched with `temper auto-update on|off`, with its outcome in `temper status` and `temper logs`.

**Architecture:** Two new user units, `temper-update.timer` and `temper-update.service`, live beside `temper-watch.service`. The one-shot service runs the hidden command `temper scheduled-update`, which checks the setting and the first-number rule, then calls the update command unchanged through a wrapper that records the outcome. The wrapper is shared with `temper update` run by hand, so both log how they ended. The timer is created by install and finish-update, switched by `temper auto-update`, and removed by uninstall.

**Tech Stack:** TypeScript on Node 22/24 (type stripping), `node:test`, the fake VM in `test/helpers/fake-vm.ts` (shell fakes for systemctl and npm), Docker for the real-systemd check.

**Spec:** `.scratch/vm-auto-update/spec.md` (grill decisions: `.scratch/vm-auto-update/decisions.md`)

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:feature`, which checks the branch and opens the pull request. temper's
finish takes the place of `superpowers:finishing-a-development-branch` here.

Before writing code, every implementer loads `temper:stack-skills`' Writing section.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

While working, for each file you change, run only the test files that mention it
by path, file name, or the name it's known by — its file name without extension,
or its folder's name for an index file like `SKILL.md` or `index.*` (search the
repo's test folder for each); when none do, run no tests. A test that reaches it
only indirectly is left to the gate run. Don't run the full suite inside a task.
After the last task, and before the final whole-branch review, the controller runs
every gate command in `.claude/temper.md` once; not an implementer.

## Global Constraints

- Commits: subject line only, no body, no trailer (not even Co-Authored-By); lowercase, at most 80 characters; one logical change per commit, and each commit passes its gates.
- Gates: `pnpm install --frozen-lockfile; pnpm typecheck; pnpm lint; claude plugin validate .; pnpm test`.
- Reuse `temper update` as it is: no second update path. The update's lock, pause, wait, install, plugin update, finish step and failure handling stay unchanged.
- No secrets in the unit files, in watch.json or in `auto-update.json`. Text from a failure is passed through `hide(vm.secrets, …)` (lib/vm/context.ts) before it is stored or logged.
- With `"autoUpdate": "off"`, nothing behaves differently from today except the new log lines of `temper update` by hand and the status line.
- Setting: `"autoUpdate": "on" | "off"` in `~/.config/temper/watch.json`. A missing key means `on`.
- Schedule, exactly: `OnCalendar=*-*-* 03:00:00`, `RandomizedDelaySec=1h`, `Persistent=true`. No retry before the next night.
- Log lines (events log, `appendEvent`) exactly:
  - `auto-update: updated — <from> → <to>`
  - `auto-update: nothing to do — <version> is the newest`
  - `auto-update: skipped — <version> is out; run temper update to install it`
  - `auto-update: failed — <first line of why>`
  - `auto-update: waiting — <ticket> is being built`
  - `auto-update: on — switched on by temper auto-update on` / `auto-update: off — switched off by temper auto-update off`
  - The same `updated` / `nothing to do` / `failed` lines with `update:` in place of `auto-update:` for `temper update` by hand.
- Status line under the header, exactly in these shapes; times through `localTime` (lib/vm/control.ts):
  - `Auto-update: on — last ran <time>, updated <from> → <to>; next run <time>`
  - The middle part can also be `<v> is the newest`, `skipped <v>: run temper update`, `failed: <why>`, or `hasn't run yet`.
  - Off: `Auto-update: off — temper auto-update on switches it on`
  - With no next time from systemd, `; next run <time>` is left out.
- README: one short section under "Update it", no waffling.
- Tests go through `main(argv, vm)` on `fakeVm()`, except the real-systemd test, which runs in Docker and has no skip and no environment switch.

## Review Focus

1. **A failure between the npm view and the install.** Examples are a timeout, an E404, or npm printing nothing. The old version must keep running, and `auto-update.json` must record `failed` with the first line of why. Owned by Task 5: `a failed npm view records failed and changes nothing`.
2. **Cancelled.** Ctrl-C on a hand `temper update` still exits 130 with `Cancelled.`, and no `update: failed` line is logged for a cancel. Owned by Task 4: `a cancelled update logs nothing`.
3. **A broken watch.json at 03:00.** `scheduled-update` can't tell the setting, so it does nothing, records `failed` with the settings message, and exits 1. Owned by Task 5: `an unreadable watch.json records failed and updates nothing`.
4. **The setting switched off by hand-editing watch.json, with the timer still there.** `scheduled-update` must do nothing. Owned by Task 5: `with the setting off it does nothing and records nothing`.
5. **No watcher installed.** `temper auto-update on` on a VM without `temper-watch.service` writes the setting but no timer, and says `temper install sets up the timer`. Owned by Task 3: `on without a watcher writes the setting and says install sets up the timer`.

---

### Task 1: The `autoUpdate` setting

**Files:**
- Modify: `lib/watch.ts` (`DEFAULT_SETTINGS`, `readWatchSettings`)
- Test: `test/watch.test.mjs` (beside the existing `sandbox must be one of` test)

**Interfaces:**
- Produces: `export type AutoUpdate = 'on' | 'off'`, `export const isAutoUpdate = (v: unknown): v is AutoUpdate`, and `readWatchSettings(...)` returning `autoUpdate: AutoUpdate` (default `'on'`), all in `lib/watch.ts`.

- [ ] **Step 1: Write the failing tests**
  - `autoUpdate defaults to on`: no watch.json → `readWatchSettings({ home }).autoUpdate === 'on'`. A watch.json of `{}` gives the same.
  - `autoUpdate off is read`: `{"autoUpdate":"off"}` → `'off'`.
  - `autoUpdate takes only on or off`: each of `"yes"`, `true`, `1` throws `~/.config/temper/watch.json: autoUpdate must be on or off`.
- [ ] **Step 2: Run them to see them fail:** `node --test test/watch.test.mjs`. The FAIL shows `autoUpdate` is undefined.
- [ ] **Step 3: Implement.** Add `autoUpdate: 'on'` to `DEFAULT_SETTINGS` and its type. Add the check after the sandbox check, with the exact message above.
- [ ] **Step 4: Run them to see them pass:** `node --test test/watch.test.mjs`.
- [ ] **Step 5: Commit:** `git commit -m "read the autoupdate setting from watch.json, on unless set off"`

### Task 2: The timer units, with real systemd checking them

**Files:**
- Modify: `lib/vm/service.ts`
- Modify: `test/helpers/fake-vm.ts` (fake systemctl knows the timer)
- Create: `test/systemd/Dockerfile`
- Create: `test/vm-systemd.test.ts`

**Interfaces:**
- Produces, in `lib/vm/service.ts`:
  - `export const TIMER = 'temper-update'`
  - `export const timerPath = (home: string) => …/.config/systemd/user/temper-update.timer`
  - `export const updateUnitPath = (home: string) => …/temper-update.service`
  - `export function timerText(): string`
  - `export function updateUnitText({ node, script, folders }: { node: string; script: string; folders: string }): string`. `folders` is the PATH value, as `readUnit` returns it.
  - `export async function writeTimer(vm: Vm): Promise<void>`. It takes node, script and folders from `readUnit(vm.home)`, the watcher's own unit, so the update runs exactly as the watcher does. It writes both files, runs `daemon-reload`, then `enable --now temper-update.timer`. It throws `Error('no watcher service to run the update as')` when the watcher's unit names no node or script.
  - `export async function removeTimer(vm: Vm): Promise<void>`. When either file is there it runs `disable --now temper-update.timer`, deletes both files and runs `daemon-reload`. Otherwise it does nothing.
  - `export async function timerFacts(vm: Vm): Promise<{ installed: boolean; enabled: boolean; next: string | null }>`. `installed` means the timer file is there. `enabled` comes from `is-enabled temper-update.timer`. `next` comes from `show temper-update.timer -p NextElapseUSecRealtime --value`, read with `TZ=UTC` and parsed as `runningSince` does, giving an ISO string or null.
- Produces, in fake-vm: a `timer` field in `systemctl.state` (`enabled` | `disabled`, default `disabled`), exposed as `state.timer`, and a settable `state.next`, the printed next elapse (default `Fri 2026-12-18 03:22:00 UTC`). The fake answers:
  - `--user enable --now temper-update.timer`: needs the timer file, otherwise fails as `unit()` does; sets `timer=enabled`.
  - `--user disable --now temper-update.timer`: sets `timer=disabled`.
  - `--user is-enabled temper-update.timer`: prints `enabled`, or prints `disabled` and exits 1.
  - `--user show temper-update.timer -p NextElapseUSecRealtime --value`: needs `TZ=UTC`, as the existing show does; prints `$next` while enabled, otherwise nothing.

Unit texts, exactly:

```
[Unit]
Description=temper nightly update

[Timer]
OnCalendar=*-*-* 03:00:00
RandomizedDelaySec=1h
Persistent=true

[Install]
WantedBy=timers.target
```

```
[Unit]
Description=temper update, started by its timer

[Service]
Type=oneshot
ExecStart=<node> <script> scheduled-update      (each quoted with quoteArg, as unitText does)
TimeoutStartSec=infinity
Environment="PATH=<folders>"                     (quoteEnv)
```

- [ ] **Step 1: Write the failing fake-VM tests** in `test/vm-systemd.test.ts`, in a `describe('timer units')`:
  - `writeTimer writes both units from the watcher's unit and enables the timer`: after `writeUnit` and `writeTimer`, the service file's `ExecStart` names the same node and script as `temper-watch.service`, with `scheduled-update`, and the same PATH. The calls include `systemctl --user enable --now temper-update.timer`, and `state.timer === 'enabled'`.
  - `removeTimer disables and deletes both, and does nothing when they are gone`.
  - `timerFacts reads the next run in UTC`: `next === '2026-12-18T03:22:00.000Z'`.
- [ ] **Step 2: Write the failing real-systemd test** in the same file, in a `describe('real systemd')` with a timeout of 5 minutes:
  - `test/systemd/Dockerfile` is `FROM ubuntu:24.04@sha256:<digest of the current ubuntu:24.04>` followed by `RUN apt-get update && apt-get install -y --no-install-recommends systemd && rm -rf /var/lib/apt/lists/*`. It matches the VMs' systemd 255.
  - The test runs `docker build -q -t temper-systemd-check:<sha of the Dockerfile's text> test/systemd`. Docker caches it after the first build.
  - It writes `timerText()` and `updateUnitText({ node: '/usr/bin/true', script: '/usr/bin/true', folders: '/usr/bin:/bin' })` into a temp folder, and mounts it read-only at `/units`.
  - `systemd-analyze verify /units/temper-update.timer /units/temper-update.service` exits 0 and prints no warnings: assert stderr is empty.
  - `systemd-analyze calendar '*-*-* 03:00:00'` exits 0, and its normalized form says `*-*-* 03:00:00`.
  - When `docker` is missing or `docker info` fails, the test fails with `Docker is needed for the systemd check: <first line of the error>`. Never `skip`, never read `CI`.
- [ ] **Step 3: Run them to see them fail:** `node --test test/vm-systemd.test.ts`.
- [ ] **Step 4: Implement** the service.ts exports and the fake systemctl answers. Keep the state file's existing fields in their order, adding `timer` and `next` after them.
- [ ] **Step 5: Run them to see them pass:** `node --test test/vm-systemd.test.ts`, then `node --test test/vm-control.test.ts`, which uses the fake systemctl.
- [ ] **Step 6: Commit:** `git commit -m "add the nightly update timer units, checked by real systemd in docker"`

### Task 3: `temper auto-update [on|off]`

**Files:**
- Create: `lib/vm/auto-update-command.ts`
- Modify: `lib/vm/sandbox-command.ts` (its `writeSetting` moves out, to be shared)
- Create: `lib/vm/settings-file.ts`
- Modify: `lib/vm/main.ts` (the `COMMANDS` list, after `sandbox`)
- Modify: `lib/vm/lock.ts` (add `'auto-update'` to `LockedBy`, and to `VERBS` if `commandVerb` lists the verbs)
- Test: `test/vm-auto-update-command.test.ts`

**Interfaces:**
- Consumes: `writeTimer`, `removeTimer`, `unitPath` (Task 2); `readWatchSettings`, `AutoUpdate`, `isAutoUpdate` (Task 1).
- Produces:
  - `lib/vm/settings-file.ts`: `export function writeWatchSetting(home: string, key: string, value: unknown): void`. This is the body of sandbox-command's `writeSetting`, generalised to any key: it keeps every other key and the file's mode, and makes a missing file 0600 in a 0700 folder. Also `export const SETTINGS_SHOWN = '~/.config/temper/watch.json'` and `export const settingsFile = (home: string) => …`.
  - sandbox-command uses `writeWatchSetting(home, 'sandbox', type)`. Its tests pass unchanged.
  - `export const autoUpdate: Command` with name `auto-update` and summary `Switch the nightly self-update on or off, or say which is set.`

Behaviour:
- No argument prints `Auto-update: on.` or `Auto-update: off.`
- Anything but `on` or `off` raises `UsageError('say which: temper auto-update on or temper auto-update off')`.
- An unreadable watch.json prints its message and `Nothing was changed.`, then exits 1.
- A watch.json that is a link prints `~/.config/temper/watch.json is a link; nothing was changed.` and exits 1.
- Already set, with the timer matching, prints `Auto-update is already on.` (or off) and exits 0. Already `on` with the timer missing writes the timer.
- Otherwise it works under `locked(vm, 'auto-update', …)`:
  1. Writes the setting.
  2. For `on` with a watcher unit there, runs `writeTimer`. For `on` without one, prints `No watcher is installed: temper install sets up the timer.` For `off`, runs `removeTimer`.
  3. Logs `auto-update: on — switched on by temper auto-update on` (or the off line).
  4. Prints `Auto-update switched on: temper updates itself each night after 03:00.` or `Auto-update switched off: run temper update to update.` and exits 0.
- A `CommandRunning` error goes up to main as other commands' do.
- The help text says what on and off do, that other settings are kept, that no restart is needed, and that a new first number waits for `temper update`.

- [ ] **Step 1: Write the failing tests:**
  - `no argument says it is on when watch.json has no autoUpdate`
  - `off writes the setting, keeps the other settings, removes the timer and logs it`
  - `on writes the setting, creates and enables the timer and logs it`
  - `on without a watcher writes the setting and says install sets up the timer`
  - `already on with the timer there changes nothing`
  - `on again with the timer missing puts it back`
  - `a bad argument is wrong usage (exit 2)`
  - `an unreadable watch.json changes nothing`
  - `a linked watch.json changes nothing`
- [ ] **Step 2: Run them to see them fail:** `node --test test/vm-auto-update-command.test.ts`.
- [ ] **Step 3: Implement** settings-file.ts, the sandbox refactor and the command, and register it in main.ts.
- [ ] **Step 4: Run them to see them pass:** `node --test test/vm-auto-update-command.test.ts test/vm-sandbox-command.test.ts test/vm-entry.test.ts`.
- [ ] **Step 5: Commit:** `git commit -m "add temper auto-update to switch the nightly update on or off"`

### Task 4: Record how an update ended, for hand updates too

**Files:**
- Create: `lib/vm/update-outcome.ts`
- Modify: `lib/vm/update.ts` (the `update` command's `run` goes through the recorder; `newest` and `PLAIN` are exported)
- Modify: `lib/paths.ts` (`statePaths().autoUpdate`, and `auto-update` added to `STATE_FILES`)
- Test: `test/vm-update.test.ts`

**Interfaces:**
- Produces:
  - `lib/paths.ts`: `statePaths(home).autoUpdate = <state>/auto-update.json`.
  - `lib/vm/update-outcome.ts`:
    - `export type UpdateOutcome = { at: string; result: 'updated' | 'newest' | 'skipped' | 'failed'; from?: string; to?: string; why?: string }`
    - `export async function recorded(vm: Vm, who: 'update' | 'auto-update', fn: (vm: Vm) => Promise<number>): Promise<{ code: number; outcome: UpdateOutcome }>`
    - `export function logOutcome(vm: Vm, who: 'update' | 'auto-update', o: UpdateOutcome): void`, which appends the exact line from Global Constraints.
    - `export function saveOutcome(home: string, o: UpdateOutcome): void`, written with `writeWhole`, mode 0600.
    - `export function readOutcome(home: string): UpdateOutcome | null`, null when missing or unreadable.
  - `lib/vm/update.ts`: `export { newest, PLAIN }`, unchanged in behaviour.

How `recorded` decides:
- It wraps `vm.err` to keep the first non-empty line, while still printing everything as before.
- It reads `readVersion(vm.pluginDir)` before and after `fn`.
- `fn` throws `Cancelled`: rethrow, log nothing.
- `fn` throws anything else: outcome `failed`, why = the first line of the message, then rethrow. A `CommandRunning` gets the why `another command is at work`.
- The code is non-zero: `failed`, why = the first stderr line kept, or `it ended with <code>`.
- The code is 0 and the version changed: `updated`, from → to.
- The code is 0 and the version is the same: `newest`, to = that version.
- The `why` is passed through `hide(vm.secrets, …)`.
- It calls `logOutcome` for every result except a cancel.

The `update` command becomes `recorded(vm, 'update', (v) => locked(v, 'update', (own) => run(own, now)))` and returns `code`. Errors still reach main as before.

- [ ] **Step 1: Write the failing tests** in `test/vm-update.test.ts`, reusing its npm fakes:
  - `a hand update logs updated with both versions`: the events log ends with `update: updated — 0.17.0 → 0.18.0`.
  - `a hand update with nothing newer logs nothing to do`
  - `a failed npm install logs update: failed with npm's first line`
  - `a cancelled update logs nothing`
  - Existing test outputs and exit codes are unchanged; only their event-log assertions, if any, grow.
- [ ] **Step 2: Run them to see them fail:** `node --test test/vm-update.test.ts`.
- [ ] **Step 3: Implement** `update-outcome.ts`, the paths change and the wrap in `update.run`.
- [ ] **Step 4: Run them to see them pass:** `node --test test/vm-update.test.ts test/paths.test.mjs`.
- [ ] **Step 5: Commit:** `git commit -m "log how each temper update ended, in the events log's shape"`

### Task 5: `temper scheduled-update`, what the timer runs

**Files:**
- Create: `lib/vm/scheduled-update.ts`
- Modify: `lib/vm/main.ts` (findable like `finishUpdate`, left out of `COMMANDS` and so of `--help`)
- Test: `test/vm-scheduled-update.test.ts`

**Interfaces:**
- Consumes: `recorded`, `saveOutcome`, `logOutcome` (Task 4); `update` and `newest` (update.ts); `readWatchSettings` (Task 1); `readStatus` (service.ts).
- Produces: `export const scheduledUpdate: Command` with name `scheduled-update`.

Behaviour, in order:
1. Read the settings.
   - Unreadable: save and log `failed` with the settings message, then exit 1.
   - `off`: print `Auto-update is off: nothing done.`, exit 0, and write nothing.
2. Run `newest(vm)`. If it gives a version whose first number is greater than the installed version's first number, save and log `skipped` (to = that version), print the same, and exit 0. On an Error, or an installed version that can't be read, go on: the update reports the failure itself.
3. Otherwise, `recorded(vmWithWaitLog, 'auto-update', (v) => update.run([], v))`, then `saveOutcome`.
   - `vmWithWaitLog` wraps `vm.out`. The first time a line starts with `Waiting` and `readStatus(vm)?.current?.ticket` is set, it logs `auto-update: waiting — <ticket> is being built`, once per run.
   - An error from `recorded` (it has already logged) is caught here: save the outcome and exit 1. Cancelled is rethrown.
4. Exit with the code.

- [ ] **Step 1: Write the failing tests**, with fake npm offering versions as `test/vm-update.test.ts` does (move its npm helpers into `test/helpers/` if both files need them):
  - `a newer version with the same first number is installed and recorded as updated`: `auto-update.json` has `result: 'updated', from: '0.17.0', to: '0.18.0'`, and the log line matches.
  - `with nothing newer it records newest`
  - `a new first number is skipped and recorded, and npm install never runs`: npm view gives `1.0.0`, and `calls('npm')` has no install.
  - `a failed npm view records failed and changes nothing`
  - `a failed npm install records failed, and the old version runs again`
  - `with the setting off it does nothing and records nothing`
  - `an unreadable watch.json records failed and updates nothing`
  - `another command at work records failed: another command is at work`: hold the lock with `holdLock` from `test/helpers/temper-process.ts`.
  - `it waits for the card, logs the wait once, then updates`: report `{ current: CARD }`, then clear it as the update test does.
  - `it never cuts the card off`: no `--now` path. Assert that the watcher's stop comes after the card ends, as the existing wait test does.
  - `scheduled-update is not listed in temper --help`
- [ ] **Step 2: Run them to see them fail:** `node --test test/vm-scheduled-update.test.ts`.
- [ ] **Step 3: Implement** `scheduled-update.ts` and register it beside `finishUpdate` in main.ts.
- [ ] **Step 4: Run them to see them pass:** `node --test test/vm-scheduled-update.test.ts test/vm-entry.test.ts`.
- [ ] **Step 5: Commit:** `git commit -m "add the hidden scheduled-update that the nightly timer runs"`

### Task 6: Install, update and uninstall look after the timer

**Files:**
- Modify: `lib/vm/install.ts` (`setUpService`)
- Modify: `lib/vm/update.ts` (`lastPart`, after `renewUnit`)
- Modify: `lib/vm/uninstall.ts` (`removeService`)
- Create, in `lib/vm/service.ts` or a small `lib/vm/timer-sync.ts`: `export async function syncTimer(vm: Vm): Promise<Check | null>`
- Test: `test/vm-install.test.ts`, `test/vm-update.test.ts`, `test/vm-uninstall.test.ts`

**Interfaces:**
- Consumes: `writeTimer`, `removeTimer` (Task 2); `readWatchSettings` (Task 1).
- Produces: `syncTimer(vm)`:
  - Setting `on` and the watcher's unit there: `writeTimer`.
  - Setting `off`: `removeTimer`.
  - Unreadable settings: leave the timer as it is.
  - It returns a warning `Check` `{ name: 'auto-update', result: 'warning', found: 'The nightly update timer could not be set up: <why>', fix: 'temper auto-update on' }` on a failure, otherwise null. It never throws, so it never breaks an install or an update.

Placement:
- **Install:** call it after `writeUnit` in `setUpService`, and print its warning with `printChecks` when there is one.
- **finish-update:** call it after `renewUnit`, whether or not that warned, and print any warning the same way.
- **Uninstall:** `removeService` runs `removeTimer(own)` first, whatever the setting is. When a timer was removed it prints `Removed the nightly update timer.`

- [ ] **Step 1: Write the failing tests:**
  - install: `install creates and enables the timer` and `install with autoUpdate off creates no timer`.
  - update: `finish-update puts the timer back when on`, `finish-update removes a timer when off`, and `off stays off through an update`.
  - uninstall: `uninstall removes the timer whatever the setting`.
  - Existing install and update tests that assert the exact list of systemctl calls gain the timer's `enable --now temper-update.timer` (after the watcher's `daemon-reload`). Update those lists rather than loosening them.
- [ ] **Step 2: Run them to see them fail:** `node --test test/vm-install.test.ts test/vm-update.test.ts test/vm-uninstall.test.ts`.
- [ ] **Step 3: Implement** `syncTimer` and the three calls.
- [ ] **Step 4: Run them to see them pass:** the same command.
- [ ] **Step 5: Commit:** `git commit -m "set up the update timer on install and update, remove it on uninstall"`

### Task 7: `temper status` shows it

**Files:**
- Modify: `lib/vm/status.ts`
- Test: `test/vm-status.test.ts`

**Interfaces:**
- Consumes: `readOutcome` (Task 4), `timerFacts` (Task 2), `readWatchSettings` (Task 1), `localTime`.
- Produces: `function autoUpdateLine(vm: Vm, setting: AutoUpdate | null, outcome: UpdateOutcome | null, next: string | null): string`, and a check.

Behaviour:
- The line is printed right after the header line, before `At work:`, in the exact shapes from Global Constraints.
- Unreadable settings print `Auto-update: unknown — ~/.config/temper/watch.json can't be read`. The settings check already says why.
- The check is `warning('auto-update', "Auto-update is on, but its timer isn't set up", 'temper auto-update on')`. It appears when the setting is on, the watcher service is installed (state not `missing`), and the timer is not installed or not enabled.

- [ ] **Step 1: Write the failing tests**, one per shape:
  - `status shows the last update and the next run`: write an `auto-update.json` with result `updated`, 0.19.0 → 0.20.0, at 03:41 local. The output contains `Auto-update: on — last ran 03:41, updated 0.19.0 → 0.20.0; next run 2026-12-18 03:22` (NOON is 2026-12-17 in UTC).
  - `status shows newest`, `status shows skipped`, `status shows failed with why`, `status says it hasn't run yet`, `status says it is off`.
  - `status warns when on and the timer is missing`, and `no warning with no watcher installed`.
- [ ] **Step 2: Run them to see them fail:** `node --test test/vm-status.test.ts`.
- [ ] **Step 3: Implement.** Ask `timerFacts` in the existing `Promise.all`.
- [ ] **Step 4: Run them to see them pass:** `node --test test/vm-status.test.ts`.
- [ ] **Step 5: Commit:** `git commit -m "show the nightly update's last result and next run in temper status"`

### Task 8: README

**Files:**
- Modify: `README.md` (under `#### Update it`, a short `##### Nightly updates` subsection or paragraph after the first paragraph)

- [ ] **Step 1: Write** at most six lines saying:
  - each VM runs `temper update` by itself each night after 03:00, waiting for the card being built;
  - a version with a new first number (1.0.0) waits for `temper update` by hand;
  - `temper status` shows the last run and the next, and `temper logs` the history;
  - `temper auto-update off` and `on` switch it.
  Also add `auto-update` wherever the README lists temper's commands.
- [ ] **Step 2: Check** `grep -n "auto-update" README.md` shows the section, and `node --test test/skills-text.test.mjs` passes if it reads the README.
- [ ] **Step 3: Commit:** `git commit -m "say in the readme that vms update themselves each night"`
