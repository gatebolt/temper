# Start each card in its own Incus container — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** With `"sandbox": "incus"` and the hidden switch `TEMPER_SANDBOX_UNFINISHED=1`, run each card's Claude session in a fresh, limited Incus container that is always deleted afterwards; without the switch, keep refusing with step-3 wording.

**Architecture:** A new module `lib/card-container.ts` owns every `incus` call for one card (launch, push repo and plugin, the exec command, delete, leftovers), taking a `Run` function so it is unit-testable. `lib/watch.ts` reads `sandboxLimits`, decides refuse-or-run, cleans leftovers at start-up, and in `runCard` swaps the VM-side session for `incus exec …` through the existing `startSession`. `temper sandbox incus` gains a `[y/N]` confirmation.

**Tech Stack:** TypeScript run by Node directly (type stripping), `node:test`, fake binaries on PATH.

**Spec:** `.scratch/sandbox-card-container/spec.md`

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

- Commits: subject line only, no body, no trailer (not even Co-Authored-By); lowercase, at most 80 characters, saying what changed; one logical change per commit, each passing its gates.
- Talk to Incus only through the `incus` command, with argument arrays, never through a shell.
- No secret ever enters a container: no GitHub token, no Kaneo key, no real Claude login, in any `incus` argument or pushed file.
- temper never installs anything for the sandbox and never uses sudo.
- `"sandbox": "off"` behaves exactly as today and makes no `incus` call.
- The switch is `TEMPER_SANDBOX_UNFINISHED` in the watcher's own environment (`o.env`), and only the exact value `1` counts. Never read from watch.json.
- Switch warning text, verbatim: `watch: warning — TEMPER_SANDBOX_UNFINISHED is set: cards run in containers with no network wall and no login proxy; for the step-2 live check only`
- Limits defaults: memory `8GiB`, cpus `4`, disk `40GiB`, processes `2000`.
- Container: image `temper-card`, pool `temper-cards`, `security.nesting=true`, tag key `user.temper.card`, name `temper-<ticket>-<first 8 of run id>` lowercased, repo at `/home/ubuntu/<clone folder name>`, plugin at `/opt/temper`, user and group `1000`.
- Placeholder login: `CLAUDE_CODE_OAUTH_TOKEN=temper-placeholder-login`.
- Comments in code follow the repo's style: one short line saying why, only where the why isn't obvious.

## Review Focus

1. A launch or push that fails part-way must still delete the container (it may exist): the `finally` path, not only the happy path — tested in Task 4.
2. A watcher stop (abort) mid-session must delete the container before `runCard` returns — tested in Task 4.
3. Leftover clean-up must never touch an untagged container such as `temper-card-build` — tested in Tasks 2 and 3.
4. A secret the watcher holds (GitHub token, Kaneo keys) must not appear in any `incus` argument, including the exec env and the remote URL (a URL with `user:token@` must be stripped) — tested in Tasks 2 and 4.
5. `TEMPER_SANDBOX_UNFINISHED` set to anything but `1` (`true`, `yes`, empty) must still refuse — tested in Task 3.

---

### Task 1: `sandboxLimits` in watch.json

**Files:**
- Modify: `lib/watch.ts` (`DEFAULT_SETTINGS`, `readWatchSettings`)
- Create: `lib/card-container.ts` (only the `SandboxLimits` type and `DEFAULT_SANDBOX_LIMITS` for now)
- Test: `test/watch.test.mjs` (next to the existing `readWatchSettings` tests, ~line 750)

**Interfaces:**
- Produces: `export type SandboxLimits = { memory: string; cpus: number; disk: string; processes: number }` and `export const DEFAULT_SANDBOX_LIMITS: SandboxLimits` in `lib/card-container.ts`; `readWatchSettings()` returns `{ cardCostLimitUsd, uploadLimitBytes, sandbox, sandboxLimits: SandboxLimits }`.

