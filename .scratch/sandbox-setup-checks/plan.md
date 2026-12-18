# Sandbox setup checks and on/off setting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the `sandbox` on/off setting, the Incus readiness checks that `temper install`, `temper status` and the watcher's start-up share, and `docs/sandbox.md`. This is TEMPER-1 step 1.

**Architecture:** A new module, `lib/sandbox.ts`, has no imports from `lib/vm` or `lib/watch.ts`, so it adds no cycle. It reads Incus only through `incus query` and returns checks shaped like `Check`. `lib/vm/status.ts` and `lib/vm/install.ts` call it with the service's `run`. `lib/watch.ts` calls it with a small `execFile` runner, and refuses at start-up while sandboxing is on.

**Tech Stack:** TypeScript (Node 22.21+/24, run directly with type stripping), `node:test`, fake programs from `test/helpers/fake-vm.ts`.

**Spec:** `.scratch/sandbox-setup-checks/spec.md`. Research: `.scratch/sandbox-setup-checks/research/incus-access.md`.

## Global Constraints

- Pool name `temper-cards`, image alias `temper-card`: fixed, with no setting to change them.
- Minimums: kernel 6.12, Incus server 7.7.
- Incus is read only with `incus query <path>`: `/1.0`, `/1.0/storage-pools/temper-cards` and `/1.0/images/aliases/temper-card`. Never `incus version`, `incus info`, or table output.
- The setting is `sandbox` in `~/.config/temper/watch.json`: a boolean, default `false`. Any other value is an error naming `~/.config/temper/watch.json` and `sandbox`.
- With sandboxing off, no `incus` program is run by install, status or the watcher.
- The off line reads exactly: `sandbox — off: cards run on the VM as the watcher's user`.
- Every fix is a command, a link, or one sentence. The links go to `https://github.com/gatebolt/temper/blob/main/docs/sandbox.md#<anchor>`.
- temper never uses sudo, and never installs or builds anything for the sandbox.
- Commits: subject line only, with no body and no trailer; lowercase, at most 80 characters, saying what changed. Each commit passes its gates.

## Review Focus

1. **`incus query` failing for a reason other than "not found"** (daemon down, socket refused) on the pool or alias path must not be reported as "there is no pool". Task 2 pins it: when `/1.0` fails, the pool, image and version checks are not reported separately.
2. **A `watch.json` that's invalid JSON or has a bad `sandbox` value**, met by `temper status`, must show as a broken check, not a crash. Task 2 pins this.
3. **Docker found on the VM while sandboxing is off** must stay a plain warning or ok, exactly as today. Task 2 pins it through the existing status tests staying green, plus one new assertion.
4. **The watcher with sandboxing on** must never post `UNSANDBOXED_WARNING` and must never run a cycle. Task 4 pins it by asserting the fake `claude` is never called.
5. **A kernel string like `7.0.0-48-generic` or `6.12.0`** must compare as a version, not as text, so that `6.8` is less than `6.12`. Task 2 pins it with a `6.8.0-90-generic` case.

---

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

---

### Task 1: The `sandbox` setting

**Files:**
- Modify: `lib/watch.ts`: `DEFAULT_SETTINGS` (about line 174), and `readWatchSettings` (about line 227)
- Test: `test/watch.test.mjs`: the test `watch.json: missing gives the defaults, bad JSON a clear error` (about line 747)

**Interfaces:**
- Produces: `readWatchSettings({ home }): { cardCostLimitUsd: number; uploadLimitBytes: number; sandbox: boolean }`.

- [ ] **Step 1: Write the failing test.** Extend the existing test. Its two `deepEqual`s gain `sandbox: false`. Then:

```js
writeFileSync(file, '{ "sandbox": true }');
assert.equal(readWatchSettings({ home: base }).sandbox, true);
writeFileSync(file, '{ "sandbox": "yes" }');
assert.throws(() => readWatchSettings({ home: base }),
  /~\/\.config\/temper\/watch\.json: sandbox must be true or false/);
```

Here `file` is the `watch.json` path the test already writes. Rename the test to
`watch.json: missing gives the defaults, bad values a clear error`.

