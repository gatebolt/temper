# Start one role session: implementation plan (TEMPER-121)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** temper can start one role session without waiting for it, stop it, and get back how it ended, with its peak context and every compaction.

**Architecture:** Today's session setup moves out of the card code into one shared module, and the guard learns which sessions may write to the board. A pure reader turns what `claude` prints into facts. One module in `lib/team` starts the process, follows it and cleans up.

**Tech Stack:** TypeScript run by Node 26 with types stripped, `node:test`, ESLint, Prettier. No new packages.

**Spec:** `.scratch/start-role-session/spec.md`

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

## Global Constraints

- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- `tsc --noEmit`, ESLint and Prettier run on the changed files before each commit: tests strip types, so they can pass with a type error.
- Run everything on Node 26: `fnm exec --using=26 node --test <files>`.
- Each new test is seen failing before its code exists, and the failure is the expected one. A refusal test checks the reason.
- Code reads clearly without comments. Names say what they do. Follow the repo's conventions and invent nothing. No eslint-disable, no shims, no optional setting kept for an old caller. Any breach blocks.
- Archived code (`origin/archive/TEMPER-108-role-session`) is a starting point, never trusted. Take only what a task names. Read a file with `git show "origin/archive/TEMPER-108-role-session:<path>"`.
- Nothing from the archive about snapshots, proof, session logs, start commits, `engineerHandoff`, rate limits or API error codes is built here.
- `lib/team/core` does no I/O (ESLint enforces it).
- Commits are `feat(TEMPER-121): <what>`, lowercase, 80 characters at most, subject only, no trailer of any kind.
- A claim needs a source: a card, a file or command output. Otherwise write "not checked".

## Code design

```
 lib/watch/card-spawn.ts            lib/team/role-session.ts      start, poll, stop, clean up
 (today's card sessions)                 │            │
          │                              ▼            ▼
          │              lib/team/role-command.ts   lib/team/core/session-output.ts   printed lines → facts
          │                              │                        │
          └───────────┬──────────────────┘                        ▼
                      ▼                              lib/team/core/context-size.ts    peak, window, compactions
     lib/watch/session-environment.ts
     settings, wrappers, hooks, git identity, arguments, environment
                      │
                      ▼
     lib/settings.ts ──► the guard's context: boardAccess ──► lib/guard/board.ts
```

Arrows point one way. `role-session` uses `lib/session.ts` (the process), `lib/keys.ts` and the 4.1 formats as they are.

| File | Its one job | Added lines |
|---|---|---|
| `lib/watch/session-environment.ts` (new) | how any unattended session is launched; about 95 lines moved from `card-spawn.ts` | 105 |
| `lib/team/role-session.ts` (new) | start a role, follow it, stop it, clean up | 175 |
| `lib/team/core/session-output.ts` (new) | read what `claude` prints | 95 |
| `lib/team/role-command.ts` (new) | a role's start message, files and command | 50 |
| `lib/team/core/context-size.ts` (new) | keep the peak, the window and the compactions | 20 |
| `lib/guard/*` | refuse board writes to a role, however started | 33 |
| `lib/keys.ts` | a failed key file never leaves a key behind | 19 |
| `lib/watch/card-spawn.ts`, `card-run.ts`, `refusals.ts`, `lib/settings.ts`, `relay.ts`, `transcripts.ts`, `session.ts`, `card-hooks.ts`, `lib/team/core/card-files.ts` | use the shared parts | 48 |
| **Total** | | **about 545, of which about 95 are moved** |

**The interface slice 4.4 will use**

```ts
type TeamContext = { options: CycleOptions; safetyNetDir: string; clone: string; projectId: string };
type RoleOrder = { invocation: Invocation; model: Model; worktree: string };
type SessionEnded = {
  state: 'ended';
  exit: SessionExit;                 // code or signal
  stoppedByWatcher: boolean;
  reportedError: boolean | null;     // null: no final report
  errorText: string;                 // redacted; '' when there is none
  usage: Usage | null;
  versions: Versions | null;
  context: ContextSize;
  keys: KeyRecord[];                 // names and dates, never a value
  startedAt: number;
  endedAt: number;
};
type SessionPoll = { state: 'running'; lastActivityAt: number; context: ContextSize } | SessionEnded;
type RoleSession = {
  readonly order: RoleOrder;         // holds the note
  readonly startMessage: string;
  poll(): SessionPoll;
  stop(): Promise<void>;
};
startRole(context: TeamContext, order: RoleOrder): Promise<RoleSession>
```

