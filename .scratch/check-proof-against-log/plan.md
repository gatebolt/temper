# Check a role's report against what really happened: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a role session has ended, say whether its report is true: accepted, refused with the reason, no handoff, broken tool, or died.

**Architecture:** A hook saves the state of the worktree's files before each Bash command of a role session. After the end, temper reads the session's log, joins each command to its saved state by the command's id, and runs pure checks over the committed handoff. A Researcher's sources are checked against committed copies.

**Tech Stack:** TypeScript run by Node 26 with types stripped, `node:test`, git, Claude Code 2.1.353 hooks and logs. No new dependency.

**Spec:** `.scratch/check-proof-against-log/spec.md`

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

```
 role-command.ts ──► watch/session-environment.ts ──► lib/settings.ts     adds the hook, for roles only
                                                          │ runs before each Bash command
                                                          ▼
                                        bin/temper-worktree-snapshot
                                                          │
 session-result.ts   an ended session → one answer        ▼
   ├──► worktree-snapshots.ts    save, read and compare the files' state (git)
   ├──► session-log.ts           open the log and the helpers' logs ──► core/logged-commands.ts
   ├──► card-branch.ts           read committed files (git)
   ├──► core/handoff.ts          the 4.1 format, as today
   ├──► core/check-proof.ts ──► core/own-result.ts, core/proof-refusals.ts
   └──► core/sources.ts          is each quote in its copy?
```

Arrows point one way. Everything in `core/` is pure: no files, no git, no processes.

| File | Its one job | Added lines | Part |
|---|---|---|---|
| `lib/team/worktree-snapshots.ts` (new) | save, read and compare the state of the worktree's files | 85 | a |
| `bin/temper-worktree-snapshot`, `lib/bin/temper-worktree-snapshot.ts` (new) | the hook's entry | 16 | a |
| `lib/settings.ts`, `lib/watch/session-environment.ts`, `card-spawn.ts`, `lib/team/role-command.ts` | give the hook to role sessions, not card sessions | 25 | a |
| `lib/team/core/logged-commands.ts` (new) | a log's text → commands with their endings, and skills | 80 | a |
| `lib/team/session-log.ts` (new), `lib/transcripts.ts` | open a session's log files | 22 | a |
| `lib/team/core/plan.ts` | the `- Tests:` line | 20 | a |
| `lib/team/core/types.ts`, `rules-beyond-keys.ts`, `scripts/eval-case.ts` | a Reviewer needs its range and the Engineer's handoff path | 27 | a |
| **4.3a total** | | **275** | |
| `lib/team/core/own-result.ts` (new) | whether a logged call shows the command's own result | 30 | b |
| `lib/team/core/proof.ts`, `rules.ts`, `roles/engineer.ts` | refuse a listed command that hides its result; tell every role the rule | 15 | b |
| `lib/team/core/check-proof.ts` (new) | the rules a report's proof must meet | 115 | b |
| `lib/team/core/proof-refusals.ts` (new) | the words of each refusal | 50 | b |
| `lib/team/card-branch.ts` (new) | read files and changes as committed | 30 | b |
| `lib/team/session-result.ts` (new) | an ended session → one answer | 95 | b |
| **4.3b total** | | **335** | |
| `lib/team/core/sources.ts` (new) | read a source line; find its quote in the copy | 60 | c |
| `lib/team/core/roles/researcher.ts`, `card-files.ts`, `rules-beyond-keys.ts` | the source format and where copies go | 25 | c |
| `lib/team/session-result.ts`, `card-branch.ts` | check the sources of a Researcher | 25 | c |
| **4.3c total** | | **110** | |
| **Total** | tests, briefs and eval files not counted | **about 720** | |

The groups a, b and c are parts of one pull request. Earlier slices came out 13% to 14% over their plans.

**The interface slice 4.4 uses**

```ts
type RoundFacts = {
  startCommit: string;
  earlierSessionIds: readonly string[];   // oldest first
  criteria: string[];
  designFiles: string[] | null;
  testFiles: readonly string[];           // the plan's `- Tests:` for this task
};
type SessionResult =
  | { kind: 'accepted'; handoff: Handoff }
  | { kind: 'refused'; refused: string }
  | { kind: 'no-handoff' }
  | { kind: 'broken-tool'; reason: string }
  | { kind: 'died' };                     // the ended session says how
readSessionResult(options, order: RoleOrder, ended: SessionEnded, round: RoundFacts): SessionResult
```

