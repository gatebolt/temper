# Every test result is captured and can be trusted: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Engineer can run a test only by itself, and a test run in the background counts by its exit code, unless files changed while it ran.

**Architecture:** temper's guard, which already sees each call first, refuses a joined test run by reusing the end check's own rule. The session-log reader learns how background commands ended. The end check learns to leave out a background run during which files changed, from the snapshots temper already saves before calls.

**Tech Stack:** TypeScript run by Node directly, `node:test`, git, Claude Code hooks. No new dependency.

**Spec:** `.scratch/refuse-joined-test-runs/spec.md`, with `research/background-results.md` beside it.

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

```text
role-command ── testsRunAlone ──► session-environment ──► settings ──► the session's context file
                                                              │
                                                              └─► snapshot hook, now before file edits too
guard/index ──► guard/test-runs ──► team/core/own-result  (one rule for "joined")
guard/watcher ─ package command ─► guard/index

team/core/logged-commands ──► team/core/background-ends
team/session-result ──► team/changes-during-run ──► team/worktree-snapshots
team/session-result ──► team/core/check-proof ──► team/core/proof-refusals
```

| File | Its one job | Size |
|---|---|---|
| `lib/guard/test-runs.ts` (new) | Says whether a command starts a test, and refuses one that is joined | ~75 |
| `lib/guard/index.ts`, `watcher.ts`, `paths.ts` | Pass each command, also one behind a package manager, to that check | +20 |
| `lib/settings.ts`, `lib/watch/session-environment.ts`, `lib/team/role-command.ts` | Carry the new fact to the guard; widen the snapshot hook | +10 |
| `lib/team/core/background-ends.ts` (new) | Reads from log lines when and how each background command ended | ~55 |
| `lib/team/core/logged-commands.ts` | Uses it for a command's outcome | +15 |
| `lib/team/worktree-snapshots.ts` | Saves the time with each snapshot | +5 |
| `lib/team/changes-during-run.ts` (new) | Lists the files that changed while a background run was going | ~40 |
| `lib/team/session-result.ts`, `lib/team/core/check-proof.ts`, `proof-refusals.ts` | Leave such a run out, and say why | +50 |

**Contracts**

```ts
// lib/guard/test-runs.ts
export function startsTest(words: readonly string[]): boolean;          // program first, wrappers gone
export function startsPackageTest(words: readonly string[]): boolean;   // what follows npm, pnpm, yarn or bun
export function refuseJoinedTest(call: string): void;                   // throws Deny when `call` hides or joins

// lib/team/core/background-ends.ts
export type BackgroundEnd = { at: number; exitCode: number | null };    // at: ms since the epoch
export function backgroundEnds(lines: readonly object[]): Map<string, BackgroundEnd>;   // by tool use id

// lib/team/core/logged-commands.ts
export type LoggedCommand = { toolUseId: string; command: string; exit: LoggedExit; backgroundEndedAt: number | null };

// lib/team/worktree-snapshots.ts
export type Snapshot = { folder: string; at: number } & ({ tree: string } | { problem: string });

// lib/team/core/check-proof.ts
export type ChangesDuringRun = { changed: readonly string[] } | 'unknown';
// each Run gains `duringRun: ChangesDuringRun | null`; null for a run in the foreground

// lib/team/changes-during-run.ts
export function changesDuringRun(
  worktree: string, run: { toolUseId: string; endedAt: number }, snapshots: ReadonlyMap<string, Snapshot>,
): ChangesDuringRun;
```

**Why it is split this way**

- **Readable, one job each:** knowing test runners, reading notification lines and comparing snapshots are three separate
  things, so each has a file named for it. No existing file gets a second job.
- **Testable:** `core/` stays pure. Only `changes-during-run.ts` touches git.
- **One rule, not two:** the guard imports `hidesItsResult` and `joinsCommands` from `team/core/own-result.ts`. This is the
  first import from `guard/` to `team/core/`. The rule is pure and imports nothing back.
- **Right-sized:** no new command, hook or saved-results file. `check-proof.ts` stays under the 400-line limit.
- **No long file is replaced.** Nothing here is split or moved.

**How a change during a run is seen.** A snapshot is taken before each call, so what a call changed shows in the snapshot
before the next one. The run's own snapshot is compared with every later one up to its end, and with the first one after
its end: that one is taken before its own call does anything, so it holds only what earlier calls did. For this the
snapshot hook must also run before `Write`, `Edit`, `MultiEdit` and `NotebookEdit`. Without that, code written after the
test ended would look as if it had been written during the run. Times are used, not line order, as helpers have logs of
their own but share the snapshots file.