- [ ] **Step 1: Write the failing tests**

Update the two existing `deepEqual` defaults assertions to include `sandboxLimits: { memory: '8GiB', cpus: 4, disk: '40GiB', processes: 2000 }`. Add:

```js
test('readWatchSettings merges sandboxLimits over the defaults, key by key', () => {
  // watch.json: { "sandboxLimits": { "memory": "4GiB", "processes": 500 } }
  assert.deepEqual(readWatchSettings({ home: base }).sandboxLimits, { memory: '4GiB', cpus: 4, disk: '40GiB', processes: 500 });
});

test('readWatchSettings refuses a bad sandboxLimits value, naming its key', () => {
  for (const [given, key] of [
    ['{"sandboxLimits": {"memory": "lots"}}', 'memory'], ['{"sandboxLimits": {"disk": 40}}', 'disk'],
    ['{"sandboxLimits": {"cpus": 0}}', 'cpus'], ['{"sandboxLimits": {"cpus": 1.5}}', 'cpus'],
    ['{"sandboxLimits": {"processes": "2000"}}', 'processes'], ['{"sandboxLimits": []}', null],
  ]) {
    // key null → message '~/.config/temper/watch.json: sandboxLimits must be an object'
    // otherwise  → message starts with `~/.config/temper/watch.json: sandboxLimits.${key} must be`
  }
});
```

A size string is `^\d+(\.\d+)?(B|kB|MB|GB|TB|KiB|MiB|GiB|TiB)$`; cpus and processes are positive integers. Unknown keys inside `sandboxLimits` are refused (`sandboxLimits.<key> isn't a limit`).

- [ ] **Step 2: Run to see it fail** — `node --test test/watch.test.mjs --test-name-pattern readWatchSettings` → FAIL.
- [ ] **Step 3: Implement** the type and defaults in `lib/card-container.ts`, and the merge and validation in `readWatchSettings`, following its existing throw style.
- [ ] **Step 4: Run to see it pass** — same command → PASS.
- [ ] **Step 5: Commit** — `git commit -m "read sandbox limits for card containers from watch.json"`

---

### Task 2: the card container module

**Files:**
- Modify: `lib/sandbox.ts` (`runProgram(env, timeoutMs = RUN_MS)`)
- Modify: `lib/card-container.ts`
- Create: `test/card-container.test.mjs`

**Interfaces:**
- Consumes: `Run` from `lib/sandbox.ts`; `SANDBOX_POOL`, `SANDBOX_IMAGE`; `runGit` from `lib/safe-git.ts`.
- Produces (all in `lib/card-container.ts`):
  - `CARD_TAG = 'user.temper.card'`, `PLUGIN_IN = '/opt/temper'`, `CLAUDE_PLACEHOLDER = 'temper-placeholder-login'`, `CONTAINER_RUN_MS = 300_000`
  - `containerName(ticket: string, runId: string): string`
  - `repoIn(clone: string): string` → `/home/ubuntu/${path.basename(clone)}`
  - `launch(run: Run, o: { name: string; ticket: string; limits: SandboxLimits }): Promise<void>`
  - `pushRepo(run: Run, o: { name: string; clone: string; base: string; branch?: string; tmpDir: string }): Promise<string>` (returns the repo path inside)
  - `pushPlugin(run: Run, o: { name: string; pluginDir: string }): Promise<void>`
  - `sessionCommand(o: { name: string; cwd: string; ticket: string; sessionId: string; claudeArgs: string[] }): { command: 'incus'; args: string[] }`
  - `remove(run: Run, name: string): Promise<void>`
  - `removeLeftovers(run: Run): Promise<{ deleted: string[]; failed: { name: string; why: string }[] }>`
  - Every function that runs `incus` throws `new Error(<what> failed: <first stderr line or exit status>)` on a non-zero status.

