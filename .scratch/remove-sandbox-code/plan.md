# Remove the sandbox code Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove every piece of sandbox code and make `~/.config/temper/watch.json` strict, refusing any key temper doesn't know.

**Architecture:** Removal in two tasks, watcher first and VM commands second, each leaving the tree compiling. A third task adds the strict key check to the one reader of watch.json, so every command refuses the same way. A fourth removes the docs and checks that nothing still names a removed piece.

**Tech Stack:** TypeScript on Node (type stripping), `node --test`, ESLint, pnpm.

**Spec:** `.scratch/remove-sandbox-code/spec.md`

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:work`'s `temper:work-feature` skill, at B6, which checks the branch
and opens the pull request. temper's finish takes the place of
`superpowers:finishing-a-development-branch` here.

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

## Code design

No new module is designed here: this slice deletes code. One small file is added because the watch.json check currently lives inside a file being deleted.

```
lib/watch.ts ── readWatchSettings()  (the one reader of watch.json; now strict)
     ▲                ▲
lib/vm/run.ts    lib/vm/settings-check.ts  (new: the `settings` check, moved out of sandbox-setting.ts)
                      ▲
             lib/vm/status.ts, lib/vm/install.ts
```

**Deleted:** `lib/sandbox.ts` (194), `lib/card-container.ts` (123), `lib/vm/sandbox-command.ts` (156), `lib/vm/sandbox-setting.ts` (28), `docs/sandbox.md`, `test/card-container.test.mjs`, `test/helpers/fake-incus.mjs`, `test/vm-sandbox-command.test.ts`, `test/vm-sandbox.test.ts`.

**New:** `lib/vm/settings-check.ts`, ~20 lines. Single job: turn a watch.json that can't be read into the broken `settings` check that `temper status` and `temper install` show. Same name, message and fix lines as today's `sandboxSetting().problem`.

**Edited:**
- `lib/watch.ts`: loses the sandbox settings and limits, container mode, the sandbox refusal and its warnings. Gains `KNOWN_SETTINGS` and the unknown-key check beside `DEFAULT_SETTINGS`. Shrinks by about 150 lines (2,148 → ~2,000).
- `lib/vm/run.ts`: always warns unsandboxed off macOS, with no watch.json read.
- `lib/vm/checks.ts`: `toolChecks` loses its `sandbox` option, so the Docker check always runs. `fineLines` loses the incus lines.
- `lib/vm/status.ts`, `lib/vm/install.ts`: use `settingsCheck`, with no sandbox survey.
- `lib/vm/main.ts`, `lib/vm/pause.ts`, `lib/vm/lock.ts`: lose `sandbox`.
- `lib/vm/service.ts`: loses `serviceGroups`, which only the sandbox used.
- `README.md`: the sandbox entries go, and one line stays.

**Contracts:** the error messages of `readWatchSettings` are the contract every command shows. Unknown keys are checked first; the value messages are unchanged.

**Against §10:** less code, one reader of watch.json, nothing new coupled. What happens to `lib/watch.ts`: it only shrinks. Splitting it is slice 2.

## Global Constraints

- PR goes into `feat/TEMPER-98-team`, never main. No version bump.
- Commits: subject only, `<type>(TEMPER-104): <what>`, lowercase, at most 80 characters. No body and no trailer (no Co-Authored-By).
- The known watch.json keys are exactly `cardCostLimitUsd`, `stallMinutes`, `uploadLimitBytes`, `watch`, `autoUpdate`.
- Leave alone: `lib/guard/docker.ts`, `lib/docker-cleanup.ts`, prune's and uninstall's Docker leftovers, and `UNSANDBOXED_WARNING` and its text. They are about the card's compose stack or are still true.
- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.

## Review Focus

- A watch.json with several unknown keys names all of them in one message, in the order they appear in the file.
- A watch.json with an unknown key and a bad value reports the unknown key (unknown keys are checked first).
- `temper status` with an unknown key shows the broken `settings` check and its fix line, and still shows the rest of its checks.
- A pause file on disk with `by: "sandbox"` is read as the user's pause (`readPause` already does this for any value it doesn't know). Task 2 pins it with a test.
- The watcher with a bad watch.json logs `watch: refused — <message>` and builds nothing (`resolveOptions` already turns a read error into `WatchRefused`). Task 3 pins it for an unknown key.

---

### Task 1: The watcher runs cards only on the VM

**Files:**
- Delete: `lib/card-container.ts`, `test/card-container.test.mjs`, `test/helpers/fake-incus.mjs`
- Modify: `lib/watch.ts`, `lib/vm/run.ts`
- Test: `test/watch.test.mjs`, `test/vm-entry.test.ts`

**Interfaces:**
- Produces: `readWatchSettings({ home })` returns `{ cardCostLimitUsd, stallMinutes, uploadLimitBytes, watch, autoUpdate }`, with no `sandbox` or `sandboxLimits`. `WatchOptions` has no `sandbox`. `SANDBOX_NOT_BUILT` and `SANDBOX_UNFINISHED_WARNING` are no longer exported.
- `lib/sandbox.ts` stays in this task (VM checks still use it), but `lib/watch.ts` no longer imports it.

- [ ] **Step 1: Update the tests first**

In `test/watch.test.mjs`:
- Delete the `fakeIncus` import, `SANDBOX_NOT_BUILT` and `SANDBOX_UNFINISHED_WARNING` from the imports, and every test from `function sandboxedOn` through the container tests' end (about 2686–2940).
- Delete the tests "missing gives limits that changing does not carry…", "merges sandboxLimits…" and "refuses a bad sandboxLimits value…".
- In "missing gives the defaults, bad values a clear error", the expected objects lose `sandbox` and `sandboxLimits`, and the `sandbox` loops (`off`/`incus`, bad values) go.
- Any test passing `"sandbox"` in a watch.json, or `sandbox:` in opts, drops it.

In `test/vm-entry.test.ts`, replace "temper run warns that cards run unsandboxed only while sandboxing is off" with:

```ts
test('temper run warns that cards run unsandboxed, whatever watch.json says', async () => {
  // the existing setup with no watch.json, and again with '{ nope': both stderr match /cards run unsandboxed/
});
```

- [ ] **Step 2: Run them to see the failures**

Run: `node --test test/watch.test.mjs test/vm-entry.test.ts`
Expected: FAIL. The defaults still carry `sandbox`, and run.ts doesn't warn on an unreadable file.

- [ ] **Step 3: Remove container mode from `lib/watch.ts` and the sandbox read from `lib/vm/run.ts`**

What goes from `lib/watch.ts`:
- the imports from `./card-container.ts` and `./sandbox.ts`;
- `sandbox` in `WatchOptions`, and `sandbox` and `sandboxLimits` in `Options`, `DEFAULT_SETTINGS` and `resolveOptions`;
- `LIMIT_CHECKS`, `SIZE` (if nothing else uses it), `sandboxLimitsFrom`, and the `isSandboxType` check in `readWatchSettings`;
- `runIncus`, `CONTAINER_RUN_MS`, `deleteContainers`, `inContainer` and the `contained` branch in `runCard`, which always takes the VM path, plus the `container` variable and its delete in the finally;
- `containersOn`, `incusNotReady`, `sandboxRefusal`, the Incus check in `buildOne`'s `baseFor`, `SANDBOX_NOT_BUILT` and `SANDBOX_UNFINISHED_WARNING`.

What changes:
- `claudeFor` becomes `resolveClaude(given, o.env)` at its two callers.
- `headOf` is always read.
- `runWatcher` always posts `UNSANDBOXED_WARNING`.
- The comment "or null with no session file (the sandbox)" drops "(the sandbox)" if the null case is still reachable, and is otherwise reworded.

In `lib/vm/run.ts`, the try/`readWatchSettings` block goes. It writes the warning whenever `process.platform !== 'darwin'`.

- [ ] **Step 4: Run the tests**

Run: `node --test test/watch.test.mjs test/vm-entry.test.ts`
Expected: PASS. Also `pnpm exec tsc --noEmit -p .` shows no errors in `lib/watch.ts` or `lib/vm/run.ts`. That's a type check of this task's files, not the gate.

- [ ] **Step 5: Commit**

```bash
git add -A lib/watch.ts lib/vm/run.ts lib/card-container.ts test/watch.test.mjs test/vm-entry.test.ts test/card-container.test.mjs test/helpers/fake-incus.mjs
git commit -m "feat(TEMPER-104): the watcher runs cards only on the vm, container mode removed"
```

### Task 2: No sandbox in the VM commands

**Files:**
- Delete: `lib/sandbox.ts`, `lib/vm/sandbox-command.ts`, `lib/vm/sandbox-setting.ts`, `test/vm-sandbox-command.test.ts`, `test/vm-sandbox.test.ts`
- Create: `lib/vm/settings-check.ts`
- Modify: `lib/vm/main.ts`, `lib/vm/status.ts`, `lib/vm/install.ts`, `lib/vm/checks.ts`, `lib/vm/pause.ts`, `lib/vm/lock.ts`, `lib/vm/service.ts`, `test/helpers/fake-vm.ts`
- Test: `test/vm-status.test.ts`, `test/vm-entry.test.ts`, `test/pause.test.ts`, `test/vm-control.test.ts`, `test/vm-install.test.ts`, `test/vm-rotate.test.ts`, `test/vm-boards-command.test.ts`

**Interfaces:**
- Consumes: `readWatchSettings` from Task 1.
- Produces: `settingsCheck(vm: Vm): Check[]` in `lib/vm/settings-check.ts`. It returns `[]` when watch.json reads, else one check: `{ name: 'settings', result: 'broken', found: <the error message>, fix }`. The fix is `'correct the watch list with temper boards'` when the message starts with `~/.config/temper/watch.json: watch`, else `'correct ~/.config/temper/watch.json'`. `toolChecks(vm, { installing? })` has no `sandbox` option.

- [ ] **Step 1: Update the tests first**

- `test/vm-status.test.ts`: the expected outputs lose the line `✓ sandbox — off: cards run on the VM as the watcher's user` (around 111, 247, 708, 751).
- `test/vm-entry.test.ts`: the help listing and the command list lose `sandbox` (around 384, 407). Add an assertion that `temper sandbox` exits like any unknown command, as the file's existing unknown-command test does.
- `test/pause.test.ts`, `test/vm-control.test.ts`, `test/vm-install.test.ts`, `test/vm-rotate.test.ts`: drop `'sandbox'` from their `by` loops.
- `test/pause.test.ts`: add `test('a pause file left by: "sandbox" reads as the user\'s pause', …)`. It writes `{"since":"…","by":"sandbox","pid":1}` and asserts `readPause(home).by === 'user'`.
- `test/vm-boards-command.test.ts:120`: drop `"sandbox": "off"` from the settings and from the expected object.
- `test/helpers/fake-vm.ts`: drop `INCUS` and the `incus` entry.