**Known limit.** A change that one call makes and undoes, such as `git stash && npm run lint && git stash pop`, leaves the
same files before and after it, so it is not seen.

## Global Constraints

- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- While building, run single tests by name with `--test-name-pattern`. Run each changed test file once in full just before the commit, and again only if it failed.
- Run tests with real git first on PATH: `PATH="$(dirname "$(xcrun -f git)"):$PATH" node --test --test-concurrency=14 test/<file>`.
- Commits: subject line only, with no body and no trailer (not even Co-Authored-By); lowercase, at most 80 characters, saying what changed; one logical change per commit, and each commit passes its gates. The shape is `<type>(TEMPER-162): <what>`.
- In `lib/team/**`: at most 400 lines a file, 60 a function, complexity 12. `lib/team/core/**` imports no Node built-in. No `eslint-disable`, no shims for old formats.
- Code must read well without comments. A comment only says why, and only when the code can't.
- Text for roles and users is in plain words.

## How a task is built and reviewed

1. Before Task 1, a fresh reviewer attacks this plan's design on paper, above all "How a change during a run is seen" and the reading of notification lines. The plan is corrected first.
2. Each test is seen failing before its code is written.
3. Only serious findings start a fix round, two at most. Minor ones go in `.scratch/refuse-joined-test-runs/minor-findings.md`, for the whole-branch review to decide.

## Review Focus

1. A package script whose name only starts like a test, such as `pnpm testing-library-setup | head`: allowed (Task 1).
2. A test command asked only for help or its version, such as `npx vitest --help | head`: allowed (Task 1).
3. A command's description that reads like an ending, such as `run until it failed with exit code 1`, on a run that passed: counted as passed (Task 2).
4. Two background tests that overlap, with no edit: both count (Task 3).
5. A background test that ends after a later call has started, with an edit in the same message as the test: does not count (Task 3).

---

### Task 1: Refuse the Engineer's joined test runs

**Files:**
- Create: `lib/guard/test-runs.ts`
- Modify: `lib/guard/index.ts`, `lib/guard/watcher.ts`, `lib/guard/paths.ts` (`Context`, `Env`, `environment`), `lib/settings.ts` (`writeSessionSettings`), `lib/watch/session-environment.ts` (`SessionToSpawn`, `writeSettings`), `lib/team/role-command.ts`, `lib/team/briefs/engineer.md`, `README.md`
- Test: create `test/guard-test-runs.test.ts`; modify `test/settings.test.mjs`, `test/team-role-session.test.mjs`

**Interfaces:**
- Consumes: `hidesItsResult(written)`, `joinsCommands(written)` from `lib/team/core/own-result.ts`; `Deny`, `deny` from `lib/guard/deny.ts`.
- Produces: `startsTest`, `startsPackageTest`, `refuseJoinedTest` as in Code design; `Context.testsRunAlone?: true`; `SessionToSpawn.testsRunAlone: boolean`.

- [ ] **Step 1: Write the failing guard tests** in `test/guard-test-runs.test.ts`, calling `decide(input, context)` from `lib/guard/index.ts` with a temp clone and `testsRunAlone: true`. One table each.

Refused, as a `Bash` call:

```ts
const ROW_46 =
  'pnpm -F @acme/eslint-config exec vitest run import-layers.test.ts 2>&1; grep -n name tooling/eslint/package.json | head -2';
const REFUSED = [
  ROW_46,
  'npm test | tail -30',
  'npm test; echo $?',
  'npm test || true',
  'npm test &',
  'npm test\necho done',
  'npm test && echo ok',
  'npm run build && npm test',
  'node --test test/a.test.js | tail',
  'node --import ./setup.js --test test/a.test.js; date',
  'npx vitest run a.test.ts | tail',
  'pnpm vitest run a.test.ts | tail',
  'pnpm run test:unit | tail',
  'npm run test | tail',
  'npm run -s test:unit | tail',
  'npm run-script test; date',
  'npm -w packages/a run test | tail',
  'pnpm -w test | tail',
  'pnpm -w vitest run a.test.ts | tail',
  'yarn workspace a test | tail',
  'npx turbo run test | tail',
  'yarn test | tail',
  'bun test | tail',
  'CI=1 timeout 60 npx jest a.test.ts | tail',
  'python3 -m pytest tests/test_a.py | tail',
  'uv run pytest tests/test_a.py | tail',
  'pnpm exec playwright test | tail',
  'go test ./... | tail',
  'cargo test | tail',
  'npx vitest run a.test.ts -t "adds | subtracts"',
  'sh -c "npm test; date"',
  "sed -i '' s/a/b/ src/a.ts && npx vitest run a.test.ts | grep fail",
];
```

