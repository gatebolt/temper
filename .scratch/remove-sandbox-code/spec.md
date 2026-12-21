# TEMPER-104: remove the sandbox code

Slice 1 of the TEMPER-98 re-implementation. PR into `feat/TEMPER-98-team`, never main.

## Problem Statement

temper carries a half-built sandbox: a `temper sandbox` command, an Incus container mode behind an operator switch, sandbox checks in `temper status` and `temper install`, a sandbox reason for pauses and locks, and a setup guide whose steps were never run end to end. None of it runs cards today (the watcher refuses `incus`), yet it threads through the watcher's settings, its start-up and its session start, and it makes `lib/watch.ts` harder to split in slice 2. The TEMPER-98 re-implementation starts from a watcher without it.

watch.json is also loose: a key the watcher doesn't know is kept and ignored, so a removed setting (or a typo such as `stallMinute`) silently does nothing.

## Solution

All sandbox code goes. It is kept on `archive/sandbox-container` (pushed from origin/main, 816d2f7) beside `archive/sandbox-srt`, for TEMPER-1. Cards run on the VM as the watcher's user, as they do today, and the watcher still warns at every start that cards run unsandboxed.

watch.json becomes strict. Every key must be one temper knows, with a valid value. Anything else is refused, wherever the file is read, with a message naming the file and the bad key. The user edits the file by hand. There are no users besides the author, so old files get no special handling: a leftover `sandbox` or `sandboxLimits` key is an unknown key like any other.

## User Stories