**Choices made here, not on the card**
1. A compaction whose size is not given is still recorded, with an unknown size. The archived code dropped it.
2. A session's settings files are deleted at its end with the note, folder and key. Its error log stays in the watcher's `cards` folder until 4.4 puts the history on the card.
3. Usage-limit and API-error codes are not read here (4.7). Only the error text is.
4. The wrappers, hooks and git identity that all sessions share are written whole and then renamed, because several roles can run at once.
5. If a role commits its note by mistake, removing the file leaves a deletion in `git status`. Told to 4.3, not handled here.

## Review Focus

- **`claude` prints valid JSON of an unexpected shape** (`null`, `42`, an assistant event with no message): it is ignored. An error thrown there would stop the whole watcher. (Task 4)
- **A compaction arrives with no size:** it is recorded with `tokensBefore: null` and the peak is unchanged. (Task 4)
- **A role leaves a child that holds its output open:** the session still ends, after the kill grace. (Task 6)
- **The temporary folder can't be deleted** (a read-only folder inside, as some package caches make): it is reported, and the key and note still go. (Task 5)
- **Two roles run side by side in one worktree:** one ending leaves the other's note, key, folder and process alone. (Task 6)

---

### Task 1: A role can't change the board

**Files:**
- Modify: `lib/guard/board.ts`, `lib/guard/index.ts`, `lib/guard/paths.ts`, `lib/guard/watcher.ts`, `lib/settings.ts`, `lib/watch/card-spawn.ts`
- Test: `test/guard.test.mjs`, `test/settings.test.mjs`, `test/watch-session-env.test.mjs`; `test/package.test.ts` and `test/vm-prune.test.ts` only where they build a guard context or settings

**Interfaces:**
- Produces: `type BoardAccess = 'read' | 'write'`, exported from `lib/guard/index.ts`; `boardAccess: BoardAccess`, required, on the guard's `Context` and on `writeSessionSettings`'s argument. `writeCardSettings` in `card-spawn.ts` passes `'write'`.

- [ ] **Step 1: Write the failing guard tests.** Take these from the archive's `test/guard.test.mjs`, with their helper `contextWith(name, boardAccess)`:
  - `a read-only board allows the three reading verbs`: `card-get`, `card-comments`, `cards`.
  - `a read-only board denies every other verb and says why`: `card-move`, `card-comment`, `card-label`, `card-unlabel`, `card-create`, `card-link`, `columns-fix`, and `verb-added-later`. Add `card-update`, which the archive misses. The reason is exactly: `temper guard: Only temper changes the board. You can read cards, but not move, label or comment on them. Put what you want to say in your handoff.`
  - `a read-only board denies a writing verb however temper-board is started`, and the matching test that a reading verb is allowed: the archive's `BOARD_STARTS` list, `sh -c`, and from its own folder.
  - `a card session moves its card however temper-board is started, within a card's limits`.
  - `the watcher stays refused after a temper-board that is a flag's value`, and the test that other programs still run after one.
  - `denies everything when the context does not say what the board access is`: `undefined`, `'admin'` and `true` each give `temper guard: malformed guard context`.
- [ ] **Step 2: Write the failing settings tests.** The written context file holds `boardAccess: 'write'` for a card session.
- [ ] **Step 3: Run** `fnm exec --using=26 node --test test/guard.test.mjs test/settings.test.mjs test/watch-session-env.test.mjs`. Expected: the new tests fail because the verbs are allowed or the field is missing.
- [ ] **Step 4: Implement.** `BOARD_READ_VERBS` is an allow list in `board.ts`, checked first in `checkBoard`. `isBoardCommand(word: string): boolean` in `watcher.ts` matches `temper-board`, `.ts` and `.js` at any path, and each launcher rechecks a board command it starts. Start from the archive's diff of these files and check each branch has a test that fails without it; leave out any that has none.
- [ ] **Step 5: Run the same tests, and `test/package.test.ts` and `test/vm-prune.test.ts` as a second command at the same time.** Expected: all pass.
- [ ] **Step 6: Commit** `feat(TEMPER-121): let a session's guard refuse every board write`

