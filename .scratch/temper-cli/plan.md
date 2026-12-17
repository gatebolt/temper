# temper CLI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One `temper` command, published to npm as `@gatebolt/temper`, that sets up and looks after a watcher VM, with the watcher and its shared code converted to TypeScript.

**Architecture:** The repo stays one project and one Claude Code plugin. `lib/` becomes TypeScript in place; the plugin runs the `.ts` source directly, and a build makes `dist/`, a complete compiled copy of the plugin folder, which is what npm ships. New VM commands live in `lib/vm/`, behind one entry, `main(argv, vm)`, that takes its whole surroundings as an argument.

**Tech Stack:** Node 22.21+ or 24+, TypeScript 6.0, pnpm 12, ESLint 9 with typescript-eslint 8, Prettier 3, node:test. No runtime dependencies.

**Spec:** `.scratch/temper-cli/spec.md` (beside it: decisions in `decisions.md`, agreed outputs in `examples.md`, tool facts in `research/installer-facts.md`)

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

- Node range is exactly today's: 22.21+ or 24+, not 23. `engines.node`: `^22.21.0 || >=24.0.0`.
- Only syntax Node can strip: no enums, namespaces, parameter properties or decorators. Type-only imports use `import type`. Relative imports name the real file, `./x.ts`.
- Tasks 1 to 6 change no behaviour: no function split, merged, renamed or reordered, no comment edited. Types are added around the code; prefer a cast to a rewrite. Use `git mv` so git sees renames.
- Existing tests change only their import paths and file-name references until Task 8.
- Zero runtime `dependencies` in package.json.
- VM commands refuse any platform but Linux, and refuse root.
- temper installs no system tool and never runs `sudo`; it prints the command for the user to run.
- Secrets: typed at a hidden prompt; never echoed, never in an argument, environment variable, log or repo file. They reach another program only on its standard input.
- Every command is safe to run twice.
- The service name `temper-watch` and the folders `~/.local/state/temper-watch`, `~/.local/share/temper-watch` and `~/.config/temper` keep their names.
- Command output follows `.scratch/temper-cli/examples.md`.
- User-facing words: "token" and "key", never "login"; "card session"; states are `running`, `paused`, `stopped`.
- Version is 0.17.0 in both `package.json` and `.claude-plugin/plugin.json`.
- Commits: subject line only, no body, no trailer, lowercase, at most 80 characters, one logical change, gates passing.
- Never rebase or force-push.

## Review Focus

- `temper update` killed while waiting (closed ssh session): its pause is left behind, so the watcher looks idle for ever. `status` must name it and its fix, and the next `update` must take it over. (Task 11, Task 10)
- A pasted secret carrying a trailing newline, spaces or bracketed-paste codes (`ESC[200~`): it must be cleaned, not refused as a bad token. (Task 9)
- The network is down: `status` must say Kaneo or GitHub can't be reached, not that the key is bad, and must end within 20 seconds. (Task 10)
- A VM where the watcher has never run, or whose `status.json` is cut short: every command must say "no report yet", not crash. (Task 10)
- A card whose PR was squash-merged and its remote branch deleted: its commits are in no remote branch, yet GitHub has them, so `prune` must offer it. (Task 14)

## File map