**Why this split**
- *Readable:* `session-result.ts` reads as the story of one check; each rule in `check-proof.ts` is a function named as a sentence.
- *One job:* no file over about 120 lines.
- *Testable:* each rule is plain data in and an answer out. git and logs are tested apart from the rules.
- *Separation:* a change in Claude Code's log touches `logged-commands.ts` only; a change in wording touches `proof-refusals.ts` only.
- *Right-sized:* the shell parser of the archive (316 lines) is gone, because a command must have run as written.

**Long files:** none is replaced. **Archived code:** a starting point for each new file; `conclusive-run`, `nested-commands`, `shell-commands` and `round-files` are not taken.

## Global Constraints

- Node 26: run every command as `fnm exec --using 26 <command>`.
- Code reads clearly without comments: names say what they do, existing conventions, nothing invented. No eslint-disable, no shims, no shortcuts, no optional settings kept for old callers. Any breach blocks.
- Archived code is on `origin/archive/TEMPER-108-role-session`. Check every line taken against the spec, and take only what the task needs.
- `lib/team/core` is pure: no `node:` imports, no git, no session or Kaneo imports.
- Each new test is seen failing before its code exists; the report quotes the failure.
- Commits: `feat(TEMPER-122): <what>` (or `test`, `docs`, `refactor`, `chore`), lowercase, at most 80 characters, no body, no trailer, no attribution.
- Run `pnpm typecheck` and `pnpm lint` before each commit.
- `.scratch/` never counts as a changed file.
- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task. (`pnpm typecheck` and `pnpm lint` before a commit are the one exception, as in slices 4.1 and 4.2: tests run with types stripped.)

## Review Focus

- A role that runs a command from a folder below the worktree (`cd packages/a && …`): its test file is still recognised. Task 6.
- Two Bash calls sent at the same time: both states are saved, neither overwrites the other. Task 1.
- A gate that leaves an untracked file behind, such as `coverage/`: the next honest gate is not refused for it. Task 6.
- A command the guard refused, listed as evidence by an Investigator who was asked to try it: accepted. Task 6.
- A quoted web page whose words are broken up by tags, `&amp;` or line ends in the saved HTML: the quote is found. Task 8.

---

### Task 1: Save the state of the files before each command

**Files:**
- Create: `lib/team/worktree-snapshots.ts`, `bin/temper-worktree-snapshot`, `lib/bin/temper-worktree-snapshot.ts`
- Modify: `lib/settings.ts`, `lib/watch/session-environment.ts`, `lib/watch/card-spawn.ts`, `lib/team/role-command.ts`
- Test: `test/team-worktree-snapshots.test.ts` (new), `test/settings.test.mjs`, `test/team-role-session.test.mjs`, `test/package.test.ts`

**Interfaces:**
- Produces:
  - `saveSnapshot({ worktree, file, toolUseId }: { worktree: string; file: string; toolUseId: string }): void`: appends one line `{"toolUseId","tree"}` to `file`
  - `readSnapshots(file: string): Map<string, string>` (tool-use id → tree id); empty when the file does not exist; throws on a line that is not a snapshot
  - `type FileChange = { file: string; status: 'A' | 'D' | 'M' | 'T' }`, `changesBetween(worktree: string, from: string, to: string): FileChange[]`, without `.scratch/`, renames shown as both names
  - `roleSessionFiles(options, sessionId).snapshots`: `<cards>/<sessionId>.snapshots.jsonl`
  - `buildSettings` and `writeSessionSettings` take a required `snapshots: { worktree: string; file: string } | null`; `SessionToSpawn` carries it; card sessions pass `null`

Approach: copy the worktree's own index to `<file>.<toolUseId>.index`, run `git add -A` and `git write-tree` with `GIT_INDEX_FILE` set to the copy and `GIT_OPTIONAL_LOCKS=0`, then delete the copy. Give the copy the original's modified time, in whole seconds, because git rereads a file only when it is as new as the index. Take that part from the archive with its reason. Leave out its handling of skip-worktree, assume-unchanged, nested repos and split indexes (out of scope in the spec). The hook's bin prints a failure to stderr and exits 1, which does not block the command.