1. As the operator, I want the sandbox code gone, so that the watcher has one way to run a card and slice 2 splits a smaller `watch.ts`.
2. As the operator, I want the old sandbox code kept on `archive/sandbox-container`, so that TEMPER-1 can start from it.
3. As the operator, I want `temper sandbox` to be an unknown command, so that nothing suggests a sandbox exists.
4. As the operator, I want `temper status` to stop showing a "sandbox — off" line, so that the checks list only what matters.
5. As the operator, I want the Docker check to run every time in `temper status` and `temper install`, so that a card's compose stack is always checked.
6. As the operator, I want the watcher to keep warning at start that cards run unsandboxed, so that I remember to run it only on a dedicated VM.
7. As the operator, I want macOS still refused, so that the watcher never runs cards on a laptop.
8. As the operator, I want a watch.json with an unknown key refused, naming the key and the file, so that a typo or a removed setting can't silently do nothing.
9. As the operator, I want a leftover `sandbox` or `sandboxLimits` key refused like any other unknown key, so that the file always says only what temper does.
10. As the operator, I want several unknown keys named together in one message, so that I fix the file in one edit.
11. As the operator, I want a known key with a bad value refused, naming the key, the file and what it must be (as today), so that the message tells me how to fix it.
12. As the operator, I want a watch.json that isn't JSON, or isn't an object, refused as today, naming the file, so that I know which file to fix.
13. As the operator, I want the watcher to refuse to start on an invalid watch.json, with the message in its log, so that it never builds on settings it misread.
14. As the operator, I want `temper status` to show the invalid watch.json's message, so that I see why without reading the watcher's log.
15. As the operator, I want every other command that reads watch.json (`limits`, `boards`, `auto-update`, `tree`, `session`, the scheduled update) to give the same message, so that the file's problem is named the same way everywhere.
16. As the operator, I want a valid watch.json with only known keys to work exactly as before, so that nothing else changes.
17. As the operator, I want a pause file left with `by: "sandbox"` read as a user pause, so that a stale pause never lets cards build unexpectedly (the existing rule for a pause it can't read).
18. As the operator, I want `docs/sandbox.md` deleted and the README to keep one line about sandboxing (cards run unsandboxed; sandboxing is TEMPER-1; the earlier code is on `archive/sandbox-container`), so that the docs match the code.
19. As the operator, I want no file, skill, doc or the build's file list to mention a removed piece, so that nothing points at code that's gone.
20. As the operator, I want the watcher to build a small card end to end into a PR on the live-test VM with this build, so that I know removing the sandbox broke nothing.
21. As the next slice's builder, I want slice 2's card to say what changed in `watch.ts` and how the VM was left, so that slice 2 starts from facts.

## Implementation Decisions

- **Removed modules:** the sandbox type and its Incus checks, the card container runner, the `temper sandbox` command and the sandbox setting reader. Their tests go with them.
- **Watcher:** the `sandbox` and `sandboxLimits` settings, their defaults and checks, the `--sandbox` option, the container session start, the operator switch `TEMPER_SANDBOX_UNFINISHED`, the "not built" refusal, the "unfinished" warning and the container clean-up at start all go. The claude used is always the VM's own. The unsandboxed warning stays.
- **VM commands:** `sandbox` leaves the command table, the pause reasons and the lock reasons. `temper status` and `temper install` lose the sandbox survey and setting problem. The tool checks lose their sandbox option, so the Docker check always runs. `run` no longer reads the sandbox setting to decide the unsandboxed warning: it always warns (macOS is refused first, as now).
- **Strict watch.json:** the known keys are listed in one place, next to their defaults: `cardCostLimitUsd`, `stallMinutes`, `uploadLimitBytes`, `watch`, `autoUpdate`. Reading the file checks every key: unknown keys are named together in one error, and known keys keep their current value checks and messages. Every message starts with `~/.config/temper/watch.json:` and names the key. The reader still throws, so every command that reads the file refuses the same way it does today for a bad value.
- **No fix command:** neither `temper install` nor any other command edits watch.json to fix it. The user edits it by hand.
- **Unrelated and kept:** the Docker guard, the Docker clean-up of a card's compose stack, and prune's and uninstall's Docker leftovers. They are about the card's own compose project, not the sandbox.
- **Size:** removal only, plus a few lines for the strict key check. Well under the ~400-line slice limit.

## Testing Decisions

- A good test checks behaviour a user sees: the message for a given watch.json, the checks `temper status` shows, the commands that exist. Never internal structure.
- **Seam 1, the main one: reading watch.json.** A file in a temp home goes in, and settings or a refusal come out. Cases: only known keys loads; one unknown key; several unknown keys in one message; `sandbox` and `sandboxLimits` refused as unknown; a known key with a bad value (unchanged messages); not JSON; not an object; no file (defaults).
- **Seam 2, the readers, through their existing tests:** the watcher refuses to start on an invalid watch.json and logs the message; `temper status` shows it. Prior art: `test/vm-status.test.ts`, `test/vm-entry.test.ts`, the watcher's settings tests.
- **Removed:** `test/vm-sandbox-command.test.ts`, `test/vm-sandbox.test.ts`, and the sandbox parts of the other VM tests (status, install, pause, entry, uninstall and the fake VM helper).
- **Join check:** after the removal, nothing in `lib`, `skills`, `commands`, `docs`, the README or the build's file list names a removed module, the `sandbox` command, or the removed settings. The gates (type check, lint, build) catch dangling imports.
- **No AI check:** no prompt or skill text changes.
- **Live test (before the PR):** this branch's build is installed on snrdev-temper-01 (`npm pack`, `npm install -g`, the watcher restarted), with the nightly auto-update off. A tiny card on the temper-rig-ts board ("add `greet(name)` with a test") is moved to Ready, and passes when the watcher builds it into a PR. The result and cost go on TEMPER-104. The VM is left on this build with auto-update off, for slice 2.

## Out of Scope

- Any sandboxing (TEMPER-1).
- Splitting `lib/watch.ts` (slice 2).
- A command that fixes watch.json (considered as `temper install` offering to remove bad keys and as `temper doctor`; dropped).
- Changes to the card's own Docker and compose handling.
- A version bump (the release button does it).

## Further Notes

- Archive branch: `archive/sandbox-container` at 816d2f7. Base branch: `feat/TEMPER-98-team` at 816d2f7.
- At the end, slice 2's card gets: what changed in `watch.ts` (settings shape, functions removed, new line count) and how the VM was left.
- The grill's decisions are on TEMPER-104's comments (2026-12-21).
