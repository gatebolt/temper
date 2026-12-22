# Role session Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Start any of the nine roles as its own Claude session, watch it, measure its context, read its handoff and check it against what really happened.

**Architecture:** A thin shell in `lib/team/` does the I/O (process, git, files) and hands plain data to pure checks in `lib/team/core/`. Before each Bash command a hook saves the state of the worktree as a git tree, so "what had changed when this test ran" is a comparison of two trees. Nothing calls this yet; slice 6 does.

**Tech Stack:** TypeScript run by Node 26, git, Claude Code's stream-json output and hooks, `node:test`.

**Spec:** `.scratch/role-session/spec.md` (decisions: `.scratch/role-session/decisions.md`)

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

The live test on snrdev-temper-01 comes after the final review and before the pull
request, and only once the user has said yes to starting it.

## Code design

```
   (slice 6 calls these)
        │ start                                │ read the result
        ▼                                      ▼
  role-session.ts                       session-result.ts
   │      │                              │  │  │  │
   │      └► role-command.ts             │  │  │  └► card-branch.ts            git: handoff, changed files
   │             │                       │  │  └► session-log.ts               opens Claude's log files
   │             └► watch/session-       │  └► worktree-snapshots.ts           trees saved by the hook
   │                environment.ts       │              ▲
   ├► lib/session.ts (process)           │        bin/temper-worktree-snapshot (hook)
   │                                     │
 ══╪═════════════════════════════════════╪═══ lib/team/core: pure, no programs, no files ═══
   ▼                                     ▼
  session-output.ts ─► context-size.ts  check-proof.ts ─► conclusive-run.ts
                                        logged-commands.ts  (called by session-log.ts)
```

Arrows point one way and there are no cycles. Starting and checking share only the snapshots' location and the types.

| File | Its one job | ~lines |
|---|---|---|
| `lib/team/role-session.ts` | start a role, poll it, stop it, clean up after it | 130 |
| `lib/team/role-command.ts` | the command line, environment and settings of a role session | 90 |
| `lib/team/core/session-output.ts` | what Claude prints → activity, usage, context, how it ended | 100 |
| `lib/team/session-result.ts` | an ended session → accepted, refused or broken tool | 90 |
| `lib/team/card-branch.ts` | read the committed handoff and the changed files from git | 60 |
| `lib/team/session-log.ts` | open a session's log files, helper agents' included | 40 |
| `lib/team/core/logged-commands.ts` | the text of a log → commands run and skills loaded | 80 |
| `lib/team/worktree-snapshots.ts` | save and compare the worktree's state per command | 70 |
| `lib/bin/temper-worktree-snapshot.ts`, `bin/temper-worktree-snapshot` | the hook's entry | 20 |
| `lib/team/core/context-size.ts` | peak context and compactions | 40 |
| `lib/team/core/conclusive-run.ts` | whether a run is the written command, with a conclusive result | 60 |
| `lib/team/core/check-proof.ts` | check a handoff's proof against the runs | 130 |
| `lib/watch/session-environment.ts` | wrappers, git hooks, git config and flags both kinds of session need: moved out of `card-spawn.ts` | 80 (moved) |
| `lib/guard/*`, `lib/settings.ts` (change) | `boardAccess`; the snapshot hook | +25 |
| `lib/team/core/plan.ts`, `types.ts`, `rules*.ts`, briefs (change) | the `Tests:` line; the Engineer's handoff path for the Reviewer | +30 |

**Contracts**
- `startRole(context, order): Promise<RoleSession>`; `poll()` never waits; `stop()` ends everything the session started.
- `SessionEnded.process` has the fields slice 4's `sessionEnd(end: ProcessEnd)` takes. When slice 4 is merged, the type is imported from it.
- `readSessionResult(...)`: `{ kind: 'accepted', handoff } | { kind: 'refused', refused } | { kind: 'broken-tool', reason }`. Slice 4 takes the first two as they are; slice 6 sends the third down path A.
- The snapshots: `<state>/cards/<session>.snapshots.jsonl`, one `{ toolUseId, tree }` a line.
- Handoffs, notes and start messages go only through `readHandoff`, `noteText` and `startMessage`.