- [ ] **Step 2: Run them to see the failures**

Run: `node --test test/vm-status.test.ts test/vm-entry.test.ts test/pause.test.ts test/vm-boards-command.test.ts`
Expected: FAIL. The sandbox line still prints, the command is still listed, and `sandbox` is still a pause reason.

- [ ] **Step 3: Remove the sandbox from the VM commands**

- Delete the five files.
- Create `settingsCheck` as in Interfaces.
- `status.ts` and `install.ts` call `settingsCheck(vm)` where they used `sandboxSetting(vm).problem`. They drop `sandboxSurvey`, `SANDBOX_OFF` and the `sandbox` passed to `toolChecks`.
- `checks.ts`: `toolChecks` drops the option and always includes `dockerCheck(docker)`. `fineLines` drops `INCUS_NAMES` and the `found('sandbox')` line, and the `SandboxType` import goes.
- `main.ts` drops the command, `pause.ts` drops `'sandbox'` from `BY`, and `lock.ts` drops it from the union and the list.
- `service.ts` drops `serviceGroups` if nothing else imports it.

- [ ] **Step 4: Run the tests**

Run: `node --test test/vm-status.test.ts test/vm-entry.test.ts test/pause.test.ts test/vm-control.test.ts test/vm-install.test.ts test/vm-rotate.test.ts test/vm-boards-command.test.ts test/vm-lock.test.ts`
Expected: PASS. Also `pnpm exec tsc --noEmit -p .` is clean.