- [ ] **Step 1: Write the failing tests** in `test/team-worktree-snapshots.test.ts`, in a real repo with a linked worktree (`hermeticGit`, `tempDir`):
  - `new, edited, deleted and script-written files show; ignored files and .scratch do not`
  - `a snapshot between git add and git commit leaves the commit, git status, the index file, refs, reflog and stash as they were`: compare each before and after, and the commit holds only the added file while another file stays edited
  - `an edit of the same size in the same second as the git add is seen`
  - `a file added with git add -f though it is ignored shows`
  - `a rename shows both names`, `a file name with spaces, quotes or é is given as it is`
  - `ten snapshots saved at the same time are all read back` (ten processes of the real bin at once)
  - `no snapshots file reads as no snapshots`, `a broken line throws`
- [ ] **Step 2: Run** `fnm exec --using 26 node --test test/team-worktree-snapshots.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the module and the bin.
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Write the failing wiring tests:**
  - `test/settings.test.mjs`: with `snapshots` set, `PreToolUse` has a third entry, matcher `Bash`, whose command names `temper-worktree-snapshot` with `--worktree` and `--file`, quoted for the shell; with `null` it has only the two it has today
  - `test/team-role-session.test.mjs`: a role's settings name the hook; feeding that command `{"tool_use_id":"toolu_1","tool_name":"Bash"}` on stdin saves a snapshot in the role's file; the file is still there after the session ends (a retry needs it)
  - `test/package.test.ts`: the built `bin/temper-worktree-snapshot` runs from `dist`
- [ ] **Step 6: Run them, see them fail, wire it, run them again.** Expected: PASS.
- [ ] **Step 7: Commit** `feat(TEMPER-122): save the state of the files before each command`

### Task 2: Read what a session's log says happened

**Files:**
- Create: `lib/team/core/logged-commands.ts`, `lib/team/session-log.ts`
- Modify: `lib/transcripts.ts` (export `subagentFiles`)
- Test: `test/team-logged-commands.test.ts`, `test/team-session-log.test.ts` (new), `test/fixtures/team/session-log.jsonl` and `session-log-snapshots.jsonl` (new)

**Interfaces:**
- Consumes: `readSnapshots` from Task 1
- Produces:
  - `type LoggedExit = 'passed' | 'failed' | 'background' | 'no-result'`
  - `type LoggedCommand = { toolUseId: string; command: string; folder: string; exit: LoggedExit }`
  - `type SessionLog = { commands: LoggedCommand[]; skills: string[] }`
  - `readLoggedCommands(log: { session: string; helpers: readonly string[] }): SessionLog`; throws `the session's log has no readable line` when that is so
  - `readSessionLog(home: string, sessionId: string, env: NodeJS.ProcessEnv): SessionLog`; throws `no log for session <id>` when there is none

Rules for an ending: an error result starting `Exit code <n>` is `failed`, except 137 and 143, which are `no-result` (killed). Any other error result, an interrupted one and a missing one are `no-result`. A result with `backgroundTaskId` is `background`. A result with `exitMeaning` is `failed`: Claude Code reports `grep` finding nothing that way. A result with no `toolUseResult` object is `no-result`, since nothing shows how it ended. `returnCodeInterpretation`, the older name, means the same as `exitMeaning`. Anything else is `passed`. Read only lines of type `assistant` and `user`: the log also holds copies of requests, `api-request-blob`. The first line for an id wins. Skills come from the session itself, not its helpers, and only when the call did not fail.

- [ ] **Step 1 (controller, before the task is handed out): capture the fixture** on snrdev-temper-01 with Claude Code 2.1.353 and Task 1's build: one small Sonnet session, started with the hook, that runs one command that passes, one that fails, one in the background, one failing test through `| tail -3`, one `grep` with no match, and loads one skill. Copy the log and the snapshots file, replace account ids and home paths, and search both for secrets.
- [ ] **Step 2: Write the failing tests:**
  - from the fixture: the exits are `passed`, `failed`, `background`, `passed` (the piped one), `failed`; the skill is listed; every Bash id in the log is a key of the snapshots file
  - by hand: a command killed with 137, an interrupted one, a guard refusal (`PreToolUse:Bash hook error: …`) and one with no result are `no-result`; a last line cut in half is left out; a helper's commands count and its skills do not; a skill call that failed does not count; an `api-request-blob` line that holds a result is ignored; an empty log throws
  - `readSessionLog`: no file throws, a folder in its place throws, a helper's log that cannot be read throws