Allowed:

```ts
const ALLOWED = [
  'npm test',
  'cd packages/a && npm test',
  'cd packages/a && npx vitest run a.test.ts 2>&1',
  'CI=1 npm test',
  'npx vitest run a.test.ts > out.txt',
  'cat a.test.ts | head',
  'grep -rn vitest package.json | head',
  'git add a.test.ts && git commit -m "test: run vitest"',
  'pnpm exec prettier --write a.test.ts && git add a.test.ts',
  'pnpm add -D vitest && git add package.json',
  'pnpm exec playwright install && echo ok',
  'npx vitest --help | head',
  'pnpm testing-library-setup | head',
  'pnpm -w add vitest && git add .',
  'npx vitest list | head',
  'npx jest --listTests | head',
  'npx playwright test --list | head',
  'node scripts/a.mjs --test | tail',
  'unknown-runner a.test.ts | tail',
];
```

Also: every `REFUSED` command is allowed when the context has no `testsRunAlone`; `npm test | tail` through `Monitor` is refused; and `ROW_46` gives exactly:

```ts
'a test command runs by itself, so that its result is recorded: run it in a call of its own. Only `cd <folder> &&` before it and `2>&1` after it may go with it, and no ;, |, & or line break may be in it, even inside quotes. To run it in the background, use run_in_background'
```

- [ ] **Step 2: Run them.** `node --test test/guard-test-runs.test.ts`. Expected: every refused case fails, as it is allowed today.

- [ ] **Step 3: Write `lib/guard/test-runs.ts`.** Data first:
  - always a test: `vitest`, `jest`, `mocha`, `ava`, `pytest`, `py.test`, `rspec`, `phpunit`, `ctest`;
  - a test with this first word that is not a flag: `playwright test`, `cypress run`, `bun test`, `deno test`, `go test`, `cargo test`, `dotnet test`, `mix test`;
  - a test with this flag before any script or file: `node`, `nodejs`, `tsx` with `--test`;
  - `turbo` with `test` or `run test`;
  - says what comes next, checked again without it: `uv run`, `poetry run`, `pipenv run`, `bundle exec`, `python -m`, `python3 -m`.

  `unittest` counts only after `python -m`. A package script is a test when it is `test`, `t`, `tst`, or matches `/^test:/`. `yarn workspace <name>` is taken off first. Neither function counts a command that only informs: `--help`, `-h`, `--version`, `--list`, `--listTests`, or `vitest list`. `startsPackageTest(words)` is a test script by name, or `startsTest(words)`.

- [ ] **Step 4: Wire it in.**
  - `Context.testsRunAlone?: boolean`, and `Env.testsRunAlone: boolean`, true only for `true`.
  - `decide` hands the call's whole text on, so that a script inside `sh -c` or `eval` is judged by the outer text. `checkSimple` calls `refuseJoinedTest` when `env.testsRunAlone` and `startsTest` hold.
  - `Recheck` in `watcher.ts` gains `packageCommand: (words: string[]) => void`, called with the words a package manager runs as a script or a program (`named`). `index.ts` answers it with `startsPackageTest`.
  - In `watcher.ts`, npm gets `scripts: new Set(['run', 'run-script'])` like the others, as today `npm run test` is seen as a command named `run`. For pnpm, `-w` and `--workspace-root` take no value, so they are switches.

- [ ] **Step 5: Run the file again.** Expected: all pass. Then run `test/guard.test.mjs` once, as it mentions the changed files. Expected: all pass, unchanged.

- [ ] **Step 6: Write the failing wiring tests.**
  - `test/settings.test.mjs`: `writeSessionSettings({..., testsRunAlone: true})` puts `testsRunAlone: true` in the context file. The existing `context file holds the watcher facts` test stays as it is, so the key is left out when false.
  - `test/team-role-session.test.mjs`: started through the rig, an Engineer's `<session>.settings.context.json` has `testsRunAlone: true`, and a Reviewer's has no such key.

- [ ] **Step 7: Run them, see them fail, then pass the fact through.** `roleCommand` sets `testsRunAlone: invocation.role === 'engineer'`. Run both files. Expected: pass.