- [ ] **Step 5: Commit**

```bash
git add -A lib test
git commit -m "feat(TEMPER-104): remove the sandbox command, checks, pause and lock reasons"
```

### Task 3: watch.json refuses keys temper doesn't know

**Files:**
- Modify: `lib/watch.ts` (beside `DEFAULT_SETTINGS` and in `readWatchSettings`)
- Test: `test/watch.test.mjs`, `test/vm-status.test.ts`, `test/vm-limits-command.test.ts`, `test/vm-auto-update-command.test.ts`, `test/vm-boards-command.test.ts`

**Interfaces:**
- Produces: `export const KNOWN_SETTINGS: readonly string[]` from `lib/watch.ts`. `readWatchSettings` throws `Error` with exactly this text, for keys not in `KNOWN_SETTINGS`, in file order, before any value check:
  - one key: `~/.config/temper/watch.json: sandbox isn't a setting temper knows; remove it (the settings are cardCostLimitUsd, stallMinutes, uploadLimitBytes, watch, autoUpdate)`
  - several: `~/.config/temper/watch.json: sandbox, sandboxLimits aren't settings temper knows; remove them (the settings are cardCostLimitUsd, stallMinutes, uploadLimitBytes, watch, autoUpdate)`
- `KNOWN_SETTINGS` is derived from `DEFAULT_SETTINGS`'s keys, so the list lives in one place.

- [ ] **Step 1: Write the failing tests**

In `test/watch.test.mjs`:

