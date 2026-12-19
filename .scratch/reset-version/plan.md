# Reset the version to 0.0.1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Start temper's version numbering afresh at 0.0.1 and remove everything that exists only to migrate from the pre-0.19.0 setup.

**Architecture:** Two manifest edits and a README release-guide edit; then deletions in the `temper` VM command (`lib/vm/`) and its tests, with no new behaviour. Normal upgrades (`temper update`, roll-back) are untouched.

**Tech Stack:** TypeScript on Node 24 (run directly, `node --test`), pnpm.

**Spec:** `.scratch/reset-version/spec.md`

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

- Commits: subject line only, no body, no trailer (not even Co-Authored-By); lowercase, at most 80 characters, saying what changed; one logical change per commit.
- No new tests. Tests that exist only for a pre-0.19.0 watcher or a pre-0.17.0 VM are deleted; every other test passes unchanged except for wording that names an old version or "the old command".
- `temper update` installs only a higher version (`isNewer` in `lib/version.ts`); `lib/vm/update.ts` is not changed. A sample version used as "older than installed" must be older than 0.0.1 (use `0.0.0`).
- After the work, `grep -rnE 'before 0\.1[0-9]|0\.19\.0|0\.17\.0' lib README.md` finds nothing. Test fixtures' sample versions (`0.17.0` in `test/release.test.ts`, `version: '0.19.0'` in fake reports, `0.17.0`/`0.16.9` in `test/vm-update.test.ts`, the plugin cache path in `test/vm-install.test.ts`) stay.
- The systemd service stays named `temper-watch`. Tests where an old plugin-folder script is just one example of "another copy of temper" (`test/vm-control.test.ts`, `test/vm-uninstall.test.ts`) stay.
- Defensive reading of the status file (missing, not JSON, not an object) stays.

## Review Focus

1. A status report with no `version` field (a cut-short file): `temper status` must still print, saying the watcher runs "an older version" as it does now (`lib/vm/checks.ts` keeps its `?? 'an older version'`). Covered by the existing "no report and one cut short" test.
2. `temper prune` with no report at all: it now goes on to check Kaneo instead of refusing. The drain's existing "stopped watcher needs no wait" test covers the idle path.
3. A drain whose watcher never writes `watcherPaused`: it now waits for the round, up to its existing limit, instead of returning at once. Existing drain tests cover the wait.
4. `temper install` on a VM that has `~/.config/temper/kaneo` but no bot file: it still offers that file's URL as the default, but says nothing about removing it.
5. Links into the removed README section: none may be left dangling.

---

### Task 1: Version 0.0.1 and the release guide

**Files:**
- Modify: `package.json` (`"version"`), `.claude-plugin/plugin.json` (`"version"`)
- Modify: `README.md` release guide (around lines 1335-1350)

**Interfaces:** none.

- [ ] **Step 1:** Set `"version": "0.0.1"` in both manifests. Leave `pnpm-lock.yaml` alone unless `pnpm install --frozen-lockfile` says it's out of date (the root project's version isn't in it).
- [ ] **Step 2a:** In the README release guide, add a one-time step: any VM on 0.19.0 runs `npm install -g @gatebolt/temper@0.0.1`, then `temper start`, because `temper update` installs only a higher version.
- [ ] **Step 2:** In the README release guide, the hand-publish example becomes "For 0.0.1:" with `git tag v0.0.1` / `git push origin v0.0.1`, and step 5 becomes "It gets the next number: 0.0.2 after 0.0.1, with patch."
- [ ] **Step 3:** Run `node --test test/package.test.ts test/release.test.ts` and `claude plugin validate .`. Expected: pass.
- [ ] **Step 4:** Commit: `reset the version to 0.0.1`

### Task 2: Drop the pre-0.19.0 watcher from drain, prune, status and checks