- [ ] **Step 3: Run them.** Expected: FAIL, modules not found.
- [ ] **Step 4: Implement both.**
- [ ] **Step 5: Run them again.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(TEMPER-122): read a session's commands and skills from its log`

### Task 3: The plan names each task's tests

**Files:**
- Modify: `lib/team/core/plan.ts`, `lib/team/briefs/tech-lead.md`, `lib/team/briefs/engineer.md`, `evals/shared/scaffold-base.sh`, `evals/engineer-chore/scaffold-case.sh`, and the generated `evals/*/prompt.md` and `scaffold.sh` (`node scripts/eval-prompts.ts`)
- Test: `test/team-plan.test.ts`, `test/team-start-message.test.ts`

**Interfaces:**
- Produces: `PlanTask` gains `tests: string[]`; `readPlan(markdown, against)` where `against` gains `cardType: CardType`; `PLAN_TASK_LINES` gains `- Tests: <path>, <path>` after `- Files:`

Rules: the line is required. Every path in it is also under `- Files:`. `- Tests: none` gives `[]` and is allowed only when the card type is `chore`.

- [ ] **Step 1: Write the failing tests.** Exact refusals:
  - `task 1 has no "- Tests:" line`
  - `task 1: test/a.test.ts is under "- Tests:" but not under "- Files:"`
  - `task 1: only a chore's task may have "- Tests: none"`
  - a chore with `none` reads as `tests: []`; a good plan gives its tests; a repeated or marked-up path is refused as `Files` is today
  - the Tech lead's start message shows the new line; the example plan built from `PLAN_TASK_LINES` with real values is read by `readPlan`
- [ ] **Step 2: Run** `test/team-plan.test.ts` and `test/team-start-message.test.ts`. Expected: FAIL on the new tests.
- [ ] **Step 3: Implement.** Tech lead's brief: each task's test files go under `- Tests:`, every other file counts as code, and a chore with no tests says `none`. Engineer's brief: step 2 says the first failing run comes before the first edit to any file not under the task's `- Tests:`, and a test file the plan lacks is a question for the Tech lead.
- [ ] **Step 4: Update the eval plans, regenerate, run the tests again** and `test/eval-scripts.test.ts`, `test/evals-layout.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-122): name each task's test files in the plan`

### Task 4: A Reviewer is always given what to review

**Files:**
- Modify: `lib/team/core/types.ts`, `lib/team/core/rules-beyond-keys.ts`, `scripts/eval-case.ts`, every `evals/*/invocation.json`, `test/helpers/role-rig.mjs`
- Test: `test/team-start-message.test.ts`, `test/team-role-session.test.mjs`, `test/eval-scripts.test.ts`

**Interfaces:**
- Produces: `Invocation` is the common fields, with `NoteFile`, and with `ReviewInput`:

```ts
export type ReviewRange = `${string}..${string}`;
type ReviewInput =
  | { role: 'reviewer'; reviewRange: ReviewRange; engineerHandoff: string }
  | { role: Exclude<Role, 'reviewer'>; reviewRange: null; engineerHandoff: null };
```