**Why this split, against TEMPER-98 §10**
- *Readable:* each file name says its job; the checks read as a list of rules.
- *One job:* no file over ~130 lines. Starting a session and judging it never share a file.
- *Testable:* every rule is a pure function over plain data. The shell is tested whole, with a fake `claude`.
- *Predictable:* three possible results, each explicit. No text of a command is read to guess what it changed.
- *Separation:* the checks do not know Claude's log format, git or the hook. A change in Claude's log touches `core/logged-commands.ts` and `core/session-output.ts` only.
- *Resilience:* cleaning up never hides the first error; a missing log is never blamed on a role.
- *Right-sized:* no runner interface and no classes; one kind of agent exists.

**Old code:** `card-spawn.ts` loses what moves to `session-environment.ts` and imports it. Slice 6 deletes `card-spawn.ts`.

## Global Constraints

- `lib/team/core/**` imports no Node built-in and none of board, kaneo, session, safe-git, githost. ESLint enforces it.
- Caps in `lib/team/**` and `lib/watch/**`: 400 lines a file, 60 a function, complexity 12. No eslint-disable, no re-export shims, no `any`, no non-null assertions, nothing added to `eslint-suppressions.json`.
- Code reads without comments. A comment only gives a reason the code cannot. Names say what things are and do.
- Pure logic lives in `lib/team/core/`; only code that runs a program or reads a file stays outside it (user, at the start line).
- A snapshot changes nothing a role sees in git: not its index, branches, refs, stash or log. It uses its own index file and makes no ref.
- Never parse handoff, note or start-message text outside `lib/team/core`. Take key names from the core's constants, never type them.
- `.scratch/` is never counted as a changed file.
- Every refusal names the key, the command or file, what was found and what to do.
- All git goes through `lib/safe-git.ts`. Tests use `test/helpers/hermetic.mjs` and `tempDir`.
- Node 26: `eval "$(fnm env)" && fnm use 26`. Test files are `test/team-*.test.ts` or `.mjs`.
- Commits: `feat(TEMPER-108): <lowercase what>`, subject only, at most 80 characters, no body, no trailer. A move-only commit is `refactor(TEMPER-108): …`.
- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.

## Review Focus

1. Claude prints two `result` events (a background command finished later): the session is still running until its process exits, and the last result counts. (Task 3)
2. The test passes, a formatter in a commit hook then changes the file: refused, naming the file. (Task 7)
3. Two sessions run in one worktree at once (an Investigator beside an Engineer): each has its own settings, snapshots, note and scratch folder, and ending one leaves the other's alone. (Task 5)
4. A role runs its test from a subfolder or after `cd`: the snapshot is still of the whole worktree. (Task 4)
5. A log line cut off mid-write by a crash: that line is skipped and the rest is read; a log with no readable line is a broken tool. (Task 6)

---

### Task 1: Share what every session's environment needs

**Files:**
- Create: `lib/watch/session-environment.ts`
- Modify: `lib/watch/card-spawn.ts`
- Test: `test/watch-session-env.test.mjs` (unchanged, must stay green)

**Interfaces — Produces** (moved, bodies unchanged except that `claudeArgs` takes the session id):
```ts
export function writeWrappers(o: Options): string;
export function writeHooks(o: Options): string;
export function writeCardGitConfig(o: Options): string;
export function claudeArgs(prompt: string, sessionId: string, settingsPath: string): string[];
```

- [ ] **Step 1:** Run `node --test test/watch-session-env.test.mjs` → PASS (the baseline).
- [ ] **Step 2:** Move the four functions; `card-spawn.ts` imports them. No re-export.
- [ ] **Step 3:** Run it again → PASS, with the test file unchanged.
- [ ] **Step 4: Commit** `refactor(TEMPER-108): share the session environment both kinds need`.