```js
test('watch.json: a key temper does not know is refused, naming it and the file', () => {
  // '{ "sandbox": "off" }' → throws { message: '~/.config/temper/watch.json: sandbox isn\'t a setting temper knows; remove it (the settings are cardCostLimitUsd, stallMinutes, uploadLimitBytes, watch, autoUpdate)' }
  // '{ "stallMinute": 5 }' → the same shape, naming stallMinute
});
test('watch.json: several unknown keys are named together, in file order', () => {
  // '{ "sandbox": "incus", "stallMinutes": 5, "sandboxLimits": {} }' → '…: sandbox, sandboxLimits aren\'t settings temper knows; remove them (…)'
});
test('watch.json: an unknown key is reported before a bad value', () => {
  // '{ "stallMinutes": "abc", "sandbox": "off" }' → message names sandbox
});
test('watch.json: every known key together loads', () => {
  // all five keys with valid values → deepEqual to those values
});
test('runWatcher refuses a watch.json with an unknown key and builds nothing', async () => {
  // the existing runWatcher harness with watch '{ "sandbox": "off" }': events include `watch: refused — ~/.config/temper/watch.json: sandbox isn't a setting temper knows; remove it (…)`, and no card is claimed
});
```

A join test for every command that writes watch.json (the user's addition at the start line). In each of `test/vm-limits-command.test.ts`, `test/vm-auto-update-command.test.ts` and `test/vm-boards-command.test.ts`, using that file's own harness:

```ts
test('every key <command> writes to watch.json is one temper knows', async () => {
  // run the command so it writes (limits: `stall 30` then `cost 5`, and `stall off`; auto-update: `off`; boards: set a watch list),
  // then: Object.keys(JSON.parse(watch.json)).every((k) => KNOWN_SETTINGS.includes(k)), and readWatchSettings({ home }) doesn't throw
});
```

`KNOWN_SETTINGS` is exported from `lib/watch.ts` for these tests.

In `test/vm-status.test.ts`:

```ts
test('status shows an unknown watch.json key as the broken settings check', async () => {
  // a healthy VM with watch.json '{ "sandbox": "off" }': text matches /✗ ~\/\.config\/temper\/watch\.json: sandbox isn't a setting temper knows/ and the line `Fix: correct ~/.config/temper/watch.json`; exit code 1
});
```

- [ ] **Step 2: Run them to see the failures**

Run: `node --test test/watch.test.mjs test/vm-status.test.ts`
Expected: FAIL. Unknown keys are kept, so nothing throws.

- [ ] **Step 3: Implement the unknown-key check in `readWatchSettings`**

`KNOWN_SETTINGS = Object.keys(DEFAULT_SETTINGS)`. After the object check, collect `Object.keys(given).filter((k) => !KNOWN_SETTINGS.includes(k))`, and throw the message above when it isn't empty. Then the existing value checks run, unchanged.

- [ ] **Step 4: Run the tests**

Run: `node --test test/watch.test.mjs test/vm-status.test.ts test/vm-limits-command.test.ts test/vm-boards-command.test.ts test/vm-auto-update-command.test.ts test/vm-scheduled-update.test.ts test/vm-tree-command.test.ts`
Expected: PASS. Any fixture that wrote an unknown key fails here: fix the fixture, not the rule.

- [ ] **Step 5: Commit**

```bash
git add lib/watch.ts test
git commit -m "feat(TEMPER-104): watch.json refuses keys temper doesn't know"
```

### Task 4: Docs, and nothing names a removed piece

**Files:**
- Delete: `docs/sandbox.md`
- Modify: `README.md`
- Test: `test/skills-text.test.mjs` (or the repo's existing docs test, if one checks the README)

**Interfaces:**
- Consumes: Tasks 1–3 done.

- [ ] **Step 1: Write the failing test**

Add to `test/skills-text.test.mjs`:

```js
test('nothing names a removed sandbox piece', () => {
  // over every tracked file in lib/, skills/, commands/, docs/, scripts/, README.md, package.json:
  // no match for /sandbox\.ts|card-container|sandbox-command|sandbox-setting|docs\/sandbox\.md|temper sandbox|sandboxLimits|TEMPER_SANDBOX_UNFINISHED/
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test test/skills-text.test.mjs`
Expected: FAIL. The README and `docs/sandbox.md` still name them.

- [ ] **Step 3: Remove the docs**

Delete `docs/sandbox.md`. In `README.md`:
- drop the `temper sandbox` entry, the `docs/sandbox.md` links and its line in the file tree, the "Sandboxing has a setting and a setup…" sentence, and the sandbox step in the list near line 1294;
- the security section's "Sandboxing (TEMPER-1) is being built…" text becomes: `Card sessions run unsandboxed. Sandboxing is TEMPER-1; its earlier code is kept on the archive/sandbox-container branch.`;
- the watcher settings row lists only the five known keys and says any other key is refused.

- [ ] **Step 4: Run it**

Run: `node --test test/skills-text.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add -A docs README.md test/skills-text.test.mjs
git commit -m "docs(TEMPER-104): remove the sandbox docs; the readme points at temper-1"
```