### Task 2: One shared session setup

**Files:**
- Create: `lib/watch/session-environment.ts`
- Modify: `lib/watch/card-spawn.ts`, `lib/card-hooks.ts`
- Test: `test/watch-session-env.test.mjs`, and the hooks' tests

**Interfaces:**
- Consumes: `BoardAccess` (Task 1).
- Produces: `sessionSpawn(options: CycleOptions, session: SessionToSpawn): Spawn`, with `type Spawn = { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv }` and `SessionToSpawn = { prompt; ticket; sessionId; projectId; clone; cwd; settingsFile; safetyNetDir; sessionKeyFile: string; boardAccess: BoardAccess }`.

- [ ] **Step 1: Write one failing test:** `a shared script is replaced whole, never emptied first`. Start two card sessions one after the other, with a hard link to `temper-board` in the wrapper folder made in between. After the second, the hard link still holds the full first text and the wrapper has a different inode. Do the same for the `commit-msg` hook.
- [ ] **Step 2: Run it.** Expected: it fails, because the same inode is rewritten in place.
- [ ] **Step 3: Move** `writeCardSettings`, `writeWrappers`, `writeHooks`, `writeCardGitConfig`, `claudeArgs` and the environment out of `card-spawn.ts` into the new file, leaving no copy. `onVm` becomes one call to `sessionSpawn`. Files are written with the existing `writeWhole` from `lib/vm/disk.ts`, scripts with `{ mode: 0o755 }`. Do not take the archive's `script-file.ts`.
- [ ] **Step 4: Run** `test/watch-session-env.test.mjs` and every test file that mentions `card-spawn`, `card-hooks` or `onVm`, in parallel groups. Expected: all pass with no change to what an existing test expects.
- [ ] **Step 5: Commit** `feat(TEMPER-121): share one session setup between cards and roles`

### Task 3: A failed key file leaves no key behind

**Files:**
- Modify: `lib/keys.ts`
- Test: `test/watch-keys.test.mjs`

**Interfaces:**
- Produces: `sessionKey` and `endSession` with the signatures they have today. After a `sessionKey` that failed to write its file, `endSession(sessionId)` deletes the key and any half-written file.

- [ ] **Step 1: Write the failing tests,** from the archive's `test/watch-keys.test.mjs`: `endSession deletes a key whose file could not be written, and the half-written file`; `endSession deletes the key in Kaneo and every file it can, though nothing can be posted`; `a card session whose key file can not be written fails its cycle and leaves no key`.
- [ ] **Step 2: Run** `fnm exec --using=26 node --test test/watch-keys.test.mjs`. Expected: the three fail, with a key left in the fake Kaneo.
- [ ] **Step 3: Implement.** The key is held before its file is written. `endSession` deletes everything first and posts its lines after.
- [ ] **Step 4: Run it again.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(TEMPER-121): delete a session key whose file could not be written`

### Task 4: Read what a session prints

**Files:**
- Create: `lib/team/core/context-size.ts`, `lib/team/core/session-output.ts`, `test/team-session-output.test.ts`, `test/fixtures/team/stream-two-results.jsonl` (the archive's recording, unchanged)
- Modify: `lib/relay.ts`, `lib/transcripts.ts`
- Test: `test/relay.test.mjs`, `test/transcripts.test.mjs` as they are

**Interfaces:**
- Produces:
```ts
type ContextSize = { peakTokens: number; windowTokens: number | null; compactions: readonly { tokensBefore: number | null }[] };
type OutputReader = {
  readLine(text: string): { isActivity: boolean };
  context(): ContextSize;
  usage(): Usage | null;
  versions(): Versions | null;
  finalReport(): { isError: boolean; errorText: string } | null;
  lastStrayLine(): string | null;
};
sessionOutputReader(): OutputReader
promptTokensOf(usage: PromptUsage): number | null   // lib/relay.ts: input + cache creation + cache read
sessionUsage(home: string, sessionId: string, env: NodeJS.ProcessEnv): Usage | null   // lib/transcripts.ts
```

- [ ] **Step 1: Write the failing tests:**
  - A prompt counts uncached, cache-read and cache-creation tokens. The peak of 30,000, 61,000 and 40,000 is 61,000.
  - A helper agent's message (`parent_tool_use_id` set) does not count.
  - `compact_boundary` with `pre_tokens: 190_000`, before or after the result, gives `compactions: [{ tokensBefore: 190_000 }]` and a peak of 190,000.
  - `compact_boundary` with no `compact_metadata` gives `[{ tokensBefore: null }]` and an unchanged peak.
  - With no result the window is `null`. With two models in `modelUsage` it is the main one's, named by the `init` event.
  - Of two results the last one counts. A result followed by a main-session message, or by a new `init`, is no longer the final report. A helper's message after it changes nothing.
  - The error text is the result's text, or its `errors` joined with `; `.
  - `null`, `42`, `[]`, `{"type":"assistant"}`, `{"type":"result"}` and `not json` do not throw. Only the last is a stray line.
  - The recorded stream gives peak 32,176, window 1,000,000, no compactions, 404,371 tokens in and 1,157 out, Claude 2.1.355, and a final report that is no error.
- [ ] **Step 2: Run** `fnm exec --using=26 node --test test/team-session-output.test.ts`. Expected: it fails, module not found.
- [ ] **Step 3: Implement,** with `parseStreamLine` for activity, usage and versions. `resultUsage` and `transcriptUsage` use `promptTokensOf` in place of their own sums.
- [ ] **Step 4: Run it with** `test/relay.test.mjs` and `test/transcripts.test.mjs`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(TEMPER-121): read a session's end, peak context and compactions`