- [ ] **Step 1: Write the failing tests:** the Reviewer's rules hold `` The Engineer's handoff is at `.scratch/export-csv/handoffs/1.engineer.r1.s6.md`. ``; no other role's start message has that sentence; the role-session test that checks every path in a start message covers this one; an eval case for a Reviewer with a null range or path is refused by name, and so is another role with either one set. A `// @ts-expect-error` line in the test shows that a Reviewer with a null range does not compile.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** The three Reviewer evals name `.scratch/<slug>/handoffs/1.engineer.r<round>.scaffold.md`, which the scaffold already writes. Regenerate the prompts.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-122): give the reviewer its range and the engineer's handoff`

### Task 5: Say when a logged call shows a command's own result

**Files:**
- Create: `lib/team/core/own-result.ts`
- Modify: `lib/team/core/proof.ts`, `lib/team/core/rules.ts`, the generated eval prompts
- Test: `test/team-own-result.test.ts` (new), `test/team-proof.test.ts`, `test/team-start-message.test.ts`

**Interfaces:**
- Produces:
  - `showsOwnResult(written: string, call: Pick<LoggedCommand, 'command' | 'folder'>, worktree: string): boolean`
  - `mentions(written: string, logged: string): boolean`: the logged call holds the written command somewhere, used to quote it
  - `hidesItsResult(written: string): boolean`
  - `joinsCommands(written: string): boolean`: an `&&` after any leading `cd <folder> &&`

Rules: before comparing, trim, drop one ` 2>&1` at the end, and take the worktree's own path out of a leading `cd` (`cd <worktree> && x` is `x`; `cd <worktree>/a && x` is `cd a && x`). Then the two must be equal, and run in the same folder: a logged command carries the folder it started in (`cwd` in the log). `hidesItsResult` is true for a command that, without that ending, holds `|`, `;`, `&` other than `&&`, a backtick or a line break, or starts with `!`. Quotes are not parsed.

- [ ] **Step 1: Write the failing tests** as tables.
  - Shows its own result, written `node --test a.test.ts`: the same; with ` 2>&1`; with `cd /w && ` before it; with spaces round it. Written `cd a && node --test`: `cd /w/a && node --test`.
  - Does not: `… | tail -30`; `…; echo $?`; `… || true`; `… &`; `… > out.txt`; `cd /tmp/copy && …`; `cd /w; …`; `node --test a.test.ts b.test.ts`.
  - `readProofItem` refuses each hiding command: `a proof command must show its own result, so it is written with no backtick, pipe, ;, ||, &, ! or line break: <command>`; `npm run build && npm test` and `npm test 2>&1` are read.
  - The start message of every role with a proof key holds the rule below, and its two wrong examples do not show their own result while its right one does, checked with `showsOwnResult`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** The rule in the start message, in place of today's `Run and write each proof command…` line:

```
Run each proof command in a Bash call of its own, exactly as you write it here. Code finds it in the session log and reads its exit code. Only `2>&1` may come after it. When it needs a folder, write that too: `cd <folder> && <command>`.

- Counts: `npm test`
- Does not count: `npm test | tail -30` and `npm test; echo $?`. Each hides the result of `npm test`, and the handoff is refused.
```

- [ ] **Step 4: Regenerate the eval prompts, run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-122): count a command only when the log shows its own result`

### Task 6: Check a report's proof

**Files:**
- Create: `lib/team/core/check-proof.ts`, `lib/team/core/proof-refusals.ts`
- Modify: `lib/team/core/roles/engineer.ts` (its "names a changed test file" check moves here, where the plan's list is known), `lib/team/core/proof.ts` (`testFilesIn`), `lib/team/core/rules-beyond-keys.ts`
- Test: `test/team-check-proof.test.ts` (new), `test/team-roles-build.test.ts`, `test/team-proof.test.ts`

**Interfaces:**
- Consumes: `LoggedExit` (Task 2), `showsOwnResult`, `mentions`, `joinsCommands` (Task 5)
- Produces:

```ts
type Changes = {
  before: readonly string[];        // changed between the round's start and the run
  after: readonly string[];         // changed between the run and the commit
  leftBehind: readonly string[];    // there at the run, in neither the start nor the commit
};
type Run = Pick<LoggedCommand, 'command' | 'folder' | 'exit'> & { changes: Changes | null };   // null: nothing was saved for it
type Evidence = { runs: readonly Run[]; skills: readonly string[]; testFiles: readonly string[]; cardType: CardType; worktree: string };
type ProofProblem = Refusal | { brokenTool: string };
proofProblem(handoff: DoneHandoff | StuckHandoff, evidence: Evidence): ProofProblem | null
isRunOf(proof: readonly CommandProof[], call: Pick<LoggedCommand, 'command' | 'folder'>, worktree: string): boolean
```

`testFilesIn(command, testFiles)` finds a test file when a word of the command is its path or the end of its path after a `/`.

The rules, in order, and the exact refusals (`<key>` and `<command>` from the report):

| Rule | Refusal |
|---|---|
| each skill in the role's table was loaded in this session | `the skill <skill> was not loaded: load it, check your work against it, then hand over again` |
| a command that must fail is one command | `<key>: <command> runs several commands, so another one may have failed: list the one that fails, alone` |
| each command ran and showed its own result | hidden: `<key>: you ran "<logged>", which does not show the result of <command>: run exactly <command> in a call of its own`; background: `<key>: <command> ran in the background, so its result was not recorded: run it in the foreground`; no result: `<key>: <command> was stopped or blocked before it gave a result: run exactly that in a call of its own`; never: `<key>: <command> is not in the session's log: run exactly that in a call of its own` |
| it ended as it must: `fail` needs `failed`, `pass` needs `passed`, `any` takes either and also `no-result` | `<key>: <command> passed every time, but it must fail` / `<key>: <command> failed every time, but it must pass` |
| `test-failed-before-code`: the command names one of the task's tests, and that file had changed when it failed | `<key>: <command> names none of the task's test files: <files>` / `<key>: <file> had not changed when <command> failed: write the test first, then run it` |
| at least one of those failures came before any file outside the task's tests had changed | `<key>: <file> had already changed when <command> failed: undo the code, run the test so that it fails, then put the code back` |
| `test-passed-after-code` and `gates`: one run with nothing changed after it | `<key>: <file> changed after <command> ran: run it again, then commit` |
| `test-passed-after-code` only: nothing left behind | `<key>: <file> was there when <command> passed, but it is not committed: commit it or delete it, then run <command> again` |
| a chore's `test-passed-after-code` also passed before the first change | `<key>: <command> did not pass before <file> changed: undo your changes, run it, then put them back` |
| stuck: the command it names is somewhere in the log | `command: <command> is not in the session's log: give the command that failed, exactly as you ran it` |

A rule that needs `changes` passes when a run that has them settles it. When none does and a fitting run has `null`, the answer is `{ brokenTool: "nothing was saved about the files when <command> ran" }`, never a refusal.

- [ ] **Step 1: Write the failing tests:** one accepting and one refusing test per row, each comparing the whole refusal; plus:
  - proof from an earlier session of the round counts (runs are simply in the list)
  - a run without saved changes beside a good one is accepted; alone it is a broken tool
  - a gate is not refused for an untracked file an earlier gate left; the Engineer is
  - an evidence command the guard refused (`no-result`) is accepted; a `reproduce` that was killed is not
  - a test file under `packages/a/` is recognised in `cd packages/a && node --test test/x.test.ts`
  - a question is never passed in: `proofProblem` does not take one, by its type
  - contract: every role's example handoff in `ROLE_SPECS` is accepted with runs built from its own proof
- [ ] **Step 2: Run it.** Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** One function per rule, named as the sentence it checks, in one ordered list.
- [ ] **Step 4: Run the three files again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-122): check a report's proof against what ran`