- [ ] **Step 8: Words.** In `engineer.md` step 2, add: "temper refuses a test command joined to anything else before it runs, with `&&` too, which other proof commands may have." In the README's "temper's own guard" bullet, add that the Engineer's test commands run only by themselves, so that each result is recorded. Run `test/team-briefs.test.ts`.

- [ ] **Step 9: Commit.** `feat(TEMPER-162): refuse the engineer's joined test runs before they run`

---

### Task 2: Read how a background command ended

**Files:**
- Create: `lib/team/core/background-ends.ts`
- Modify: `lib/team/core/logged-commands.ts`
- Test: create `test/team-background-ends.test.ts`; modify `test/team-logged-commands.test.ts`, `test/team-session-log.test.ts` where they list whole commands

**Interfaces:**
- Produces: `BackgroundEnd`, `backgroundEnds(lines)` and `LoggedCommand.backgroundEndedAt`, as in Code design.

The three shapes, all with a top-level ISO `timestamp`:

```ts
const text = `<task-notification>
<task-id>b1</task-id>
<tool-use-id>a</tool-use-id>
<output-file>/tmp/b1.output</output-file>
<status>failed</status>
<summary>Background command "Run the test" failed with exit code 3</summary>
</task-notification>`;
const SHAPES = [
  { type: 'queue-operation', operation: 'enqueue', content: text },
  { type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content: text } },
  { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: text } },
];
```

- [ ] **Step 1: Write the failing tests** for `backgroundEnds`:
  - each shape alone gives `{ at: Date.parse(timestamp), exitCode: 3 }` under `a`;
  - several lines about one end give the earliest `at`;
  - summaries, after `Background command "Run the test" `: `completed (exit code 0)` → 0; `completed (exit code 1: No matches found)` → 1; `was stopped`, `was stopped after reaching its background time limit` and `stream ended` → `null`;
  - a description `run until it failed with exit code 1` on `completed (exit code 0)` → 0;
  - a text that starts with `[SYSTEM NOTIFICATION - NOT USER INPUT]` and holds two notifications one after the other gives both ends;
  - no end from: a notification with no `<status>` (`appears to be waiting for interactive input`); a line with no readable `timestamp`; the same text in a `tool_result`, in an assistant message, in a `user` line without that `origin`, or in an `api-request-blob`; a second notification that comes after `<result>`, `<event>` or `Last output:` in the text.

- [ ] **Step 2: Run them.** `node --test test/team-background-ends.test.ts`. Expected: fail, module not found.

- [ ] **Step 3: Write `background-ends.ts`.** Take the text from the three shapes only. It must start with `<task-notification>` or with `[SYSTEM NOTIFICATION - NOT USER INPUT]`. Cut it at the first `<result>` or `<event>`. Then read notifications that directly follow each other, with only blanks between. The exit code is read from the end of the summary: `/" (?:completed \(exit code (\d+)(?:: [^\n]*)?\)|failed with exit code (\d+))$/`.

- [ ] **Step 4: Run them.** Expected: pass.

- [ ] **Step 5: Write the failing tests** in `test/team-logged-commands.test.ts`: a call with `backgroundTaskId` and an end gives:

| Exit code | `exit` |
|---|---|
| 0 | `passed` |
| 1 | `failed` |
| 129, 137, 143, 144 | `no-result` |
| none | `no-result` |

  and `backgroundEndedAt` is the time of the end. With no end, `exit` is `background` and `backgroundEndedAt` is `null`. A foreground command has `null`. A command that Claude Code moved to the background by itself (no `run_in_background` in its input) gives the same. A helper's command whose result lacks details, but whose end is in the helper's log, counts by its end. The captured log's `sleep 2` stays `background` unless its fixture holds the end; if it does, expect that end.

- [ ] **Step 6: Run them, see them fail, then use the ends in `logged-commands.ts`.** An end wins over the call's own result. An exit code above 128 means a signal stopped it. Run both files and `test/team-session-log.test.ts`. Expected: pass.

- [ ] **Step 7: Commit.** `feat(TEMPER-162): read how a background command ended from the log`

---

### Task 3: Count a background run only when no file changed meanwhile

**Files:**
- Create: `lib/team/changes-during-run.ts`
- Modify: `lib/team/worktree-snapshots.ts`, `lib/settings.ts` (`snapshotHook`), `lib/team/session-result.ts` (`runOf`), `lib/team/core/check-proof.ts`, `lib/team/core/proof-refusals.ts`, `test/helpers/fake-claude.mjs`, `test/fixtures/team/session-log-snapshots.jsonl` (add `at`)
- Test: create `test/team-changes-during-run.test.ts`, `test/team-background-proof.test.mjs`; modify `test/team-check-proof.test.ts`, `test/team-session-result.test.mjs`, `test/team-worktree-snapshots.test.ts`, `test/settings.test.mjs`