### Task 2: Roles can read the board and never write to it

**Files:**
- Modify: `lib/guard/paths.ts` (`Context`, `Env`), `lib/guard/index.ts`, `lib/guard/board.ts`, `lib/settings.ts`, `lib/watch/card-spawn.ts`
- Test: `test/guard.test.mjs`, `test/settings.test.mjs`, `test/watch-session-env.test.mjs`, `test/package.test.ts`

**Interfaces — Produces:**
```ts
export type BoardAccess = 'read' | 'write';           // lib/guard/paths.ts; Context.boardAccess is required
// writeSessionSettings gains the required field boardAccess: BoardAccess
```
With `'read'`, only `card-get`, `card-comments` and `cards` are allowed (the three verbs in `shared.md`). Any other verb is denied with exactly: `Only temper changes the board. You can read cards, but not move, label or comment on them. Put what you want to say in your handoff.` `card-spawn.ts` passes `'write'`.

- [ ] **Step 1: Write the failing tests:** with `boardAccess: 'read'`, each of the three verbs is allowed; `card-move`, `card-comment`, `card-label`, `card-unlabel`, `card-create`, `card-link` and an unknown verb are denied with that text; `sh -c "temper-board card-move …"` is denied too. With `'write'`, `card-move` is allowed as today. A context with no `boardAccess`, or another value, is denied as `malformed guard context`.
- [ ] **Step 2:** `node --test test/guard.test.mjs` → FAIL.
- [ ] **Step 3: Implement.** An allow list, not a deny list, so a verb added later is closed to roles.
- [ ] **Step 4:** Run the four test files → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-108): let a session's guard make the board read-only`.

### Task 3: What a session prints, and how full its context is

**Files:**
- Create: `lib/team/core/context-size.ts`, `lib/team/core/session-output.ts`
- Test: `test/team-context-size.test.ts`, `test/team-session-output.test.ts`, `test/fixtures/team/stream-two-results.jsonl`

**Interfaces — Produces:**
```ts
// core/context-size.ts
export type ContextSize = { peakTokens: number; windowTokens: number | null; compactions: readonly { tokensBefore: number }[] };
export const NO_CONTEXT: ContextSize;
export function withPrompt(size: ContextSize, tokens: number): ContextSize;
export function withCompaction(size: ContextSize, tokensBefore: number): ContextSize;   // the peak is at least tokensBefore
export function withWindow(size: ContextSize, tokens: number): ContextSize;
// core/session-output.ts
export type ProcessEnd = { stoppedByWatcher: boolean; resultIsError: boolean | null; errorText: string;
  apiError: string | null; apiStatus: number | null; rateLimit: { status: string; resetsAt: number | null; errorCode: string | null } | null };
export type OutputReader = { line(text: string): { activity: boolean };
  context(): ContextSize; usage(): Usage | null; versions(): Versions | null;
  end(of: { stoppedByWatcher: boolean; lastErrorLine: string | null }): ProcessEnd };
export function readOutput(): OutputReader;
```
Sources, all documented: a prompt is `input_tokens + cache_read_input_tokens + cache_creation_input_tokens` of an `assistant` event whose `parent_tool_use_id` is null; the window is `modelUsage[<the main model>].contextWindow` in a `result`, the main model being the `init` event's `model`; a compaction is `system`/`compact_boundary` with `compact_metadata.pre_tokens`; `rate_limit_event.rate_limit_info`; an `assistant` event's `error`; a `result`'s `is_error` and `api_error_status`. Usage and versions come from `parseStreamLine` in `lib/relay.ts`.