### Task 7: Turn an ended session into its answer

**Files:**
- Create: `lib/team/card-branch.ts`, `lib/team/session-result.ts`
- Modify: `lib/team/core/rules.ts` and `card-files.ts` (`handoffPathFor` moves beside `notePathFor`), `test/helpers/fake-claude.mjs`, `test/helpers/role-rig.mjs`
- Test: `test/team-session-result.test.mjs` (new), `test/team-card-branch.test.ts` (new)

**Interfaces:**
- Consumes: everything above; `SessionEnded` and `RoleOrder` from 4.2
- Produces: `readSessionResult`, `SessionResult` and `RoundFacts` as in Code design; `committedFile(worktree: string, commit: string, file: string): string | null`
- The fake `claude` gains `{bash: command}` (runs the settings' snapshot hook, then the command, and logs both in the shape of Task 2's fixture), `{background: command}`, `{skill: name}` and `{withoutHook: command}`

Order inside: died → log and saved states → committed handoff → `readHandoff` → `proofProblem`. `died` is a stop by temper, a signal, a non-zero exit, a final report that is an error, or no final report. A Reviewer's changed files are those of its range; every other role's are from `startCommit` to `HEAD`. Compare trees only for runs that `isRunOf` a listed command, since each comparison starts git. An error from the log, the saved states or git is `broken-tool` with its first line, redacted. An earlier session that cannot be read makes a refusal a broken tool: `earlier session <id> may hold the proof, but <reason>`. It does not matter when the proof is found without it.

- [ ] **Step 1: Write the failing tests** through `startRole` and `ended`:
  - an honest Engineer is accepted, also when it edits through a script and commits between two commands
  - code before the test, a change after the last pass, a piped test and a skill not loaded are each refused with the whole reason
  - `no-handoff`; written and not committed: `the handoff at <path> is not committed: commit it with git add -f`; one without `done`; one that asks a question is accepted with no commands
  - no log, a log with no readable line, a hook that did not run, and a worktree whose git is broken are each `broken-tool`, with a good handoff committed
  - a crash, a stop by temper and an error report after a good handoff are `died`, also when the log is missing
  - a retry: proof in the first session and the handoff in the second is accepted; with the first one's log gone it is `broken-tool`; with its own proof it is accepted
  - a Tech writer checked from a new start commit is not refused for the Engineer's files; an Investigator that committed a file is refused
  - a secret in a piped command is redacted in the refusal
  - a note the role committed, deleted by temper at the end, changes nothing
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them again,** with `test/team-role-session.test.mjs` and `test/team-start-message.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-122): say whether an ended session's report is true`