**Files:**
- Modify: `lib/vm/drain.ts` (delete `OLD_SCRIPT`, `isOld`, the `isOld(vm) ||` in `busyWith`; drop now-unused imports)
- Modify: `lib/vm/prune.ts` (delete the `isOld` refusal in `offerAll` and its import)
- Modify: `lib/vm/checks.ts` (`const isPassing = passes ?? /next cycle$/.test(found)` becomes `passes === true`; delete the comment above it)
- Modify: comments only in `lib/vm/status.ts:75`, `lib/vm/service.ts:235-236`, `lib/watch.ts:172`: delete the pre-0.19.0 sentence, keep any still-true part without a version
- Test: `test/vm-prune.test.ts`, `test/vm-status.test.ts`, plus any test that imports `isOld` (grep)

**Interfaces:** `isOld` disappears; nothing else imports it once prune doesn't.

- [ ] **Step 1:** Delete the test `a watcher from before 0.19.0 knows no pause, so nothing is done` (vm-prune) and `a report from before 0.19.0 has no version, start time or paused list` (vm-status).
- [ ] **Step 2:** In vm-status, the test `a skipped board's reason...` at ~1045 feeds `skipped` entries with no `passes` and expects "next cycle" reasons to show as passing (`!`). That is the dropped fallback: give those entries `passes: true` so the test keeps its meaning; the test at ~1062 stays as it is.
- [ ] **Step 3:** Make the code changes listed under Files.
- [ ] **Step 4:** Run `node --test test/vm-prune.test.ts test/vm-status.test.ts` plus any test file naming `drain`, `checks`, `service`, `status` or `watch` by file name (grep `test/`). Expected: pass. Run `pnpm typecheck` and `pnpm lint`.
- [ ] **Step 5:** Commit: `drop handling for a watcher from before the npm package`

### Task 3: Drop install's pre-0.17.0 key note and the README upgrade section

**Files:**
- Modify: `lib/vm/install.ts` (`saveLogin`: delete the "no longer uses your own Kaneo key" lines and the comment above, so it only saves; drop unused imports such as `KEY_FILE_REL` / `keyFilePath` if nothing else uses them. The comment above the `mark` call (about line 304, "a watcher from before 0.19.0 can't be kept..."): keep the `mark` call where it is, reword the comment to say only that the mark comes before the wait for the card, or delete it)
- Modify: `test/vm-install.test.ts`
- Modify: `README.md` (delete the "Upgrade a VM from before 0.19.0" section, its 0.17.0 notes, and any link to it; grep the README for `0.17` and `0.19`)

**Interfaces:** `saveLogin(vm, login)` keeps its signature.

- [ ] **Step 1:** In `test/vm-install.test.ts`: in `a VM whose watcher used the user's own Kaneo key` (rename it `a VM with the user's own Kaneo key file`), keep the URL-default and key-file-kept assertions, and replace the "no longer uses your own Kaneo key" assertions with one that the output doesn't match `/your own Kaneo key/`. Reword the `old()` helper's comment and the `a watcher that the old command set up` describe title to say "a watcher whose unit runs another copy of temper": these tests cover install moving the service to this copy, which stays.
- [ ] **Step 2:** Run `node --test test/vm-install.test.ts`. Expected: the renamed key test fails (the note still prints).
- [ ] **Step 3:** Change `lib/vm/install.ts` as listed.
- [ ] **Step 4:** Run `node --test test/vm-install.test.ts`. Expected: pass. Run `pnpm typecheck` and `pnpm lint`.
- [ ] **Step 5:** Edit the README as listed. Then run `grep -rnE 'before 0\.1[0-9]|0\.19\.0|0\.17\.0' lib README.md`. Expected: no output.
- [ ] **Step 5b:** In the README release guide's one-time step for a VM already on 0.19.0, add that the nightly auto-update (`temper scheduled-update`) won't fix it either: on a VM at 0.19.0 it sees 0.0.x as older and does nothing, so `npm install -g @gatebolt/temper@0.0.1`, then `temper start`, is still needed. Don't change the version comparison. Keep the step's mention of 0.19.0: it names a real installed version, so it is the one exception to the grep below (which should then show only that step).
- [ ] **Step 6:** Commit: `drop the pre-0.19.0 upgrade notes and the own-key note`