| Path | Responsibility |
|---|---|
| `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `tsconfig.build.json`, `eslint.config.js`, `prettier.config.js`, `.prettierignore` | The project |
| `bin/package.json` | `{}`: keeps extensionless launchers on Node's syntax detection, so `temper-preflight` still runs as CommonJS on an old Node |
| `bin/temper-*` | Launchers; `bin/temper` is the new command |
| `lib/**/*.ts` | Converted watcher and shared code |
| `lib/bin/*.ts` | The bodies of the internal helpers |
| `lib/vm/*.ts` | The new commands, one file each, plus `context`, `terminal`, `checks`, `secrets`, `pause` |
| `lib/version.ts` | Reads the version of a plugin folder |
| `scripts/build.ts`, `scripts/bump-version.ts` | Package build; release version |
| `test/helpers/fake-vm.ts` | A temporary VM for command tests |

---

### Task 1: The project, and the first converted modules

**Files:**
- Create: `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `eslint.config.js`, `prettier.config.js`, `.prettierignore`, `bin/package.json`, `lib/preflight.d.cts`, `test/project.test.ts`
- Rename: `lib/{cli,paths,events,shell-words,temper-md,description,keyfile,kaneo}.mjs` to `.ts`
- Modify: every importer of those, `bin/temper-preflight` (its `keyfile.mjs` path), `.claude-plugin/plugin.json`, `.gitignore` (`node_modules`, `dist`), `.github/workflows/ci.yml`, `.claude/temper.md`

**Interfaces:**
- Produces: scripts `pnpm typecheck` (`tsc --noEmit`), `pnpm lint` (`eslint . && prettier --check .`), `pnpm test` (`node --test 'test/*.test.{mjs,ts}'`). All later tasks use them.

- [ ] **Step 1: Write `test/project.test.ts`**

```ts
test('npm and the plugin share one version', () => {
  assert.equal(readJson('package.json').version, readJson('.claude-plugin/plugin.json').version);
});
test('the package has no runtime dependencies', () => {
  assert.equal(readJson('package.json').dependencies, undefined);
});
test('temper-preflight still runs as CommonJS beside a module package', () => {
  const r = spawnSync(process.execPath, ['bin/temper-preflight', 'node'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
```

- [ ] **Step 2: Run `node --test test/project.test.ts`.** Expected: FAIL, no `package.json`.
- [ ] **Step 3: Add the project files.** `package.json`: name `@gatebolt/temper`, version `0.17.0`, `type: module`, license MIT, `repository.url` `git+https://github.com/gatebolt/temper.git` (npm's trusted publishing needs the exact match), `publishConfig.access: public`, the `engines` above, `packageManager: pnpm@12.3.4`, dev dependencies only (`typescript` ~6.0, because typescript-eslint 8 supports TypeScript below 6.1). `tsconfig.json`: `strict`, `noEmit`, `module` and `moduleResolution` `nodenext`, `target` `es2023`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `allowImportingTsExtensions`, `rewriteRelativeImportExtensions`. ESLint: recommended sets of `@eslint/js` and typescript-eslint, not the type-checked ones. Prettier: single quotes, width 120. `.prettierignore`: everything that exists today (`*.md`, `lib/*.ts`, `lib/guard`, `lib/githost`, `lib/bin`, `bin`, `test/*.mjs`, `test/helpers/*.mjs`, `.claude*`, `.github`), so it covers only new files.
- [ ] **Step 4: Convert the eight modules.** `lib/preflight.cjs` stays as it is, with `lib/preflight.d.cts` giving its types.
- [ ] **Step 5: CI and gates.** The `test` job gains pnpm, `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint` and `pnpm test`, still on Node 22.21 and 24; add `workflow_call` to its triggers. `.claude/temper.md` Gates: `pnpm install --frozen-lockfile; pnpm typecheck; pnpm lint; claude plugin validate .; pnpm test`.
- [ ] **Step 6: Run** `pnpm typecheck && pnpm lint`, then the test files that mention the converted modules. Expected: all pass.
- [ ] **Step 7: Commit** in two: `set up the typescript project`, then `convert the shared leaf modules to typescript`.

### Task 2: Convert the state and board modules

**Files:**
- Rename to `.ts`: `lib/{loop-lock,prs,relay,docker-cleanup,reap,workflow,board,time-cost}.mjs`
- Modify: their importers and tests' import paths

**Interfaces:**
- Produces, as exported types in the module that owns the data: `Card`, `Comment`, `Project` (`board.ts`), `Client` (`kaneo.ts`), `PrRecord` (`prs.ts`), `Usage` (`relay.ts`), `ColumnName`, `LabelName` (`workflow.ts`). Later conversions import these and don't declare their own.

- [ ] **Step 1: Convert the modules**, writing the types above from what the code reads and what `test/helpers/fake-kaneo.mjs` returns.
- [ ] **Step 2: Run** `pnpm typecheck && pnpm lint`, then the test files that mention them. Expected: pass.
- [ ] **Step 3: Commit** `convert the board and state modules to typescript`.

### Task 3: Convert the git, session and host modules

**Files:**
- Rename to `.ts`: `lib/{safe-git,safety-net,settings,session,review-plan}.mjs`, `lib/githost/github.mjs`
- Modify: their importers and tests' import paths

**Interfaces:**
- Consumes: Task 2's types.
- Produces: `GitHost` (the object `githubHost` returns), `Session` (what `startSession` returns).

- [ ] **Step 1: Convert the modules.**
- [ ] **Step 2: Run** `pnpm typecheck && pnpm lint`, then the test files that mention them. Expected: pass.
- [ ] **Step 3: Commit** `convert the git, session and github modules to typescript`.

### Task 4: Convert the guard and the internal helpers

**Files:**
- Rename to `.ts`: `lib/guard/*.mjs`
- Move: the bodies of `bin/{temper-board,temper-gates,temper-guard,temper-review-plan}` to `lib/bin/<same name>.ts` with `git mv`; write each launcher anew
- Modify: tests' import paths

**Interfaces:**
- Produces: every launcher except `temper-preflight` and `temper-watch` is exactly this, which the build in Task 7 relies on:

```js
#!/usr/bin/env node
await import('../lib/bin/<name>.ts');
```

- `temper-guard` fails closed: any error loading its body must still print a deny decision. Keep that behaviour in its launcher with a `catch` that prints the deny JSON the body prints today.

- [ ] **Step 1: Write the failing test** in `test/guard.test.mjs`:

```js
test('the guard launcher denies when its body cannot load', () => {
  // a copy of bin/ with no lib/ beside it
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, /^deny$/);
});
```

- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Convert and move.** A body that worked out its folder from `import.meta.url` now sits one level deeper; fix only that path.
- [ ] **Step 4: Run** `pnpm typecheck && pnpm lint`, then the test files that mention the guard or the helpers. Expected: pass.
- [ ] **Step 5: Commit** `convert the guard and helper commands to typescript`.

### Task 5: Convert landing and upkeep

**Files:**
- Rename to `.ts`: `lib/{land,upkeep}.mjs`
- Modify: importers and tests' import paths

- [ ] **Step 1: Convert the modules.** The `land` object passed between steps gets one exported type, `Land`.
- [ ] **Step 2: Run** `pnpm typecheck && pnpm lint`, then `test/land.test.mjs` and `test/upkeep.test.mjs` at the same time. Expected: pass.
- [ ] **Step 3: Commit** `convert landing and pr upkeep to typescript`.

### Task 6: Convert the watcher

**Files:**
- Rename to `.ts`: `lib/{watch,service}.mjs`
- Move: the body of `bin/temper-watch` to `lib/bin/temper-watch.ts`, launcher as in Task 4
- Modify: tests' import paths

**Interfaces:**
- Produces: exported types `WatchOptions` (what `runWatcher` and `runCycle` take), `StatusFile` (what `writeStatus` writes), `CurrentCard` (`{ ticket: string; phase: string }`).

- [ ] **Step 1: Convert the modules.**
- [ ] **Step 2: Check nothing is left:** `git ls-files 'lib/**/*.mjs'` prints nothing.
- [ ] **Step 3: Run** `pnpm typecheck && pnpm lint`, then the test files that mention them. Expected: pass.
- [ ] **Step 4: Commit** `convert the watcher to typescript`.