- [ ] **Step 2: Run it to see it fail.** Run `node --test test/watch.test.mjs --test-name-pattern "watch.json"`. Expected: FAIL on the `deepEqual`.
- [ ] **Step 3: Implement.** Add `sandbox: false` to `DEFAULT_SETTINGS` and its type. In `readWatchSettings`, throw `~/.config/temper/watch.json: sandbox must be true or false` when `typeof settings.sandbox !== 'boolean'`.
- [ ] **Step 4: Run it to see it pass.** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "add the sandbox on/off setting to watch.json"`

---

### Task 2: The shared sandbox checks, shown by `temper status`

**Files:**
- Create: `lib/sandbox.ts`
- Modify: `lib/vm/checks.ts`: `toolChecks` gains a `sandbox` option, and `fineLines` gains the sandbox lines
- Modify: `lib/vm/status.ts`: reads the setting and adds the checks
- Modify: `test/helpers/fake-vm.ts`: add `INCUS`, and `incus: knows(INCUS)` to `PROGRAMS`
- Create: `test/vm-sandbox.test.ts`

**Interfaces:**
- Consumes: `readWatchSettings` from Task 1.
- Produces, in `lib/sandbox.ts`:

```ts
export const SANDBOX_POOL = 'temper-cards';
export const SANDBOX_IMAGE = 'temper-card';
export const SANDBOX_DOCS = 'https://github.com/gatebolt/temper/blob/main/docs/sandbox.md';
// Same shape as lib/vm/checks.ts's Check, so the two mix freely. No import from lib/vm.
export type SandboxCheck = { name: string; result: 'ok' | 'broken' | 'warning'; found: string; fix?: string };
export type Run = (cmd: string, args: string[]) => Promise<{ status: number; stdout: string; stderr: string }>;
export const SANDBOX_OFF: SandboxCheck; // { name: 'sandbox', result: 'ok', found: "sandbox — off: cards run on the VM as the watcher's user" }
// `env` is where the admin socket is looked for, as Incus's own client does: INCUS_SOCKET, else INCUS_DIR/unix.socket,
// else /var/lib/incus/unix.socket or /run/incus/unix.socket, whichever exists.
export async function sandboxChecks(run: Run, env: NodeJS.ProcessEnv): Promise<SandboxCheck[]>;
// For the watcher: a Run on execFile, with a 10 s timeout. A missing program is status 127, a timeout 124.
export function runProgram(env: NodeJS.ProcessEnv): Run;
```

- **Check names**, in this order: `sandbox kernel`, `sandbox incus`, `sandbox access`, `sandbox pool`, `sandbox image`, `sandbox docker`.
- **Exact `found` and `fix` text.** `L` = `SANDBOX_DOCS`.

| Name | Condition | result | found | fix |
|---|---|---|---|---|
| incus | `incus query /1.0` exits 127 | broken | `Incus isn't installed` | `L#incus` |
| incus | exits 1, stderr mentions `permission denied` | broken (named `sandbox access`) | `The watcher's user can't use Incus` | `L#the-watchers-incus-access` |
| incus | exits non-zero otherwise | broken | `Incus doesn't answer: <first stderr line>` | `sudo systemctl start incus` |
| incus | `environment.server_version` < 7.7 | broken | `Incus is <x.y>, and temper needs 7.7 or later` | `L#incus` |
| incus | ok | ok | `Incus <x.y>` | — |
| kernel | `environment.kernel_version` < 6.12 | broken | `The VM's kernel is <x.y>, and Incus needs 6.12 or later` | `L#the-vm` |
| kernel | ok | ok | `kernel <x.y>` | — |
| access | admin socket not writable | broken | `The watcher's user has only restricted Incus access, not incus-admin` | `L#the-watchers-incus-access` |
| access | ok | ok | `admin access` | — |
| pool | query exits 1 with `not found` | broken | `There is no Incus storage pool temper-cards` | `L#the-zfs-pool` |
| pool | `driver` isn't `zfs` | broken | `The pool temper-cards uses <driver>, not ZFS` | `L#the-zfs-pool` |
| pool | `config` null | broken (named `sandbox access`, replacing the access ok) | as access, above | as access |
| pool | `config["volume.zfs.use_refquota"]` isn't `"true"` | broken | `The pool temper-cards doesn't have volume.zfs.use_refquota=true` | `incus storage set temper-cards volume.zfs.use_refquota=true` |
| pool | ok | ok | `pool temper-cards` | — |
| image | query exits 1 with `not found` | broken | `There is no image temper-card` | `L#the-image` |
| image | ok | ok | `image temper-card` | — |
| docker | `docker --version` doesn't exit 127 | broken | `Docker is installed on the VM, where it clashes with Incus` | `L#no-docker-on-the-vm` |
| docker | exits 127 | ok | `no Docker on the VM` | — |