### Task 5: Start a role, follow it to its end, clean up

**Files:**
- Create: `lib/team/role-command.ts`, `lib/team/role-session.ts`, `test/helpers/role-rig.mjs`, `test/team-role-session.test.mjs`
- Modify: `lib/team/core/card-files.ts`, `lib/session.ts` (export `SessionExit`), `lib/watch/refusals.ts`, `lib/watch/card-run.ts`, `test/helpers/fake-claude.mjs`

**Interfaces:**
- Consumes: `sessionSpawn` (Task 2), `sessionOutputReader` and `sessionUsage` (Task 4).
- Produces: `startRole` and its types, as in Code design; `notePathFor({ slug, task, role, round, sessionId }): string`, giving `.scratch/<slug>/notes/<handoff name>`; `missingClaude(command: string, code: unknown): ClaudeMissing | null`, used by `card-run.ts` too; `roleSessionFiles(options, sessionId)`, giving `settings`, `pid` and `stderr` paths in the `cards` folder.

- [ ] **Step 1: Extend the fake `claude`.** A prompt that is not `/temper:card …` takes its script by session id. New actions: `{prompt: tokens}` and `{compact: tokens | null}`, in the shape Claude Code prints. The hermetic git helper is loaded only by an action that runs git, because a role's `TMPDIR` is its own folder. `role-rig.mjs` starts from the archive's, without snapshots, `landOnBase`, `roleInput` and `startCommit`.
- [ ] **Step 2: Write the failing tests:**
  - Each of the nine roles starts, and the fake's prompt equals `startMessage(templates, invocation)` and the handle's `startMessage`. A Reviewer has a `reviewRange`.
  - The flags are exactly today's, then `--model` and the model in lower case. The folder is the worktree. `TEMPER_CARD`, `TEMPER_KANEO_PROJECT` and `TEMPER_KANEO_KEY_FILE` are set.
  - `startRole` returns while the fake hangs, and `poll()` says `running` with an empty context.
  - Every path the start message gives for the note is where `noteText(note)` was written. With no note there is no `notes` folder.
  - `TMPDIR` is an empty folder of the session's own. After a normal end and after a crash (exit 3), that folder, the note, the key file, the key in Kaneo, the pid file and the settings files are gone.
  - The real guard, run with the settings the role was given, refuses `temper-board card-move` with Task 1's reason and allows `card-get`.
  - A normal end gives exit 0, `stoppedByWatcher: false`, `reportedError: false`, usage, versions, one key with `deletedAt`, and the same value on every poll.
  - A crash gives `reportedError: null`, `errorText` from stderr, exit 3, and the tokens in its transcript. With no transcript, usage is `null`.
  - A compaction shows in `poll()` while it runs and at the end.
  - Output moves `lastActivityAt` on.
  - A session that reports and then carries on stays `running` until its process ends.
  - It is `running` until its clean-up has finished.
  - A temporary folder with a read-only folder inside is reported as `KAN-12 engineer: note — could not delete its temporary folder: …`, and the key and note are still gone.
  - A clean-up goes on when posting throws.
  - A secret is `***` in the stderr log and in `errorText`.