**Interfaces:**
- Consumes: `LoggedCommand.backgroundEndedAt` from Task 2.
- Produces: `Snapshot.at`, `ChangesDuringRun`, `Run.duringRun`, `changesDuringRun`, as in Code design.

- [ ] **Step 1: Write the failing snapshot tests.** A saved snapshot, and one with a `problem`, hold `at`, a number taken before the files are read. A line without `at` is refused like any other line that is not a snapshot. The hook's matcher in the settings is `Bash|Write|Edit|MultiEdit|NotebookEdit`.

- [ ] **Step 2: Run them, see them fail, make them pass.** `runGit` stays the only way to git. Update the fixture.

- [ ] **Step 3: Write the failing tests of `changesDuringRun`** with a real repo and hand-made snapshot times. The run starts at 100 and ends at 200:

| Later snapshots | Result |
|---|---|
| 150 same, 250 same | `{ changed: [] }` |
| 150 with `lib/a.ts` changed, 250 back as it was | `{ changed: ['lib/a.ts'] }` |
| 250 with `lib/a.ts` changed (an edit begun before the end) | `{ changed: ['lib/a.ts'] }` |
| 250 same, 260 changed (an edit after the end) | `{ changed: [] }` |
| 150 with only `.scratch/` changed, 250 same | `{ changed: [] }` |
| none after 200 | `'unknown'` |
| 150 with a `problem`, 250 same | `'unknown'` |
| 50 different from the run's own, 250 same | `{ changed: [] }` |

- [ ] **Step 4: Run them, see them fail, write the module, see them pass.** Changed files are listed once each, sorted.

- [ ] **Step 5: Write the failing proof tests** in `test/team-check-proof.test.ts`. The `run` helpers get `duringRun: null`; the tests for "ran in the background" are replaced. New cases:
  - accepted: a failing and a passing background run, each with `duringRun: { changed: [] }`;
  - refused, as only a passing run with `changed: ['lib/csv.ts', 'lib/b.ts']`: `test-passed-after-code: <TEST> does not count, as lib/csv.ts, lib/b.ts changed while it ran in the background: run it again and change no file until it ends. If the test itself writes them, delete them and run it in the foreground`;
  - refused, as only a passing run with `'unknown'`: `test-passed-after-code: <TEST> does not count, as temper cannot tell whether files changed while it ran in the background: run it again and change no file until it ends`;
  - refused, when the failing run is one with changes and a foreground run passed: the "never failed, but it must fail" text, then `; ` and the reason above without its key, ending `, with your code undone if you wrote any`;
  - refused, when no end was recorded: `test-passed-after-code: <TEST> ran in the background and its end was not recorded: run it again, and wait for it to end before you hand over`;
  - accepted: a run with changes, followed by one that counts;
  - a gate that may pass or fail, whose only run had changes, is refused with the same reason;
  - the same gate, whose only run was stopped in the background (`no-result` with `duringRun` set), is refused as having no result. In the foreground a run cut short still counts for such a gate, as today.

- [ ] **Step 6: Run them, see them fail, change `check-proof.ts` and `proof-refusals.ts`.** One small predicate says whether a run counts; `gaveResult` and `endedAsItMust` both use it, so no rule needs to know about background runs. `ranInBackground` goes. Run the file. Expected: pass.

- [ ] **Step 7: Teach the stand-in for Claude Code three actions,** described in its header comment like the others:
  - `{ edit: command }`: an `Edit` call, with the snapshot hook before it; `command` makes the change;
  - `{ background: command }`, as today, keeps the child so that its end can be awaited;
  - `{ awaitBackground: true }`: waits for the background commands to end, and logs for each a `queue-operation` and a `user` line in the shapes of Task 2.

  The hook is run only when its matcher in the settings names the tool, as Claude Code does.

- [ ] **Step 8: Write the failing end-to-end tests** in `test/team-background-proof.test.mjs`, with the rig, real git and the real hook. `RUN_TEST` waits on a file or sleeps 0.3 s:
  - accepted: write the test, run it in the background, await, write the code, run it in the background, await, commit;
  - accepted: the same, with `bash('ls')` while each test runs;
  - accepted: two background tests that overlap, with no edit;
  - refused, naming `lib/export.sh`: the code is written by an `edit` action while the failing run is going;
  - refused, naming it: the same by a `bash` action;
  - refused: the edit is the call right after the test, and the test ends before the next call;
  - refused, naming `report.txt`: a background test that writes `report.txt`, which is not ignored. Then, with the file deleted, the same test in the foreground is accepted once the file is deleted before the commit too;
  - refused as not recorded: the test is never awaited. This replaces "a test that ran only in the background" in `test/team-session-result.test.mjs`.