- **One root cause is reported once.**
  - When `/1.0` fails, only that one check is returned for Incus, plus `sandbox docker`.
  - When access is broken, `sandbox pool` and `sandbox image` are left out.
  - Pool or image queries failing with anything other than `not found` give `Incus doesn't answer: <line>` under their own name.
- **Versions** are the leading `\d+\.\d+` of the string, compared numerically.
- **`fineLines`:**
  - With every sandbox check ok, one line: `Sandbox on: ` followed by the six `found` values joined with `, `.
  - Otherwise `found('sandbox')`, the off line, when present.
- **`toolChecks(given, { installing, sandbox })`:** with `sandbox: true`, its own `docker` check is left out, because `sandbox docker` replaces it.
- **`lib/vm/status.ts`:**
  - It reads `readWatchSettings({ home: vm.home })`. A throw becomes `{ name: 'settings', result: 'broken', found: <message>, fix: 'correct ~/.config/temper/watch.json' }`, and sandboxing is taken as off.
  - With sandboxing on, it adds `sandboxChecks(asService(vm).run, vm.env)`; with it off, `SANDBOX_OFF`. It passes `{ sandbox }` to `toolChecks`.

- [ ] **Step 1: Add the fake.** In `test/helpers/fake-vm.ts`, export `INCUS` as a `knows` map, and add `incus: knows(INCUS)` to `PROGRAMS`. It answers `query /1.0`, `query /1.0/storage-pools/temper-cards` and `query /1.0/images/aliases/temper-card` with JSON in the real server's shape:
  - `/1.0`: `{"api_version":"1.0","auth":"trusted","environment":{"server_version":"7.7","kernel_version":"7.0.0-48-generic","storage":"zfs"}}`
  - the pool: `{"name":"temper-cards","driver":"zfs","config":{"size":"90GiB","volume.zfs.use_refquota":"true","zfs.pool_name":"temper-cards"},"status":"Created"}`
  - the alias: `{"name":"temper-card","target":"<64 hex>","type":"container"}`

  Failures print `Error: <text>` on stderr and exit 1, as the real one does.
- [ ] **Step 2: Write the failing tests** in `test/vm-sandbox.test.ts`. They use `fakeVm`, `writeUnit`, `enable`, `installed` and `saveBot` from the helpers, as `healthy()` does in `test/vm-status.test.ts`, plus a `watch.json` holding `{"sandbox":true}`. `env.INCUS_SOCKET` points to a temp file with mode 600, or 400 for "not writable" (skipped as root, like the npm-folder test). The default `docker` is set to `GONE` unless the test is about Docker. Tests:
  1. `sandbox off: status shows the off line and runs no incus`. The checks contain `✓ sandbox — off: cards run on the VM as the watcher's user`, and the fake `incus` recorded no calls.
  2. `sandbox on and ready: one ok line`. It contains `✓ Sandbox on: kernel 7.0, Incus 7.7, admin access, pool temper-cards, image temper-card, no Docker on the VM`, and the exit code is 0.
  3. `an old kernel is broken`, with `kernel_version` `6.8.0-90-generic`. It shows `✗ The VM's kernel is 6.8, and Incus needs 6.12 or later` with its fix, and the exit code is 1.
  4. `incus missing, old, or not answering`, three cases from the table. Each shows only the one Incus line (no pool or image line).
  5. `restricted access is broken`, both through the socket being unwritable and through the pool's `config` being `null`.
  6. `pool missing, not ZFS, or without refquota`: the three rows of the table.
  7. `image missing`.
  8. `Docker on the VM is broken only when sandboxing is on`. With it on and the default `docker`, the Docker line is broken. With it off, there is no broken Docker line.
  9. `a bad watch.json is a broken check`: `{"sandbox":"yes"}` shows `✗ ~/.config/temper/watch.json: sandbox must be true or false`, and the exit code is 1.