- [ ] **Step 3: Run** `fnm exec --using=26 node --test test/team-role-session.test.mjs`. Expected: it fails, module not found.
- [ ] **Step 4: Implement.** Order at the start: check, folder, note, key, process. Order at the end: reap (which lets the output close), then read the final facts, then the key, note, folder and settings files, each step on its own so one failure stops no other.
- [ ] **Step 5: Run it with** the test files that mention `fake-claude`, `card-run` or `refusals`, in parallel groups. Expected: all pass.
- [ ] **Step 6: Commit** `feat(TEMPER-121): start a role session and report how it ended`

### Task 6: Stop a role, and leave nothing after a failed start

**Files:**
- Modify: `lib/team/role-session.ts`
- Test: `test/team-role-session.test.mjs`

**Interfaces:**
- Consumes and produces: `startRole` and `RoleSession.stop()` from Task 5.

- [ ] **Step 1: Write the failing tests:**
  - `stop()` ends a hung session and the child it detached, with `stoppedByWatcher: true`, and resolves only when the clean-up is done.
  - A session that ignores SIGTERM ends with signal `SIGKILL`.
  - Two stops at once both wait. A stop after the end changes nothing, and `stoppedByWatcher` stays `false`.
  - A role that leaves a child holding its output open still ends.
  - No `claude` gives `ClaudeMissing` with the path and `ENOENT`, and leaves nothing, also when ending the key fails too.
  - No key gives that error and leaves nothing. A key file that can't be written leaves no key in Kaneo.
  - A pid file that can't be written leaves no process running.
  - A worktree that is not there is refused with `the worktree <path> is not a folder: make it before starting the engineer`, and is not made.
  - A `notePath` other than `notePathFor` gives is refused with both paths, before anything is made.
  - Two sessions in one worktree: stopping one leaves the other's note, key, folder and process.
  - A session a killed watcher left is found by `reapLeftover` with its pid file.
- [ ] **Step 2: Run it.** Expected: the new tests fail; list any that pass at once, and break the code to see each of those fail.
- [ ] **Step 3: Implement.** A failed start runs the same clean-up as an end and then throws its own error.
- [ ] **Step 4: Run it again.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(TEMPER-121): stop a role session and clean up a failed start`

### Task 7: Live test on snrdev-temper-01

After every gate has passed and the whole-branch review is clean, before the pull request. Nothing here goes in the repo except Step 5.

- [ ] **Step 1: Check first.** `temper status` shows no card running. Stop if one is. Then `temper stop`.
- [ ] **Step 2: Put this build in `~/temper-121-live`,** packed on the Mac and unpacked there with its checksum compared. The installed temper is not replaced.
- [ ] **Step 3: Run the nine roles** with a script that calls `startRole` on temper-rig-ts cards RIGTS-27 to RIGTS-29, under one key manager. For each, record the ending, peak, window, compactions, usage and time from `poll()`. Compare the peak with one worked out from the transcript by separate code. Check that one role was refused a board write by the guard, and that no note, folder, key or settings file is left.
- [ ] **Step 4: Run the tenth session,** a Researcher on Sonnet with `CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000` and a job that reads enough to pass it. It must show at least one compaction with its size, and the same in the transcript.
- [ ] **Step 5: Add the real `compact_boundary` line** it printed, ids replaced, to `test/fixtures/team/`, with a test that `sessionOutputReader` reads it. Commit `feat(TEMPER-121): read a real compaction message`.
- [ ] **Step 6: Start the watcher again** and check `temper status`. Write the results, cost and anything not tested on TEMPER-121.
- [ ] A failure gets at most two fix rounds. After that, stop and tell the user.