- [ ] **Step 1: Write the failing tests** in `test/card-container.test.mjs`, with a fake `run` that records `[cmd, args]` and answers from a map:

  - `containerName('TEMPER-12', 'abcdef0123456789')` → `'temper-temper-12-abcdef01'`.
  - `launch` runs exactly `['incus', ['launch', 'temper-card', name, '-s', 'temper-cards', '-c', 'security.nesting=true', '-c', 'limits.memory=8GiB', '-c', 'limits.cpu=4', '-c', 'limits.processes=2000', '-d', 'root,size=40GiB', '-c', 'user.temper.card=TEMPER-12']]`; on status 1 with stderr `Error: boom` it rejects with `launch failed: Error: boom`.
  - `pushRepo` against a real temp git repo (via `makeRepo` from `test/helpers/git-fixture.mjs`, origin `https://u:tok-SECRET@github.com/o/app.git`) with `base: 'main'`, `branch: 'feat/temper-12-x'` existing: creates a bundle in `tmpDir` holding those two refs, then the incus calls in order — `file push <bundle> <name>/tmp/repo.bundle`; as root `chown 1000:1000 /tmp/repo.bundle`; as `--user 1000 --group 1000 --cwd /home/ubuntu --env HOME=/home/ubuntu`: `git init -q -b main /home/ubuntu/app`, `git -C /home/ubuntu/app remote add origin https://github.com/o/app.git`, `git -C /home/ubuntu/app fetch -q /tmp/repo.bundle +refs/heads/*:refs/remotes/origin/*`, `git -C /home/ubuntu/app checkout -q main`; then as root `rm -f /tmp/repo.bundle`. Returns `/home/ubuntu/app`. No argument of any call contains `tok-SECRET`. The local bundle file is gone afterwards. Without `branch`, the bundle holds only `main`.
  - `pushPlugin` runs `file push -r <pluginDir> <name>/opt/`, then as root `mv /opt/<basename> /opt/temper` (skipped when the basename is already `temper`), `chown -R 0:0 /opt/temper`, `chmod -R go-w /opt/temper`.
  - `sessionCommand` returns `{ command: 'incus', args: ['exec', name, '--user', '1000', '--group', '1000', '--cwd', cwd, '--env', 'HOME=/home/ubuntu', '--env', 'PATH=/home/ubuntu/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', '--env', 'TEMPER_CARD=TEMPER-12', '--env', 'TEMPER_SESSION_ID=<id>', '--env', 'CLAUDE_CODE_OAUTH_TOKEN=temper-placeholder-login', '--', 'claude', ...claudeArgs] }`.
  - `remove` runs `delete --force <name>`.
  - `removeLeftovers` runs `list --format json`, answered with `[{name:'temper-a-1', config:{'user.temper.card':'A-1'}}, {name:'temper-card-build', config:{}}, {name:'temper-b-2', config:{'user.temper.card':'B-2'}}]`, where deleting `temper-b-2` fails: deletes only the two tagged ones, returns `{ deleted: ['temper-a-1'], failed: [{ name: 'temper-b-2', why: 'delete failed: …' }] }`, and never names `temper-card-build`. A failed `list` rejects.