- [ ] **Step 1: Write the failing tests:** prompts of 30,000 then 61,000 then 40,000 give a peak of 61,000; a compaction with `pre_tokens` 190,000 is recorded and lifts the peak to 190,000, both before and after the result; a helper agent's 150,000 prompt does not count; with no result the window is null; a `result` naming two models takes the main one's window; two results: the last one's error state counts; no result: `resultIsError` is null; a line that is not JSON is no activity and becomes `errorText` when nothing better exists; the fixture (the real stream from the grill's probe, with paths and ids replaced) gives a peak of 32,176 and a window of 1,000,000.
- [ ] **Step 2:** `node --test test/team-context-size.test.ts test/team-session-output.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run them → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-108): read a session's output and measure its context`.

### Task 4: Snapshot the worktree before each command

**Files:**
- Create: `lib/team/worktree-snapshots.ts`, `lib/bin/temper-worktree-snapshot.ts`, `bin/temper-worktree-snapshot`
- Modify: `lib/settings.ts` (`writeSessionSettings` gains `snapshots?: { worktree: string; file: string }`; when given, a second `Bash` PreToolUse hook)
- Test: `test/team-worktree-snapshots.test.ts`, `test/settings.test.mjs`, `test/package.test.ts`

**Interfaces — Produces:**
```ts
export function worktreeTree(worktree: string): string;                       // a git tree id
export function appendSnapshot(file: string, entry: { toolUseId: string; tree: string }): void;
export function readSnapshots(file: string): Map<string, string> | { unreadable: string };
export function filesBetween(worktree: string, from: string, to: string): string[];   // without .scratch/
```
`worktreeTree` copies the index to a temporary file, then runs `git add -A` and `git write-tree` with `GIT_INDEX_FILE` naming the copy, so the role's own index is untouched. `write-tree` makes no commit, ref or log entry; the tree is an unnamed object git clears up later. The hook takes `--worktree` and `--file`, reads `tool_use_id` from its input, and always exits 0: a failure to record leaves no entry, which Task 8 reports as a broken tool. It is not `onFailure: 'block'`.

- [ ] **Step 1: Write the failing tests** in a real repo: a new, an edited, a deleted and a script-written file each show in `filesBetween(start, tree)`; an ignored file and `.scratch/x` do not; `git status` is the same before and after; a commit of the same content gives no difference; **a snapshot run between a role's `git add` of one file (with another file changed and not added) and its `git commit` leaves the commit with the same tree id as the same steps without a snapshot;** the index file's bytes, `git for-each-ref`, `git stash list`, `git reflog` and `git log --all` are the same before and after; the hook run with its cwd in a subfolder, and outside the worktree, records the same tree; the hook with a broken `--worktree` exits 0 and writes no entry; with no `snapshots`, the settings are as today.
- [ ] **Step 2:** `node --test test/team-worktree-snapshots.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the three test files → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-108): snapshot the worktree before each command`.

### Task 5: Start a role session, poll it and stop it

**Files:**
- Create: `lib/team/role-command.ts`, `lib/team/role-session.ts`
- Modify: `test/helpers/fake-claude.mjs`
- Test: `test/team-role-session.test.mjs`

**Interfaces:**
- Consumes: Tasks 1–4; `startSession` (`lib/session.ts`), `startMessage`, `noteText`, `handoffName`.
- Produces:
```ts
export type RoleOrder = { invocation: Invocation; model: Model; cardId: string; worktree: string; startCommit: string };
export type RoleContext = { options: CycleOptions; safetyNetDir: string; clone: string; projectId: string };
export type SessionEnded = { state: 'ended'; process: ProcessEnd; exit: SessionExit; usage: Usage | null; versions: Versions | null;
  context: ContextSize; keys: KeyRecord[]; startedAt: number; endedAt: number };
export type SessionPoll = { state: 'running'; lastActivityAt: number; context: ContextSize } | SessionEnded;
export type RoleSession = { readonly order: RoleOrder; poll(): SessionPoll; stop(): Promise<void> };
export function startRole(context: RoleContext, order: RoleOrder): Promise<RoleSession>;
export function sessionFiles(options: Pick<Options, 'paths'>, sessionId: string): { settings: string; pid: string; stderr: string; snapshots: string };
export function notePathFor(invocation: Pick<Invocation, 'slug' | 'task' | 'role' | 'round' | 'sessionId'>): string;  // .scratch/<slug>/notes/<handoffName>
```
`SessionExit` is exported from `lib/session.ts`. The model flag is the model's name in lower case. The cwd is the worktree. Every per-session file is named by session id. `TMPDIR` is a `mkdtemp` folder `temper-<session>-…` under `os.tmpdir()`. The note is written before the start when `notePath` is not null. When the process has gone: reap what it left, end the key, delete the note and the folder, then say `ended`. Usage falls back to `transcriptUsage` when no result came. Logs are redacted with `options.secrets`.