### Task 7: Build the npm package

**Files:**
- Create: `scripts/build.ts`, `tsconfig.build.json`, `test/package.test.ts`, `lib/version.ts`
- Modify: `package.json` (`files: ["dist"]`, scripts `build` and `prepublishOnly`), `.github/workflows/ci.yml` (a build step)

**Interfaces:**
- Produces: `dist/` is a whole plugin folder: `bin/` (with `package.json`), `lib/` as `.js` plus `preflight.cjs`, `skills/`, `agents/`, `commands/`, `.claude-plugin/`. In the copied launchers `.ts'` becomes `.js'`.
- Produces: `readVersion(pluginDir: string): string | null`, from `<pluginDir>/.claude-plugin/plugin.json`, null when it can't be read.

- [ ] **Step 1: Write the failing tests.** Build, `npm pack`, unpack under `<temp>/node_modules/@gatebolt/temper`, then:

```ts
test('an internal helper runs from inside node_modules', () => {
  // dist/bin/temper-review-plan --help
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^usage: temper-review-plan/);
});
test('the package carries what a card session loads', () => {
  for (const f of ['skills/card/SKILL.md', 'agents/comments-reviewer.md', '.claude-plugin/plugin.json', 'bin/temper-guard'])
    assert.ok(existsSync(join(pkg, 'dist', f)), f);
});
test('the package carries no source, tests or scratch files', () => {
  assert.deepEqual(files.filter((f) => /\.ts$|^test\/|\.scratch|\.claude\//.test(f)), []);
});
test('the guard denies a push from inside node_modules', () => { /* decision is deny */ });
```