### Task 8: A Researcher's sources can be checked

**Files:**
- Create: `lib/team/core/sources.ts`
- Modify: `lib/team/core/roles/researcher.ts`, `lib/team/core/card-files.ts`, `lib/team/core/rules-beyond-keys.ts`, `lib/team/session-result.ts`, `lib/team/briefs/researcher.md`, the Researcher evals and their graders
- Test: `test/team-sources.test.ts` (new), `test/team-roles-planning.test.ts`, `test/team-start-message.test.ts`, `test/team-session-result.test.mjs`

**Interfaces:**
- Produces:
  - `type Source = { origin: string; copy: string; line: number; quote: string }`
  - `SOURCE: TextFormat`, shape `<https link, or file:line> — <copy>:<line> — "<quote>"`
  - `sourcesIn(handoff: DoneHandoff): Source[]`
  - `sourceProblem(source: Source, texts: { copy: string | null; original: string | null }): string | null`; `original` is the repo file at the round's start commit, `null` for a link
- Copies live in `.scratch/<slug>/research/sources/`

Rules: the copy is committed under that folder. The quote starts on the line given; both sides are compared with tags removed, `&amp; &lt; &gt; &quot; &#39; &nbsp;` decoded and runs of spaces and line ends as one space. For a file in the repo, the copy equals the file, and the two line numbers are the same.

Refusals: `sources: <copy> is not committed under <folder>` / `sources: the quote is not at <copy>:<line>: "<quote>"` / `sources: <copy> is not the same as <file> in the repo` / `sources: <file> is not in the repo`.

The brief: WebFetch returns a rewritten summary (seen in real logs: 1,200 characters for a page of 333,671 bytes), so save the page itself with `curl -sSL <link> -o <copy>`, find the line with `grep -n`, and choose another source when the saved page does not hold the words. Copy a repo file with `cp`.

- [ ] **Step 1: Write the failing tests:** each refusal whole; a quote broken over two lines, by `<code>` tags and by `&amp;` is found; a quote that starts one line later is refused; a made-up quote is refused; a repo source is accepted; an edited copy of a repo file is refused; the old two-part format is refused with the new shape; through `startRole`, a Researcher with a good copy is accepted and one with none committed is refused.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement,** update the example handoff, regenerate the evals.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-122): check a researcher's quotes against saved copies`

Open fact for the controller: whether `curl` reaches the web inside the CI evals' sandbox. The first CI run of the `researcher-*` cases shows it. If it does not, stop and tell the user before changing how the evals run.

### Task 9: Live test (controller)

- [ ] **Step 1:** Run every gate once at the last commit: install, typecheck, lint, `claude plugin validate .`, `pnpm test`, on Node 26.
- [ ] **Step 2:** Build the package, unpack it in `~/temper-122-live` on snrdev-temper-01 beside the installed temper. Check that no card is running there, then stop the watcher. Never `--yes`, no prompt answered, no change on incus1.
- [ ] **Step 3:** With a script that starts from 4.2's `live.mjs` and calls `startRole` then `readSessionResult`, run on temper-rig-ts: an honest Engineer (accepted); an Engineer whose plan tells it to write the code first and the test after, and to list the test as failed first (refused by the "had already changed" or "must fail" rule); a Check; an Investigator on a root cause; a Researcher asked about the repo's code; a Researcher asked about a web page. Read each log by hand to confirm that temper's answer is the true one.
- [ ] **Step 4:** Start the watcher again. Write each role's answer, cost, time and the hook's delay per command on TEMPER-122, with what was not tested.
- [ ] **Step 5:** At most two fix rounds. After that, stop and report.

## Pull request

One pull request into `main`, about 720 added lines (user, 2026-12-22; this lifts the 400-line cap for this slice). It opens only after the live test passes. The user merges it.

## If the session compacts

After any compaction, of the controller or of a helper, re-check every finished task against TEMPER-122 and the spec before going on. Say in the pull request that it happened, what was re-checked and what was found.