The fake `claude` gains the actions `{ compact: preTokens }`, `{ prompt: tokens }`, `{ handoff: text, commit: boolean }`, `{ bash: command }` (runs the settings' hooks as Claude does, then logs the call and its result in the real log shape), `{ skill: name }`, `{ noLog: true }` and `{ unreadableLog: true }`; it finds its session by `--session-id` when the prompt is not `/temper:card`.

- [ ] **Step 1: Write the failing tests:** `startRole` returns while the fake sleeps, and `poll` says running; the prompt is `startMessage`'s text and the flags are today's plus `--model sonnet`; `TMPDIR` exists, is empty and is this session's own, and is gone after a normal end, a crash and a stop; the note is there when the session starts and gone after; a compaction shows in `poll` while running and at the end; two results: running until the exit; a crash gives `resultIsError: null` and its exit code; `stop` ends a hung session and its child; a spawn that fails (`claude` not found) rejects with its own error and leaves no key, note, folder or pid file, even when ending the key fails too; two sessions in one worktree share no file, and ending one leaves the other's `TMPDIR`; a secret on stderr is redacted.
- [ ] **Step 2:** `node --test test/team-role-session.test.mjs` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run it and the test files that use the fake `claude` by name → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-108): start a role session, poll it and stop it`.

### Task 6: Read the session's log

**Files:**
- Create: `lib/team/core/logged-commands.ts`, `lib/team/session-log.ts`
- Modify: `lib/transcripts.ts` (export `subagentFiles`)
- Test: `test/team-logged-commands.test.ts`, `test/team-session-log.test.ts`, `test/fixtures/team/session-log.jsonl`

**Interfaces — Produces:**
```ts
// core/logged-commands.ts
export type LoggedExit = 'passed' | 'failed' | 'background' | 'no-result';
export type LoggedCommand = { toolUseId: string; command: string; exit: LoggedExit };
export type SessionLog = { commands: LoggedCommand[]; skills: string[] };
export function readLoggedCommands(log: { session: string; helpers: readonly string[] }): SessionLog | { unreadable: string };  // the files' texts
// session-log.ts
export function readSessionLog(home: string, sessionId: string, env: NodeJS.ProcessEnv): SessionLog | { unreadable: string };
```
`failed` is an error result starting `Exit code <n>`, or one whose `toolUseResult.exitMeaning` is set (a search with no match). `background` has a `backgroundTaskId`. An error of any other kind (denied by the guard, timed out) and a call with no result are `no-result`. A skill counts only when its call succeeded. Helper agents' runs are included, their skills are not.

- [ ] **Step 1: Write the failing tests** on the real log from the grill's probe (paths and ids replaced): `node -e "process.exit(1)"` failed; the same piped to `tail` passed; the background one is `background`; `grep -n nothing-here a.js` failed; plus built cases: a guard denial is `no-result`; a helper agent's run is there; a failed `Skill` call is not a loaded skill; a cut-off last line is skipped; a missing file, a folder in its place and a file with no readable line are each `unreadable` with their own reason.
- [ ] **Step 2:** `node --test test/team-logged-commands.test.ts test/team-session-log.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run them and `test/transcripts.test.mjs` → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-108): read what a session ran from its log`.

### Task 7: Check a handoff's proof

**Files:**
- Create: `lib/team/core/conclusive-run.ts`, `lib/team/core/check-proof.ts`
- Modify: `lib/team/core/roles/engineer.ts` (export both test keys), `roles/check.ts` and `roles/investigator.ts` (export `GATES`, `REPRODUCE`)
- Test: `test/team-conclusive-run.test.ts`, `test/team-check-proof.test.ts`

**Interfaces — Produces:**
```ts
// conclusive-run.ts
export type RunMatch = 'conclusive' | 'other-command' | { inconclusive: string };  // the reason, for the refusal
export function matchRun(written: string, logged: string): RunMatch;
// check-proof.ts
export type Run = { command: string; exit: LoggedExit; changedBefore: readonly string[]; changedAfter: readonly string[] };
export type Evidence = { runs: readonly Run[]; skills: readonly string[]; testFiles: readonly string[]; cardType: CardType };
export function proofProblem(handoff: DoneHandoff | StuckHandoff, evidence: Evidence): string | null;
```
`changedBefore`: files that differ from the round's start when the command ran. `changedAfter`: files that differ between then and the commit. `LoggedExit` comes from `logged-commands.ts`.

`matchRun`: whitespace runs are equal to one space. Before the command only `cd <word> &&` and `NAME=value` may stand; after it only `2>&1`. A longer word (`a.test.tsx` for `a.test.ts`) is another command. Reasons, exactly: `"| tail -5" hides whether it passed or failed`; `"; echo done" ran after it, so its result was replaced`; `"|| true" makes a failure look like a pass`; `"<before>" ran before it, so a failure may not be its own`. A background run's reason is `it ran in the background, so its result was never recorded`.

Rules, in order, the first problem returned:
1. a skill in `ROLE_SPECS[role].skills` that is not loaded: `the skill <name> was not loaded`;
2. each proof command has a conclusive run whose exit fits its `mustExit`; else the best reason: inconclusive, wrong result, or `is not in the session's log`;
3. each test-failed-before-code command: such a run with one of `testFiles` that it names in `changedBefore`;
4. at least one of those runs has nothing in `changedBefore` outside `testFiles`: else `<file> had already changed when <test> first failed. Write the test and run it before changing <file>`;
5. each test-passed-after-code and gate command: a fitting run with empty `changedAfter`: else `<file> changed after <command> last passed. Run it again, then commit`;
6. a chore: each test command also passed with empty `changedBefore`: else `run <command> before the first change too`;
7. a stuck handoff: only that its command is in the log, any exit.