- [ ] **Step 2: Run `node --test test/package.test.ts`.** Expected: FAIL.
- [ ] **Step 3: Write the build.** `tsc -p tsconfig.build.json` emits `lib/`; the script copies the rest and keeps launchers executable. It empties `dist/` first.
- [ ] **Step 4: Run the test.** Expected: PASS.
- [ ] **Step 5: Commit** `build the npm package`.

### Task 8: The watcher pauses, notices a new version, and records versions

**Files:**
- Create: `lib/vm/pause.ts`
- Modify: `lib/paths.ts`, `lib/watch.ts`, `lib/relay.ts`, `lib/land.ts`, `lib/loop-lock.ts`, `lib/bin/temper-watch.ts`
- Test: `test/pause.test.ts`, `test/watch.test.mjs`, `test/relay.test.mjs`, `test/land.test.mjs`, `test/loop-lock.test.mjs`

**Interfaces:**
- Produces: `statePaths(home).pause` (`<state>/pause.json`).
- Produces: `type Pause = { since: string; by: 'user' | 'update' | 'rotate' | 'prune' }`, `readPause(home): Pause | null`, `writePause(home, by, now?): Pause`, `clearPause(home): void`. An unreadable pause file counts as a pause by `user`.
- Produces: `StatusFile` gains `version: string | null`, `watcherPaused: { since: string; idle: true } | null`, and `CurrentCard` gains `startedAt: string`. The existing `paused` list (labelled Initiatives) is unchanged.
- Produces: `class VersionChanged extends Error { from: string; to: string }`, thrown by `runWatcher`; the watcher command then exits 75, so `Restart=on-failure` starts it again.
- Produces: `parseStreamLine` also returns `versions: { claude, superpowers, skills }` for the `system`/`init` event, read from `claude_code_version` and the `plugins` list (names `superpowers` and `mattpocock-skills`).

- [ ] **Step 1: Write the failing tests** (watcher ones in `watch.test.mjs`, in its style):

```js
test('a paused watcher starts no session, and still lands and follows PRs', …);      // claude never spawned, PR card reaches Done
test('a paused watcher starts no fix session for a red PR', …);
test('a pause is acknowledged in the status file once idle', …);                      // deepEqual(status.watcherPaused, { since: pause.since, idle: true })
test('a new version on disk stops the watcher before the next card', …);             // rejects VersionChanged; events has 'watch: installed version changed from 0.17.0 to 0.18.0, restarting'
test('an unreadable version on disk never stops the watcher', …);
test('each start is logged with its version', …);                                     // 'watch: started — temper 0.17.0'
```

The session comment, exactly:

```
Duration 14 min, tokens in 5200 / out 31000, cost $1.85
temper 0.17.0, Claude Code 2.1.351, Superpowers 7.0.2, Matt's skills 1.3.1
```

A version not known is written `unknown`. When the version on disk differs at the end of the session, a third line, also added to the `Needs you:` note if the card is Blocked:

```
⚠ temper was updated from 0.17.0 to 0.18.0 while this session was running, so it may have used files from both.
```

The PR comment: `PR: <url>` then a new line `Opened by temper 0.17.0`.

In `loop-lock.test.mjs`: a live process whose command line is `node …/bin/temper run` holds the lock, as one with `temper-watch` does, and one running `temper logs` doesn't.

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** In `cycle`, after landing and before `buildOne`: check the version, then the pause. The version is read once at start and kept. A pause is said once in the events log, as is its end.
- [ ] **Step 4: Run the five test files**, split so they run at the same time. Expected: PASS.
- [ ] **Step 5: Commit** in three: `let the watcher pause`, `restart the watcher when its version changes`, `record versions on cards`.

### Task 9: The `temper` command: entry, terminal, pause, resume, stop, start

**Files:**
- Create: `bin/temper`, `lib/bin/temper.ts`, `lib/vm/{main,context,terminal,service,control}.ts`, `test/helpers/fake-vm.ts`, `test/vm-entry.test.ts`, `test/vm-terminal.test.ts`, `test/vm-control.test.ts`
- Modify: `package.json` (`bin.temper: dist/bin/temper`)

**Interfaces:**