- [ ] **Step 3: Run them to see them fail.** Run `node --test test/vm-sandbox.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** `lib/sandbox.ts`, the `toolChecks` option, `fineLines`, and `status.ts`, as described above.
- [ ] **Step 5: Run them to see them pass.** Run `node --test test/vm-sandbox.test.ts test/vm-status.test.ts`. Expected: PASS.

  The off line is new in every existing status output, so the expected text in `test/vm-status.test.ts` gains `✓ sandbox — off: cards run on the VM as the watcher's user` after the GitHub line. Update those expectations, and change nothing else in that file.
- [ ] **Step 6: Commit.** `git commit -m "check incus, its pool and image in temper status when sandboxing is on"`

---

### Task 3: `temper install` refuses while a sandbox check is broken

**Files:**
- Modify: `lib/vm/install.ts`: `survey` (about line 85)
- Test: `test/vm-sandbox.test.ts`

**Interfaces:**
- Consumes: `sandboxChecks`, `readWatchSettings`, and the `toolChecks` `sandbox` option, all from Tasks 1 and 2. It runs through `asService(vm, INSTALLING).run`, not `runProgram`.

- **`survey`:**
  - It reads the setting the same way `status` does. A throw becomes the same broken `settings` check, which blocks install.
  - With sandboxing on, it adds `sandboxChecks(asService(vm, INSTALLING).run, vm.env)` to `checks` and passes `{ ...INSTALLING, sandbox: true }` to `toolChecks`.
  - With it off, nothing changes. The off line isn't added: install lists only problems.

- [ ] **Step 1: Write the failing tests** in `test/vm-sandbox.test.ts`:
  1. `install changes nothing while a sandbox check is broken`. With sandboxing on and the image alias missing, `main(['install'], vm)` prints `✗ There is no image temper-card` and `Nothing was changed. Fix this and run temper install again.`, writes no unit file, and asks nothing (no answers given).
  2. `install with sandboxing off runs no incus`. Take an existing passing install set-up from `test/vm-install.test.ts` and assert the fake `incus` recorded no calls.
- [ ] **Step 2: Run them to see them fail.** Run `node --test test/vm-sandbox.test.ts`. Expected: test 1 FAILs.
- [ ] **Step 3: Implement** the `survey` change.
- [ ] **Step 4: Run them to see them pass.** Run `node --test test/vm-sandbox.test.ts test/vm-install.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "make temper install refuse while a sandbox check is broken"`

---

### Task 4: The watcher refuses to start with sandboxing on

**Files:**
- Modify: `lib/watch.ts`: `WatchOptions` and `Options` gain `sandbox?: boolean`, and `resolveOptions` and `runWatcher` (about line 1782) change
- Test: `test/watch.test.mjs`, beside `runWatcher refuses macOS…` (about line 2205)

**Interfaces:**
- Consumes: `sandboxChecks`, `runProgram` and `readWatchSettings`.
- Produces: `export const SANDBOX_NOT_BUILT = 'sandboxing is on, but running cards in containers isn\'t built yet: set "sandbox": false in ~/.config/temper/watch.json to run cards on the VM'`.