- [ ] **Step 1: Write the failing tests:** a table for `matchRun` with every shape above, `test && echo ok` and a newline between commands; for `proofProblem`, one passing and one failing case per rule, each asserting the whole text; a second behaviour's failing test after the first one's code passes rule 4; a later red run does not excuse an early code change; the same test run twice, with an edit between, passes on the second; a formatter's change after the pass is refused by name; a Check with a blocking verdict may list a failing gate; for every role in `ROLE_SPECS`, each example handoff with runs built to match it has no problem.
- [ ] **Step 2:** `node --test test/team-conclusive-run.test.ts test/team-check-proof.test.ts` → FAIL.
- [ ] **Step 3: Implement.** One small function per rule, in a list.
- [ ] **Step 4:** Run them and `test/team-roles-*.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-108): check a handoff's proof against what ran`.

### Task 8: From an ended session to its result

**Files:**
- Create: `lib/team/card-branch.ts`, `lib/team/session-result.ts`
- Test: `test/team-session-result.test.mjs`

**Interfaces:**
- Consumes: Tasks 4–7, `readHandoff`.
- Produces:
```ts
// card-branch.ts
export function committedHandoff(worktree: string, path: string): { text: string } | Refusal;
export function changedFiles(worktree: string, range: string): string[];                    // without .scratch/
// session-result.ts
export type SessionResult = { kind: 'accepted'; handoff: Handoff } | { kind: 'refused'; refused: string } | { kind: 'broken-tool'; reason: string };
export type CardKnowledge = Pick<HandoffFacts, 'criteria' | 'designFiles'> & { testFiles: readonly string[]; earlierSessionIds: readonly string[] };
export function readSessionResult(options: Pick<Options, 'paths' | 'home' | 'env'>, order: RoleOrder, card: CardKnowledge): SessionResult;
```
`HandoffFacts` is filled in one function here. Changed files are of `reviewRange` for a Reviewer, else `<startCommit>..HEAD`. A question handoff needs no proof. Skills are read from this session only; runs also from `earlierSessionIds`, each with its own snapshots.