- [ ] **Step 2: Run to see them fail** — `node --test test/card-container.test.mjs` → FAIL (exports missing).
- [ ] **Step 3: Implement** the module. The bundle is made with `runGit(['-C', clone, 'bundle', 'create', file, 'refs/heads/<base>', ...(branch ? ['refs/heads/<branch>'] : [])])` and deleted in a `finally`. The remote URL is the clone's `origin` with any `user:pass@` removed (`new URL`, clear `username` and `password`; a non-URL remote is passed through unchanged). Add the optional `timeoutMs` parameter to `runProgram`; existing callers keep 10 s.
- [ ] **Step 4: Run to see them pass** — same command, plus `node --test test/vm-sandbox.test.ts` for `runProgram` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "add the card container module for launching and filling incus containers"`

---

### Task 3: the watcher's start-up in container mode

**Files:**
- Modify: `lib/watch.ts` (`SANDBOX_NOT_BUILT`, `sandboxRefusal`, `runWatcher`, new export `SANDBOX_UNFINISHED_WARNING`)
- Create: `test/helpers/fake-incus.mjs`
- Test: `test/watch.test.mjs` (the `runWatcher` sandbox tests, ~line 2237)

**Interfaces:**
- Consumes: `removeLeftovers`, `CONTAINER_RUN_MS` from Task 2.
- Produces: `export const SANDBOX_UNFINISHED_WARNING` (the Global Constraints text); `SANDBOX_NOT_BUILT` reworded; an internal `containersOn(o: Options): boolean` (sandbox `incus` and the switch exactly `'1'`) used by Task 4; `fakeIncus(dir, { claude, queries = INCUS, fail = {} })` in `test/helpers/fake-incus.mjs`.

`fakeIncus` writes an executable Node script named `incus` that appends each call's argv as one JSON line to `<dir>/incus.calls`, and:
- `query <path>` answers from `queries` (the same map `INCUS` uses: shell bodies), defaulting to exit 1;
- `list --format json` prints the content of `<dir>/incus.list.json`, or `[]`;
- `exec <name> … -- claude <args>` runs the given fake `claude` with those args, in `<dir>/containers/<name>` (created), with its own environment plus each `--env K=V`, but `HOME` mapped to `<dir>/containers/<name>/home`, piping stdout and stderr through and exiting with its code;
- any other call exits 0;
- `fail` maps a verb (`launch`, `file`, `exec`, `delete`, `list`) to a stderr line: that verb prints it and exits 1. Read from `<dir>/incus.fail.json`, so a test can change it between calls.

- [ ] **Step 1: Write the failing tests**

```js
test('SANDBOX_NOT_BUILT names step 3', () => assert.equal(SANDBOX_NOT_BUILT,
  "the sandbox is set to incus, but the network wall and login proxy (TEMPER-1 step 3) aren't built yet: run temper sandbox off to run cards on the VM"));