```ts
// context.ts
export type RunResult = { status: number; stdout: string; stderr: string };
export interface Vm {
  home: string; env: NodeJS.ProcessEnv; platform: NodeJS.Platform; uid: number; user: string;
  pluginDir: string; out: (line: string) => void; err: (line: string) => void; term: Terminal;
  run: (cmd: string, args: string[], opts?: { input?: string; timeoutMs?: number }) => RunResult; // missing program: status 127
  fetch: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; signal: AbortSignal;
}
export function realVm(): Vm;
// terminal.ts
export interface Terminal {
  isTTY: boolean; ask(question: string): Promise<string>;
  confirm(question: string): Promise<boolean>;  // default No
  secret(question: string): Promise<string>;
}
export class NoTerminal extends Error {}        // ask, confirm and secret throw it without a TTY
export class Cancelled extends Error {}         // Ctrl-C or Ctrl-D at a prompt: exit 130
// main.ts
export function main(argv: string[], vm: Vm): Promise<number>;  // 0 fine, 1 failed or a check broken, 2 wrong usage, 130 cancelled
export interface Command { name: string; summary: string; help: string; run(args: string[], vm: Vm): Promise<number> }
// service.ts
export type ServiceState = 'running' | 'stopped' | 'missing';
export function serviceState(vm: Vm): ServiceState;
export function writeUnit(vm: Vm, claude: string): boolean;     // true when the file changed; runs daemon-reload
export function enable(vm: Vm): void; export function disable(vm: Vm): void; // --user enable|disable --now temper-watch
export function removeUnit(vm: Vm): void;
export function readStatus(vm: Vm): StatusFile | null;
```

`fakeVm(options)` returns `{ vm, home, calls(name), output(), answers, state }`: a temp home, fake `systemctl` (keeps enabled and active in a file), `loginctl`, `journalctl`, `npm`, `gh`, `claude`, `docker`, and a scripted terminal.

The unit's `ExecStart` is `node <pluginDir>/bin/temper run --claude <path>`; `run` is left out of the help. Quoting, PATH and `Restart=on-failure` carry over from `lib/service.ts`.

Help summaries, exactly:

```
install    Check this VM, then set up and start the watcher.
status     Show whether everything is OK, and how to fix what isn't.
pause      Finish the current card, then start no new ones. Open PRs are still followed.
resume     Undo pause: start taking cards again.
stop       Switch the watcher off now. A card being built is cut off and picked up again after start.
start      Undo stop: switch the watcher back on.
update     Finish the current card, then update temper and restart.
rotate     Replace the GitHub token or the Kaneo key.
logs       Follow what the watcher is doing.
prune      Delete what finished cards left behind.
uninstall  Remove temper from this VM.
```

- [ ] **Step 1: Write the failing tests:**
  - entry: no arguments prints the help and exits 0; an unknown command exits 2 and names it; `--version` prints `0.17.0`; on `darwin` a command exits 1 with the existing macOS refusal; with uid 0 it exits 1 and says to run it as the watcher's user; an unexpected error prints one line, no stack.
  - terminal, on a fake TTY stream: `secret` writes none of the typed characters; Backspace works; `'\x1b[200~ghp_x \r\n\x1b[201~'` gives `ghp_x`; raw mode is off again after Enter, Ctrl-C and an error; without a TTY it throws `NoTerminal`.
  - `pause` twice keeps the first `since`; `resume` when not paused says so and exits 0; each prints what it does, and `pause` names the card still finishing.
  - `stop` while `LINK-20` is being built asks `LINK-20 is being built and will be cut off. Use temper pause to let it finish. Stop now?`; No leaves the service running and exits 1; with no card it doesn't ask.
  - `start` on a paused watcher says it is still paused and how to resume; `start` with no unit says to run `temper install`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Flags through `node:util` `parseArgs`. `secret` uses `setRawMode` and restores it in `finally`. `run` moves here from `lib/bin/temper-watch.ts`, which stays until Task 12.
- [ ] **Step 4: Run the three files.** Expected: PASS.
- [ ] **Step 5: Commit** in two: `add the temper command and its prompts`, `add pause, resume, stop and start`.

### Task 10: Checks and `temper status`

**Files:**
- Create: `lib/vm/{checks,status}.ts`, `test/vm-status.test.ts`
- Modify: `lib/bin/temper-board.ts` only if a check needs a call it already makes; `lib/vm/main.ts`

**Interfaces:**

```ts
export type Check = { name: string; result: 'ok' | 'broken' | 'warning'; found: string; fix?: string };
export function toolChecks(vm: Vm): Check[];              // node, npm, git, gh, claude, sign-in, git identity, linger, global npm folder, docker
export function pluginChecks(vm: Vm): Check[];            // superpowers@claude-plugins-official, mattpocock-skills@claude-plugins-official
export function serviceChecks(vm: Vm): Check[];           // unit present, enabled, active, running version against installed
export function kaneoCheck(vm: Vm, secret?: string): Promise<Check & { projects: Project[] }>;
export function githubChecks(vm: Vm, projects: Project[], token?: string): Promise<Check[]>;
export function printChecks(vm: Vm, checks: Check[]): void;   // ✓ ok, ✗ broken then "Fix: …", ! warning
```