Refusals: `no handoff was written at <path>`; `the handoff at <path> is not committed`; then `readHandoff`'s own; then `proofProblem`'s. Broken tool: this session's log or snapshots file is missing or unreadable, or a run the proof needs has no snapshot. An earlier session's missing log is a broken tool only when the proof is otherwise not found.

- [ ] **Step 1: Write the failing tests,** each driving `startRole` with the fake `claude` to its end, then reading the result:
  - an Engineer who works test first is accepted;
  - code first through the edit tool, and through a script, is refused with the file named;
  - no handoff, an uncommitted one, one with no `done`, and an unknown key are four different refusals;
  - a crash after the work, then a second session that loads its skills and only writes the handoff, is accepted with the first in `earlierSessionIds`, and refused without it;
  - a good handoff with the log missing is a broken tool; with the log unreadable, likewise; with the snapshots file deleted, likewise;
  - an Investigator who commits code is refused; a Reviewer's changed files are the range's;
  - a refusal, put in slice 3's note, reaches the next session's note file word for word (once slice 4 is merged, as `Handoff refused:`).
- [ ] **Step 2:** `node --test test/team-session-result.test.mjs` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run it → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-108): turn an ended session into its result`.

### Task 9: The plan names the tests, and the Reviewer is given the handoff

Before this task the controller fetches. If slice 4 is in `origin/main`, merge it first and take its types: `ProcessEnd`, `restarts`, the renamed keys, the `Handoff refused:` note. If it is not, build on main's formats, and the later merge brings them in.

**Files:**
- Modify: `lib/team/core/plan.ts`, `types.ts`, `rules-beyond-keys.ts`, `lib/team/briefs/tech-lead.md`, `reviewer.md`, `scripts/eval-case.ts`, the Reviewer and Tech lead evals
- Test: `test/team-plan.test.ts`, `test/team-start-message.test.ts`, `test/team-briefs.test.ts`, `test/eval-scripts.test.ts`, `test/evals-layout.test.ts`

**Interfaces — Produces:** `PlanTask` gains `tests: string[]`. `PLAN_TASK_LINES` gains `'- Tests: <path>, <path>'` after `Files`. The Reviewer's `Invocation` gains `engineerHandoff: string`, null for every other role, beside `reviewRange`; its start message says ``The Engineer's handoff is at `<path>`.``

- [ ] **Step 1: Write the failing tests:** a task with no `- Tests:` line is refused; a test file missing from `Files:` is refused as `task 1: test/a.test.ts is under "- Tests:" but not "- Files:"`; markup and repeats are refused as for `Files:`; `- Tests: none` is read as an empty list, for a task with no tests to change; the Reviewer's start message holds the path, and no other role's does; the start message of every role names its handoff path, and its note path when it has a note.
- [ ] **Step 2:** `node --test test/team-plan.test.ts test/team-start-message.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Regenerate the eval prompts with `node scripts/eval-prompts.ts`.
- [ ] **Step 4:** Run the five test files → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-108): name a task's tests in the plan`.