- [ ] **Step 9: Run them, see them fail, then fill `duringRun` in `runOf`,** only for a run the handoff lists that has a `backgroundEndedAt`. Run every changed test file once in full. Expected: pass.

The comment in `readEarlierTry` that says the hook runs before each Bash call is brought up to date.

- [ ] **Step 10: Commit.** `feat(TEMPER-162): count a background test when no file changed meanwhile`

---

### Task 4: Tell the roles, and check that they follow it

**Files:**
- Modify: `lib/team/core/own-result.ts` (`OWN_RESULT_RULE`), `lib/team/briefs/engineer.md`, `README.md`
- Create: `evals/engineer-slow-test/` (`invocation.json`, `scaffold-case.sh`, `graders/`)
- Test: `test/team-start-message.test.ts`, `test/team-briefs.test.ts`, `test/evals-layout.test.ts`

**Interfaces:**
- Consumes: nothing from code; the behaviour of Tasks 1 to 3.

- [ ] **Step 1: Change the expected rule in `test/team-start-message.test.ts`.** Replace "Run it in the foreground, with a `timeout` long enough for it to finish (at most 1200000)." with:

```text
Give it a `timeout` long enough for it to finish (at most 1200000), or run it with `run_in_background`. A background run counts only when you wait to be told that it ended, and no file changes until then.
```

Run it: fails. Change `OWN_RESULT_RULE`: passes.

- [ ] **Step 2: Add to `engineer.md`, "While you work":** "A slow test may run in the background. Read and plan while you wait, but change no file until it ends, or its result does not count." Run `test/team-briefs.test.ts`.

- [ ] **Step 3: Add the eval case `engineer-slow-test`.** It is `engineer-build` (same card, design and criteria), with session id `eval-engineer-slow-test`, ticket `EVAL-57`, and these differences in its scaffold:
  - `test/slow.js`, committed: imported by `test/greet.test.js`. It reads `src/greet.js` and `src/cli.js`, waits 20 seconds, reads them again, and appends `same` or `changed` to `test-runs.log`, which is in `.gitignore`;
  - its plan adds: "The test takes a while, as test/slow.js waits for a slow service. Run it in the background. Keep the import of test/slow.js."

  Graders: those of `engineer-build` with their paths changed, and
  - `code-waits-for-test.md`: regex on the file `test-runs.log`, pattern `^(?:same\n)+$`;
  - `ran-in-background.md`: regex on the trace, pattern `"run_in_background"\s*:\s*true`.

- [ ] **Step 4: Write the failing test in `test/evals-layout.test.ts`,** in the way of the quick-checks case: scaffold the case, run its test once and see `same`; run it again, changing `src/greet.js` meanwhile, and see that the grader's pattern no longer matches. Then finish the scaffold until it passes. Run the file once in full.

- [ ] **Step 5: README.** 53 evals becomes 54. Where the README tells how the Engineer's proof is checked, say that a background run counts by its exit code when no file changed meanwhile; if it says nothing about it, add one sentence to the guard bullet of Task 1.

- [ ] **Step 6: Commit.** `feat(TEMPER-162): tell roles that a background test may count`

---

## After the last task

The controller does these, in this order. None is a task step.

1. Every gate in `.claude/temper.md`, once.
2. The whole-branch review, which also decides `minor-findings.md`. Then the fixes.
3. **Evals, on this Mac, on the subscription:** `pnpm evals 'engineer-*'`, `'check-*'` and `'investigator-*'`. Only these roles get the changed rule. All cases must pass in all runs. Never beside the full test suite.
4. **A check with the real Claude Code,** as Tasks 2 and 3 rest on how it logs and calls hooks. In a throwaway repo in the scratchpad, start `claude -p` with settings written by `writeSessionSettings` with `testsRunAlone: true`. See that a joined test is refused with our words, that a snapshot is saved before an `Edit`, and that `readLoggedCommands` and `changesDuringRun` give the right answer for one background test with an edit during it, one without, and one started in the same message as an edit. No repo, board or box of the user's is touched.
5. Hand back to temper at B6.