```
  - Rework `'runWatcher with the sandbox set to incus and Incus ready still refuses: not built yet'` to use the new wording, and add: with `TEMPER_SANDBOX_UNFINISHED` set to each of `'true'`, `'yes'`, `''`, `' 1'` it still refuses the same way.
  - `'runWatcher with incus and the switch deletes tagged leftovers, warns, and never warns unsandboxed'`: Incus ready, `incus.list.json` holds one tagged and one untagged container, `env.TEMPER_SANDBOX_UNFINISHED = '1'`, no claude on the VM's PATH, no cards; abort after the first sleep. Expect: events include `SANDBOX_UNFINISHED_WARNING` once at start-up, `watch: deleted 1 card container that a killed watcher left`, no `UNSANDBOXED_WARNING`; calls include `delete --force <tagged>` and never the untagged name; no `ClaudeMissing`.
  - A failed delete posts `watch: note — could not delete the card container <name>: delete failed: …` and the watcher still starts.

- [ ] **Step 2: Run to see them fail** — `node --test test/watch.test.mjs --test-name-pattern "runWatcher|SANDBOX"` → FAIL.
- [ ] **Step 3: Implement.** In `sandboxRefusal`'s `incus` branch, when the checks pass return `null` if `containersOn(o)`, else `SANDBOX_NOT_BUILT`. In `runWatcher`: resolve `claude` only when not in container mode; in container mode post `SANDBOX_UNFINISHED_WARNING` and run `removeLeftovers(runProgram(o.env, CONTAINER_RUN_MS))` in place of `UNSANDBOXED_WARNING` (`reapLeftovers` and `deleteLeftovers` still run). Plural: `containers` for more than one.
- [ ] **Step 4: Run to see them pass** — same command → PASS.
- [ ] **Step 5: Commit** — `git commit -m "let the watcher start in container mode behind a test-only switch"`

---

### Task 4: run the card's session in its container

**Files:**
- Modify: `lib/watch.ts` (`runCard`, `startCard`, `supervise`, `postSessionComment`'s caller)
- Test: `test/watch.test.mjs` (new block after the Task 3 tests)

**Interfaces:**
- Consumes: Task 2's module; Task 3's `containersOn`, `SANDBOX_UNFINISHED_WARNING`, `fakeIncus`; `checksFor`, `runProgram` from `lib/sandbox.ts`; `o.settings.sandboxLimits` (add `sandboxLimits` to `Options`, filled in `resolveOptions` from `readWatchSettings`).
- Produces: nothing new for later tasks.

The flow in `runCard` when `containersOn(o)`:
1. First of all, before the branch check or any board call: run `checksFor('incus', …)`; any broken check throws `new WatchRefused(<the same 'isn't ready' text sandboxRefusal uses>)`. Extract that text into a shared helper.
2. Post `SANDBOX_UNFINISHED_WARNING` prefixed with the ticket (`<ticket> ` + the text).
3. Claim, assign and resume as today. Skip `o.keys.sessionKey` (no key file is made); `endKey` stays.
4. `launch`, `pushPlugin`, `pushRepo` (base, the card's branch from `ticketBranches` if any, `tmpDir` under `o.paths.cards`). A failure throws inside the `try`: `block(o, ctx, card, '<message>', false)`, then return `null`.
5. `startSession` with `sessionCommand(...)`'s command and args. `claudeArgs` are today's args minus `--settings <file>` and with `--plugin-dir /opt/temper`. The local `incus` process's env is `withoutSecrets(o.env)`, cwd `o.paths.cards`. Skip `writeCardSettings`, `writeWrappers`, `writeHooks`, `writeCardGitConfig`.
6. `supervise` skips `headOf` in container mode. `removeComposeProject` is skipped.
7. In the `finally`, after today's session clean-up: if a container name was made, `remove` it; on failure post `<ticket> watch: note — could not delete the container <name>: <why>`.
8. The session comment's `warning` is `SANDBOX_UNFINISHED_WARNING` joined (on a new line) with the update warning when both exist.

- [ ] **Step 1: Write the failing tests** (Incus ready, switch `'1'`, `fakeIncus` with the test's fake claude, one Ready story card; run one `runCycle`):
  - **runs in a container**: the incus calls start with the checks' queries, then `launch temper-card temper-kan-1-… -s temper-cards -c security.nesting=true -c limits.memory=8GiB -c limits.cpu=4 -c limits.processes=2000 -d root,size=40GiB -c user.temper.card=KAN-1`, then the plugin push and the repo calls, then `exec … -- claude -p '/temper:card KAN-1 base=main' …` with `--plugin-dir /opt/temper` and no `--settings`, and end with `delete --force` of the same name. The fake claude's logged env has `CLAUDE_CODE_OAUTH_TOKEN=temper-placeholder-login` and `TEMPER_CARD=KAN-1`, and no `TEMPER_KANEO_KEY_FILE`, `GH_TOKEN` or `CLAUDE_ENV_FILE`.
  - **limits from watch.json**: with `{"sandbox":"incus","sandboxLimits":{"memory":"2GiB"}}` the launch has `limits.memory=2GiB` and the other defaults.
  - **no secret**: no `incus.calls` line contains `TOKEN`, the bot password, or any key the fake Kaneo issued (`t.fake.state` keys).
  - **warnings**: events contain `KAN-1 ` + `SANDBOX_UNFINISHED_WARNING`; the card's session comment contains the warning text.
  - **check before the card**: queries answer `Incus isn't installed` (exit 127) after start-up passed (swap the fake between start-up and the cycle by rewriting `incus.fail.json` or the query map): `runCycle` rejects with `WatchRefused`, the card is still in Ready with no comment, and no `launch` call.
  - **deleted after a crash**: fake claude `{exit: 3}` → card Blocked with `card session exited 3`; `delete --force` called.
  - **deleted after a stall**: the existing stall-test pattern (fake clock) → Blocked as over budget; `delete --force` called.
  - **deleted after a stop**: abort the signal mid-session (fake claude `{sleep}` then abort) → `delete --force` called before `runCycle` resolves.
  - **failed launch**: `fail: { launch: 'Error: no space' }` → card Blocked with `launch failed: Error: no space`; `delete --force` still called; no `exec`.
  - **off unchanged**: the same card with `"sandbox": "off"` makes no incus call at all (a fake incus on PATH records none).

- [ ] **Step 2: Run to see them fail** — `node --test test/watch.test.mjs --test-name-pattern container` → FAIL.
- [ ] **Step 3: Implement** the flow above.
- [ ] **Step 4: Run to see them pass** — same command → PASS.
- [ ] **Step 5: Commit** — `git commit -m "run each card's session in its own incus container and always delete it"`

---

### Task 5: ask before switching, and the docs

**Files:**
- Modify: `lib/vm/sandbox-command.ts` (`setType`, `run`'s options, `help`)
- Modify: `docs/sandbox.md`
- Test: `test/vm-sandbox-command.test.ts`

**Interfaces:**
- Consumes: `vm.term.confirm(text): Promise<boolean>` and `vm.term.isTTY`; `printChecks`; `serviceState`.
- Produces: nothing later tasks use.

- [ ] **Step 1: Write the failing tests** (the file's `vm()` helper; `fakeVm` takes `answers` and `tty`):
  - **yes switches**: with answer `'y'` → prints `Checking the sandbox…`, each check's finding, then `sandbox: off → incus`, then `The watcher restarts with it after the card it's building (now with --now).` when running, or `The watcher isn't running: its next start uses it.` when not; the question asked is `Use Incus sandboxing?` (confirm adds `[y/N]`); exit 0; file has `"sandbox": "incus"`.
  - **anything else changes nothing**: answers `''`, `'n'`, `'nah'` → `Nothing was changed.` on stderr, exit 1, file unchanged, no restart.
  - **no terminal**: `tty: false` → stderr `There's no terminal to ask in: run it in a terminal, or pass --yes.`, exit 1, nothing asked, file unchanged.
  - **--yes**: `tty: false` with `--yes` → switches without asking, exit 0.
  - **broken checks**: still stop before any question (existing test; assert no question was asked).
  - **off**: `temper sandbox off` asks nothing (existing behaviour).
  - Update `REFUSES` to `Until the network wall and login proxy are built, the watcher refuses to start; temper logs says why.`
- [ ] **Step 2: Run to see them fail** — `node --test test/vm-sandbox-command.test.ts` → FAIL.
- [ ] **Step 3: Implement** in `setType`: after the checks pass and only for `incus`, show the findings and the change, then the confirmation or the `--yes` path, before taking the lock. Add `yes: { type: 'boolean', default: false }` to `parseArgs`, and a `--yes` line to `help`.
- [ ] **Step 4: Update `docs/sandbox.md`**: remove the two temper lines (`claude plugin marketplace add gatebolt/temper`, `claude plugin install temper@temper --scope user`); add "the temper plugin: the watcher brings its own to each card" to "The image must never hold"; "After an update" says to rebuild only for superpowers or mattpocock-skills updates, and to rebuild an image built with temper in it; "Turn sandboxing on" describes the question and `--yes`, and the refusal now naming the network wall and login proxy (step 3). Run `grep -rn "sandbox.md\|temper@temper" test` and update any text test that pins the old lines.
- [ ] **Step 5: Run to see them pass** — `node --test test/vm-sandbox-command.test.ts` plus any docs test touched → PASS.
- [ ] **Step 6: Commit** — `git commit -m "ask before switching to incus and drop temper from the card image"`
