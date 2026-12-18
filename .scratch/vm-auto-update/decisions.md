# vm-auto-update — grill decisions (TEMPER-69)

1. Default: on, for new installs and for existing VMs. A missing `autoUpdate` key counts as on. An existing VM gets the timer from the finish step of the update (run by hand) that brings this version.
2. Schedule: daily at 03:00 VM local time, random delay up to 1 h (RandomizedDelaySec=1h), Persistent=true so a VM that was off runs it at its next start. A failure is not retried before the next night.
3. Versions: takes every new version whose first number is the same; one whose first number changed (1.0.0, 2.0.0…) is skipped and shown in status, for the user to install with temper update.
4. Command: `temper auto-update [on|off]`; no argument says which is set. Writes `"autoUpdate": "on" | "off"` in watch.json (strict check like sandbox), keeps other keys, installs or removes the timer. No watcher restart, no question, no --now.
5. Reporting: temper status and temper logs (events log) only. A central report is TEMPER-70 (Grilling).
6. Logging and status, in the events log's `<who>: <what> — <detail>` shape:
   - `auto-update: updated — 0.19.0 → 0.20.0`
   - `auto-update: nothing to do — 0.20.0 is the newest`
   - `auto-update: skipped — 1.0.0 is out; run temper update to install it`
   - `auto-update: failed — <first line of why>`
   - `auto-update: waiting — LINK-20 is being built`
   - `auto-update: on|off — switched on|off by temper auto-update on|off`
   - `temper update` by hand logs its result the same way: `update: updated — X → Y` / `update: failed — …` (and the existing "installing" line).
   - Status line under the header: `Auto-update: on — last ran 03:41, updated 0.19.0 → 0.20.0; next run tomorrow 03:22` (or "0.20.0 is the newest", "skipped 1.0.0: run temper update", "failed: <why>"; off: `Auto-update: off — temper auto-update on switches it on`). On but timer missing/disabled: a warning check with fix `temper auto-update on`.
7. Timer lifecycle: temper install creates it, temper update checks it at the end of every update (finish-update), both unless the setting is off; temper auto-update on/off creates/deletes it; temper uninstall always deletes it. Off stays off until temper auto-update on.
8. Long cards: the automatic update waits as long as the current card takes (no cap), holding the queue and the lock, as temper update by hand does.
9. Tests: through temper commands on the fake VM (fake npm, fake systemctl); plus real systemd (systemd-analyze verify/calendar) on the unit files inside a pinned Docker container, folded into pnpm test, same on Mac and CI, no skip, no env switch.

Decided during the build:

10. The failure `why` is the reason line: the first line under the last stderr line that ends in `:`, or, without one, the last stderr line. It is not literally the first stderr line, because temper's own first line is a header (`npm couldn't install temper X:`) that hides npm's reason.
11. A hand `temper update` logs every outcome the nightly run does, not only updated and failed: `update: nothing to do — …`, `update: failed — another command is at work`. The log reads the same for both.