- **`resolveOptions`:** `o.sandbox = opts.sandbox ?? readWatchSettings({ home }).sandbox`. Read the settings once, alongside the limits it already reads.
- **`runWatcher`, after `watch: started`:**
  - With `o.sandbox`, run `sandboxChecks(runProgram(o.env), o.env)`.
  - If any is broken: `await refuse(o, m, new WatchRefused(`sandboxing is on but not ready: ${broken.map((c) => c.found).join('; ')}. temper status says how to fix it`))`, then `return`.
  - If none is broken: `await refuse(o, m, new WatchRefused(SANDBOX_NOT_BUILT))`, then `return`.
  - Either way, `UNSANDBOXED_WARNING` isn't posted, and nothing after it runs: no leftovers, no keys, no cycle.
  - With sandboxing off, everything is exactly as today.

- [ ] **Step 1: Write the failing tests:**
  1. `runWatcher with sandboxing on and Incus not ready refuses, and builds nothing`. Pass `sandbox: true`, and a `PATH` that holds only a fake-bin folder, where `incus query /1.0` exits 127 and `docker` is missing. Make `sleep` resolve at once. `runWatcher` rejects with `name: 'WatchRefused'`. The events hold `watch: refused — sandboxing is on but not ready: Incus isn't installed`, and no `UNSANDBOXED_WARNING`. The fake claude was never called.
  2. `runWatcher with sandboxing on and Incus ready still refuses: not built yet`. A fake `incus` answers as in Task 2. It rejects, and the events hold `watch: refused — ${SANDBOX_NOT_BUILT}`.
  3. The existing macOS test stays as it is: sandboxing is off by default, so the warning is still posted once.

  Use `test/helpers/fake-bin.mjs` for the fake folder. A `PATH` with only that folder keeps a real `docker` on the developer's machine out of the run.
- [ ] **Step 2: Run them to see them fail.** Run `node --test test/watch.test.mjs --test-name-pattern "runWatcher"`. Expected: the two new tests FAIL.
- [ ] **Step 3: Implement** as described above.
- [ ] **Step 4: Run them to see them pass.** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "stop the watcher at start-up while sandboxing is on"`

---

### Task 5: `docs/sandbox.md` and the README

**Files:**
- Create: `docs/sandbox.md`
- Modify: `README.md`, in these places:
  - "Before you run the watcher" (the bullet starting "Card sessions share the watcher's Linux user")
  - "Guardrails" ("Sandboxing is out of scope for now.")
  - "Not yet proven"
  - "Files"
  - "Where things live" (the watcher settings row)

**Interfaces:**
- Consumes: the anchors that Task 2's fixes link to. They must exist as headings: `## The VM`, `## No Docker on the VM`, `## Incus`, `## The ZFS pool`, `## The watcher's Incus access`, `## The image`. GitHub makes these into `#the-vm`, `#no-docker-on-the-vm`, `#incus`, `#the-zfs-pool`, `#the-watchers-incus-access` and `#the-image`.

**The outline of `docs/sandbox.md`.** Plain, short sentences, matching the README's voice. Commands go in `sh` blocks.

1. `# Sandbox setup`, then a short intro:
   - what sandboxing will do (each card in its own throwaway Incus container)
   - that cards can't run in it yet (TEMPER-1, step 2), and the watcher refuses to start while it's on
   - **Not yet proven:** these steps haven't been run end to end. The live check after step 2 runs them.
   - that temper never installs or builds any of this and never uses sudo; `temper install` and `temper status` only check it
2. `## The VM`, on the Incus host:
   - `incus launch images:ubuntu/26.04 temper-sandbox --vm -c limits.cpu=8 -c limits.memory=12GiB -d root,size=120GiB`, with no nesting setting
   - why 12 GB (one card, the watcher and the proxy) and 120 GB (a pool of about 90 GB for the image plus two cards of up to 40 GB each, and about 30 GB for Ubuntu, repo copies, logs and Claude Code)
   - the CPU-boost note: on a laptop host that overheats, `echo 1 | sudo tee /sys/devices/system/cpu/intel_pstate/no_turbo`, which is lost on restart