Fixes, exactly: lingering `sudo loginctl enable-linger <user>`; gh the install_linux.md link `checkGh` gives; Claude missing `curl -fsSL https://claude.ai/install.sh | bash`; Claude signed out `claude auth login`; git identity the two `git config --global` commands; global npm folder `https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally`; a repo the token can't read `add it to the token at https://github.com/settings/personal-access-tokens`; a repo without a `.claude/temper.md` holding both lines on its default branch `run /temper:setup in that repo`; a version mismatch `temper update`; a pause by `update`, `rotate` or `prune` with no such command running `temper resume`.

GitHub is asked through `vm.fetch` at `https://api.github.com` with the token in a header: the given one, or the one `gh auth token` prints. Reads per repo: the repo, its pulls, its Actions runs, its contents. The GitHub check always ends with: `Push rights can't be tested without pushing. The token needs: Contents and Pull requests (read and write), Actions and Commit statuses (read).`

- [ ] **Step 1: Write the failing tests:** the whole output of a healthy VM with a card building, against the `temper status` example in `examples.md`; each broken check with its fix and exit 1; warnings alone exit 0; `paused since` and `stopped`; both versions when they differ; no `status.json` and a cut-short one both print `no report from the watcher yet`; Kaneo refusing a connection says `can't reach Kaneo`, a 401 says the key was refused; a fetch that never answers ends in under 20 s (fake clock or a short injected timeout); status writes nothing (the home folder's files and times are unchanged) and prints neither secret.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Repos are checked at the same time, each request timing out after 10 s.
- [ ] **Step 4: Run the file.** Expected: PASS.
- [ ] **Step 5: Commit** `add temper status`.

### Task 11: Waiting for the current card, `rotate` and `update`

**Files:**
- Create: `lib/vm/{secrets,drain,rotate,update}.ts`, `test/vm-rotate.test.ts`, `test/vm-update.test.ts`

**Interfaces:**

```ts
// secrets.ts: the one place that knows each secret. PR #25 changes only `kaneo` here.
export interface Secret<T> {
  id: 'github' | 'kaneo'; restart: boolean; revoke: string;
  ask(vm: Vm): Promise<T>; test(vm: Vm, value: T): Promise<Check[]>; save(vm: Vm, value: T): void; stored(vm: Vm): T | null;
}
export const SECRETS: { github: Secret<string>; kaneo: Secret<{ url: string; key: string }> };
// drain.ts
export function whileIdle<T>(vm: Vm, by: Pause['by'], opts: { now: boolean }, fn: () => Promise<T>): Promise<T>;
```

`whileIdle` writes a pause unless one by `user` is there, waits until the status file acknowledges that pause with no current card, runs `fn`, and removes only its own pause, on cancel and on error too. It takes over a pause left by an earlier `update`, `rotate` or `prune`. A service that isn't running is idle already. A `status.json` without `version` comes from an old watcher that knows no pause: idle means no current card. While waiting it prints `Waiting for LINK-20 to finish. Ctrl-C to cancel.` once per card. `now: true` skips the wait.

`save` for GitHub runs `gh auth login --hostname github.com --with-token --insecure-storage` with the token on standard input, and refuses first when `GH_TOKEN` or `GITHUB_TOKEN` is set, naming the variable. `save` for Kaneo writes a 0600 temporary file beside the key file and renames it over; the folder is 0700.

- [ ] **Step 1: Write the failing rotate tests:** the new value is tested before saving, and a refused one leaves the old file byte for byte; the key file is 0600; `github` doesn't restart the service, `kaneo` does, after the wait, or at once with `--now`; a paused watcher stays paused, a stopped one stopped; the output ends with how to revoke the old one; `rotate` alone exits 2 and lists both; with the secret in hand, it appears in no output, no recorded argument and no events log, on success and on failure.
- [ ] **Step 2: Write the failing update tests:** nothing newer and running the installed version says so and changes nothing; nothing newer but an old version running only restarts; a newer one runs, in order, `npm view`, the wait, disable, `npm install -g @gatebolt/temper@0.18.0`, then the new version's own `finish-update`; `finish-update` updates both plugins, writes the unit and starts the service; a watcher paused by the user or stopped stays so; Ctrl-C while waiting removes the pause and leaves the service running; a pause left by a killed update is taken over; a failed `npm install` starts the old version again; a service that isn't active after the start exits 1 with the last journal lines and `npm install -g @gatebolt/temper@0.17.0 && temper update`; a global npm folder that can't be written stops before the wait; a temper that isn't the global install says so and stops.
- [ ] **Step 3: Run both files.** Expected: FAIL.
- [ ] **Step 4: Implement.** `finish-update` is a command left out of the help, so the new version's code finishes its own update.
- [ ] **Step 5: Run both files.** Expected: PASS.
- [ ] **Step 6: Commit** in two: `add temper rotate`, `add temper update`.

### Task 12: `temper install`, and the end of `temper-watch`

**Files:**
- Create: `lib/vm/install.ts`, `test/vm-install.test.ts`
- Delete: `bin/temper-watch`, `lib/bin/temper-watch.ts`, `lib/service.ts`, `test/temper-watch.test.mjs`
- Modify: `lib/guard/index.ts`, `test/guard.test.mjs`, `test/version-manager.test.mjs`, `test/preflight.test.mjs`

**Interfaces:**
- Consumes: `toolChecks`, `pluginChecks`, `SECRETS`, `whileIdle`, `writeUnit`, `enable`.

Order: tool checks, stop on any `broken`; the two plugins (`claude plugin marketplace add anthropics/claude-plugins-official`, then `claude plugin install <id> --scope user`, each only when missing); Kaneo URL and key; GitHub token; unit; start.

- [ ] **Step 1: Write the failing tests:**
  - two broken checks print both fixes and `Nothing was changed. Fix these 2 and run temper install again.`, and no file or call changes anything;
  - a clean run matches the "temper install, clean" example in `examples.md`, ends `Done. temper status shows how it's doing.`, and leaves the unit enabled;
  - a second run asks nothing, changes nothing and says so; a stored key that no longer works is asked for again;
  - a signed-in gh is offered with its account name, and No leads to the token prompt; nothing replaces it without an answer;
  - `--paused` writes a pause by `user` before the first start;
  - an old unit pointing at a plugin folder is waited for, rewritten and restarted, with the state folder, clones and key untouched;
  - without a terminal and with a secret missing, it stops before changing anything.
- [ ] **Step 2: Write the failing guard tests:** a card session is refused `temper status`, `temper stop`, `npx @gatebolt/temper stop`, and still allowed `temper-board`, `temper-gates` and `temper-review-plan`.
- [ ] **Step 3: Run them.** Expected: FAIL.
- [ ] **Step 4: Implement, then delete `temper-watch`.** Carry over the old test file's cases for unit quoting, PATH order and refusals into `test/vm-control.test.ts` or `test/vm-install.test.ts` before deleting it.
- [ ] **Step 5: Run the changed test files.** Expected: PASS. `git grep -n "bin/temper-watch"` prints nothing outside `.scratch`.
- [ ] **Step 6: Commit** in two: `add temper install`, `remove the temper-watch command`.

### Task 13: `temper logs`

**Files:**
- Create: `lib/vm/logs.ts`, `test/vm-logs.test.ts`
- Modify: `lib/vm/context.ts` (`spawn` for the followers)

- [ ] **Step 1: Write the failing tests:** events and journal lines come out in time order, the last 50 in all, journal lines marked `[service]`, times as local `HH:MM` with a date line when the day changes; `logs LINK-2` shows `LINK-2` and not `LINK-20`; `--no-follow` exits 0 after printing; following prints a line appended later and ends 0 on Ctrl-C with no process left; an unreadable journal says so once and still shows events; no events file yet says `nothing logged yet`; a stored secret in either source comes out as `***`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** with `journalctl --user -u temper-watch -o json` and `tail -n 0 -F` on the events log.
- [ ] **Step 4: Run the file.** Expected: PASS.
- [ ] **Step 5: Commit** `add temper logs`.

### Task 14: `temper prune`

**Files:**
- Create: `lib/vm/{prune,leftovers}.ts`, `test/vm-prune.test.ts`

**Interfaces:**

```ts
// leftovers.ts, used by uninstall too
export function onlyHere(vm: Vm, clone: string, repo: string, branch: string): Promise<number>; // commits GitHub doesn't have; -1 when it can't tell
export function sizeOf(path: string): number;                                                    // bytes
export function composeProjects(vm: Vm): { project: string; ticket: string }[];                  // temper-<ticket>-<what>
```

A commit is on GitHub when a remote branch in the clone holds it, or `GET /repos/<repo>/commits/<sha>` finds it. "Can't tell" counts as only here.

- [ ] **Step 1: Write the failing tests**, one per row of the prune table in `examples.md`, and these: Done card offered; card gone from Kaneo offered; Docker of a Done card offered; clone and mirror of an unlinked repo offered; Done with an unpushed commit kept, with the `git -C … log <branch>` command; Done with uncommitted changes kept; squash-merged with its remote branch deleted offered; Blocked, In Review, In Progress and Backlog cards never listed; the repo of the current card skipped and named; an unlinked repo with an unpushed branch kept; Kaneo unreachable exits 1 and deletes nothing; nothing to do prints `Nothing to delete.`; Enter deletes nothing; `y` deletes exactly the list; a Docker project not named by temper is untouched; a symlink in place of a worktree is never followed.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** It holds a pause by `prune` from before it lists until it ends, without waiting for the current card, so no card starts in between. Git runs through `lib/safe-git.ts`, since a card session could have written the clone's config.
- [ ] **Step 4: Run the file.** Expected: PASS.
- [ ] **Step 5: Commit** `add temper prune`.

### Task 15: `temper uninstall`

**Files:**
- Create: `lib/vm/uninstall.ts`, `test/vm-uninstall.test.ts`

- [ ] **Step 1: Write the failing tests:** it stops and removes the unit, asking first when a card is being built; the one question lists sizes and names each branch that exists only here; Enter keeps the files; `y` removes the state, share and config folders and temper's Docker leftovers, and nothing else in the home folder; gh, claude and npm get no call that changes anything; the ending names `npm uninstall -g @gatebolt/temper`, `gh auth logout` for the token gh still holds, the two plugins, and revoking the key; a second run says there is nothing to remove and exits 0; without a terminal it removes the service and keeps the files.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the file.** Expected: PASS.
- [ ] **Step 5: Commit** `add temper uninstall`.

### Task 16: The release button

**Files:**
- Create: `.github/workflows/release.yml`, `scripts/bump-version.ts`, `test/release.test.ts`

**Interfaces:**
- Produces: `node scripts/bump-version.ts <patch|minor|major>` writes the new version to both manifests and prints it.

- [ ] **Step 1: Write the failing tests:** from 0.17.0, patch gives 0.17.1, minor 0.18.0, major 1.0.0, in both files with nothing else in them changed; any other argument exits 2; the workflow file runs only by `workflow_dispatch`, offers the three choices with `patch` first, publishes on `ubuntu-latest`, grants `id-token: write` only to the publish job, and names no npm token.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Write the workflow.** Jobs: refuse any branch but main; CI through `workflow_call`; version (bump, branch `release/v<version>`, PR, squash merge, outputs the merge commit); publish (checkout that commit, build, `npm publish`, tag, GitHub release). Every publish step first checks whether it is already done, so "re-run failed jobs" finishes a half-done release. Actions are pinned by commit, as agent-redroom's were. Its source: `git -C ~/Developer/agent-redroom show 4dd1c7d^:.github/workflows/release.yml`.
- [ ] **Step 4: Run the file.** Expected: PASS.
- [ ] **Step 5: Commit** `add the release workflow`.

### Task 17: Docs

**Files:**
- Modify: `README.md`, `commands/{setup,ticket,project}.md`, `test/skills-text.test.mjs`, `test/credentials-text.test.mjs`

- [ ] **Step 1: Write the failing tests** in `skills-text.test.mjs`: no command, skill or README names the `temper-watch` command (the service and folder names are allowed); `commands/setup.md` ends by naming `npm install -g @gatebolt/temper` and `temper install`; the README names every command in `temper --help`.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Rewrite the README's** requirements, "Before you start", "Before you run the watcher", the `temper-watch` section (now `temper`), "Uninstall" and the folder layout. Add: Node as the one prerequisite, with NodeSource for Ubuntu 24.04; pause against stop as a table; `temper update` against npm; moving an existing VM over; releasing, with the first publish, the trusted publisher (which must publish within two days) and the GitHub setting. Cut what `temper install` and `temper status` now say themselves.
- [ ] **Step 4: Run the two files.** Expected: PASS.
- [ ] **Step 5: Commit** `document the temper command`.