3. `## The watcher's tools`: follow the README's [watcher requirements](../README.md#requirements) and [the `temper` command](../README.md#the-temper-command), except Docker. Run `temper install` only after "Turn sandboxing on".
4. `## No Docker on the VM`: Incus and Docker clash over the firewall's FORWARD rule. Cards get Docker inside their own container.
5. `## Incus`:
   - 7.7 or later, from Zabbly's stable repository (link `https://github.com/zabbly/incus`), on a kernel of 6.12 or later; Ubuntu 26.04 ships 7.0
   - then `sudo incus admin init --minimal`
6. `## The ZFS pool`:
   - `sudo apt install zfsutils-linux`, then `sudo systemctl restart incus` so Incus sees the ZFS driver. Without both, the next command fails.
   - `incus storage create temper-cards zfs size=90GiB volume.zfs.use_refquota=true`
   - why ZFS (btrfs disk limits can be escaped; copies take about a second) and why refquota
7. `## The watcher's Incus access`:
   - `sudo usermod -aG incus-admin <watcher user>`
   - plainly: this is root-equivalent on the VM. It's acceptable because the watcher already holds the tokens there. A card's container is unprivileged and never gets the Incus socket or a device that passes it in.
   - the `incus` group alone isn't enough: its own project can't use the cards' network or see the pool's settings or the image
   - the service picks up the group only after the user's session restarts: `sudo systemctl restart user@$(id -u <watcher user>)`, or reboot the VM
8. `## Turn sandboxing on`:
   - `{"sandbox": true}` in `~/.config/temper/watch.json`, merged with any keys already there
   - then `temper install`. Today the watcher then refuses to start, saying cards in containers aren't built yet.
9. `## The image`, in order:
   1. `incus launch images:ubuntu/26.04 temper-card-build -s temper-cards -c security.nesting=true`
   2. inside it (`incus exec temper-card-build -- bash`):
      - curl and ca-certificates
      - Node 24 from NodeSource
      - git
      - `gh` from GitHub's apt repository, not signed in
      - Claude Code with the official install script, and no sign-in
      - Docker CE with the Compose plugin, from Docker's repository; then `docker run --rm hello-world` to try it
      - the three plugins, with the same `claude plugin marketplace add` and `claude plugin install` commands `temper install` uses (read them from `lib/vm/install.ts`)
      - `git config --global user.name` and `user.email` set to AI Snr Dev's
   3. what it must never hold: the GitHub token or a `gh` sign-in, AI Snr Dev's Kaneo sign-in, the `temper` command, the watcher service
   4. `incus stop temper-card-build`, `incus publish temper-card-build --alias temper-card`, `incus delete temper-card-build`
   5. that `incus publish` doesn't carry `security.nesting` or any other instance setting into the image: temper sets them on each card's container when it launches it
10. `## After an update`: when temper or a plugin updates, rebuild the image the same way, first deleting the old one with `incus image delete temper-card`. This is automated later in TEMPER-59.

**README edits:**
- The "Card sessions share the watcher's Linux user until sandboxing (TEMPER-1) lands…" bullet keeps its warning. It adds: "Sandboxing has a setting and a setup, in [docs/sandbox.md](docs/sandbox.md), but cards can't run in it yet."
- In Guardrails, "Sandboxing is out of scope for now." becomes "Sandboxing (TEMPER-1) is being built: [docs/sandbox.md](docs/sandbox.md) sets up the VM and the image, but cards can't run in it yet, and the watcher refuses to start while it's on."
- "Not yet proven" gains one line: the steps in `docs/sandbox.md` haven't been run end to end.
- "Files" gains `docs/sandbox.md`, following that section's format.
- The `watch.json` row in "Where things live", or the cost-ceiling text, mentions `sandbox` (default false) next to `cardCostLimitUsd`.

- [ ] **Step 1:** Write `docs/sandbox.md` to the outline above.
- [ ] **Step 2:** Make the README edits.
- [ ] **Step 3: Verify.**
  - `grep -n '^## ' docs/sandbox.md` lists the six anchored headings exactly.
  - `grep -rn "sandbox" test/skills-text.test.mjs test/package.test.ts`: if a README or docs text test exists there, run it.
- [ ] **Step 4: Commit.** `git commit -m "add docs/sandbox.md for the sandbox vm and image, linked from the readme"`
