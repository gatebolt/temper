# Proof line in plans, and a list of every test run: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** temper refuses a plan whose proof command it could never accept, and each ticket lists every test run.

**Architecture:** A task in a plan gains a fixed `- Proof:` line, checked in the pure core with the predicates that already judge the Engineer's report. When a session ends, temper picks the test runs out of its log, keeps them in the card's story and writes them in a ticket section of their own.

**Tech Stack:** TypeScript run by Node (types stripped, no build), `node:test`, ESLint, pnpm. No new dependency.

**Spec:** `.scratch/proof-line-in-plans/spec.md`, with the decisions in `.scratch/proof-line-in-plans/decisions.md`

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
 plan.ts ──────────► proof-line.ts ──► proof.ts, own-result.ts   (existing predicates)
                          ▲
 branch-texts.ts ─────────┘            says which task of an old plan has no line

 session ends
   role-steps.ts ─┐
   quiet-look.ts ─┼─► session-test-runs.ts ─► session-log.ts     (reads the log)
   cut-off-card.ts┘            │
                               ▼
                       core/test-runs.ts ─► test-commands.ts     (which commands are tests)
                               │                  ▲
                               ▼                  └── guard/index.ts, guard/test-runs.ts
                 core/ticket/test-runs.ts ─► story.ts ─► comments.ts ─► the ticket
```

| File | Its one job | Size |
|---|---|---|
| `lib/team/core/proof-line.ts` (new) | What a `- Proof:` line may say, and the rule the Tech lead is told | ~60 |
| `lib/test-commands.ts` (new, moved out of `lib/guard/test-runs.ts`) | Whether a shell command starts a test | ~100, mostly moved |
| `lib/team/core/test-runs.ts` (new) | Which logged commands are test runs, and how each came out | ~50 |
| `lib/team/session-test-runs.ts` (new) | Gets a session's test runs from its log, or says why it can't | ~50 |
| `lib/team/core/ticket/test-runs.ts` (new) | Keeps and words the runs on a ticket | ~40 |

About 230 new lines of code and 80 changed ones, without tests.

**Contracts**

- `PlanTask` gains `proof: string | null`; null means `- Proof: none`.
- `LoggedCommand` gains `startedAt: number | null`.
- `TestRun = { at: number | null; command: string; result: 'passed' | 'failed' | 'no-result'; isHidden: boolean }`
- `SessionTestRuns = { at: number; from: string; sessionId: string; runs: TestRun[]; problem: string | null }`
- `CardStory` and `Details` gain `testRuns: SessionTestRuns[]`.

**Why it is split this way**

- *Names and single jobs:* each new file answers one question. `plan.ts`, `comments.ts`, `rules-beyond-keys.ts` and `role-steps.ts` are the long ones already, so they only gain calls.
- *Testable, no hidden I/O:* everything in `core/` stays pure. Only `session-test-runs.ts` reads a file.
- *No second copy of a rule:* the plan and the report are judged by the same `testFilesIn`, `hidesItsResult` and `joinsCommands`. The guard and the list share `test-commands.ts`.
- *Boundaries:* `lib/team` doesn't import `lib/guard`, so the shared knowledge sits beside both.
- *Resilience:* a log that can't be read gives a line on the ticket and never stops the card.
- *Right size:* no new role, event or step, and no long file is replaced.

A move away from this design is recorded as a ruling, and the pull request lists each one.

## How a task is built and tested

1. Before any code, a fresh reviewer attacks the task's design on paper: Kaneo fails or loses a reply, temper restarts, a log is damaged, a plan is odd. The design is corrected first.
2. The builder runs single tests by name with `--test-name-pattern`, each seen failing first. A file with new or changed tests runs once in full just before the commit.
3. At most 14 test files at a time, with the real git first on PATH:
   `PATH="$(dirname "$(xcrun -f git)"):$PATH" fnm exec --using=26 node --test --test-concurrency=14 test/<file> ...`
4. After Task 1's commit the branch is pushed as a draft pull request. Each later task pushes, and CI runs every gate beside the review. A task is done when CI is green on its last commit.
5. Reviewers use CI's result. They run a single test only to prove a finding.
6. Only serious findings start a fix round, two at most. Minor ones go to `.scratch/proof-line-in-plans/minor-findings.md` for the whole-branch review.

## The final session, in this order

1. `git fetch`; merge main first if it moved.
2. Whole-branch review by a fresh helper on the most capable model. It also decides each line of `minor-findings.md`.
3. One wave of fixes, then temper's check panel and its fixes.
4. Once the code stands still, the evals on the Mac: `pnpm evals 'tech-lead-*'` and `pnpm evals 'engineer-*'`, one after the other. Never the full suite beside them.
5. All gates once on the final code: CI green on that push.
6. The pull request text is made short and the draft is marked ready. Rulings and the test record go on the card. The user merges.

No live test on the test boxes is planned: the whole-card tests drive the real watcher code with a stand-in for Claude, and the evals show how the real roles behave.

## Global Constraints

- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- Within that, "How a task is built and tested" says how: single tests by name while building, each changed test file once before the commit, the wider set in CI.
- Every task's failing test is seen to fail before its code is written.
- No support for old plans, and no shim, alias or `eslint-disable`.
- `lib/team/core/**` stays pure: no Node built-ins, no I/O.
- Files under `lib/team` have at most 400 lines of code, functions 60, complexity 12.
- Each role brief has 300 to 500 words, and a test counts them. `engineer.md` has exactly 500 now, so every word added there takes one out. Longer rules go in the start message.
- Code comments follow the repo's style: short and plain, saying why and not what, and only where the code can't show it. No comment names a ticket or tells the history of a change.
- Text that people or roles read is plain English in short sentences.
- Secrets are taken out before text is stored or written: call `redactedAll` before any markdown is escaped.
- Commits: subject only, `<type>(TEMPER-163): <what>`, lowercase, at most 80 characters, no body, no trailer, no attribution. Commits of `.scratch/` are `chore`.

## Review Focus

- A plan's proof command has `cd <folder> &&` before it, as for a package in a monorepo: accepted when folder and path together name the test file. (Task 1)
- A plan mentions `docker compose run --rm e2e` under "Done when" and has a good proof line: accepted. (Task 1)
- A command in the log runs over several lines or holds backticks: it stays on one line of the ticket and breaks no formatting. (Task 4)
- temper is stopped while a role is running tests, then started again: that session's runs are on the ticket once. (Task 4)
- The words of a test tool appear in a command that runs no test, such as `grep -rn vitest .` or `echo "npm test"`: not listed. (Task 3)

---

### Task 1: Refuse a plan whose proof command can never be accepted

**Files:**
- Create: `lib/team/core/proof-line.ts`
- Modify: `lib/team/core/plan.ts`, `lib/team/core/decisions/{branch-texts.ts,walk-the-chain.ts}`, and `walk-the-reports.ts` and `lib/team/finished-again.ts` where the reason needs it
- Test: `test/team-proof-line.test.ts` (new), `test/team-plan.test.ts`, `test/team-walk-the-chain.test.ts`, `test/team-restored-card.test.mjs`, `test/team-finished-card.test.mjs`
- Modify, example plans and `PlanTask` values that need the line or the field: `evals/shared/scaffold-base.sh`, `evals/*/scaffold-case.sh`, the two `finished-task-kept.md` graders, `test/helpers/{build-rig.mjs,going-on.ts,follow-card.ts,finished-card.mjs}`, and each test that `grep -rlE -- "- Tests:|tests: \[" test` finds

**Interfaces:**
- Consumes: `testFilesIn(command, testFiles, worktree)` from `proof.ts`; `hidesItsResult`, `joinsCommands`, `NO_HIDING_SIGN` from `own-result.ts`
- Produces:
  - `PlanTask.proof: string | null`
  - `proofLineProblems(tasks: readonly Pick<PlanTask, 'n' | 'tests' | 'proof'>[]): string[]`
  - `PLAN_TASK_LINES` with `'- Proof: <command that runs one of those test files>'` straight after `- Tests:`

- [ ] **Step 1: Write the failing test for the bug, in `test/team-plan.test.ts`**

```ts
test('readPlan: a proof command that names none of the test files is refused', () => {
  const SIGN_IN = 'tests/integration/src/email-sign-in.test.ts';
  const markdown = task(1, MODEL, '- Files: lib/csv.ts', `- Tests: ${SIGN_IN}`, '- Proof: docker compose run --rm e2e', CRITERIA);
  assert.deepEqual(readPlan(markdown, { ...AGAINST, designFiles: null }), {
    refused:
      `task 1: "- Proof:" names none of the task's test files (${SIGN_IN}): ` +
      'write a command that runs one of them, with its path as a word of its own: docker compose run --rm e2e',
  });
});
```

- [ ] **Step 2: Run it by name.** Expected: FAIL, as the plan is accepted.

- [ ] **Step 3: Write the other failing tests.** In `test/team-proof-line.test.ts`, one table over `proofLineProblems`, with `tests: ['tests/integration/src/email-sign-in.test.ts']` unless the row says otherwise:

| proof | expected |
|---|---|
| `docker compose run --rm e2e pnpm -F @acme/integration-tests exec vitest run src/email-sign-in.test.ts` | no problem |
| `cd tests/integration && vitest run src/email-sign-in.test.ts` | no problem |
| `node --test tests/integration/src/email-sign-in.test.ts` | no problem |
| two test files, the command names one | no problem |
| `docker compose run --rm e2e npx playwright test /tests/integration/src/email-sign-in.test.ts` (a path inside the container) | names none of the test files, as the report is refused for it too |
| `node --test ../tests/integration/src/email-sign-in.test.ts` | names none of the test files |
| `vitest run -t "sign in — wrong" src/email-sign-in.test.ts` | `task 1: "- Proof:" has " — " or " – " in its command, which a report can't hold: leave it out` |
| null, with no tests | no problem |
| null, with tests | `task 1: it has test files, so "- Proof:" needs the command that runs one of them, not none` |
| a command, with no tests | `task 1: it has "- Tests: none", so it needs "- Proof: none"` |
| `` `node --test …` `` in backticks | `task 1: "- Proof:" takes the plain command, with no backticks around it` |
| `vitest run src/email-sign-in.test.ts \| tail -5` | `task 1: "- Proof:" hides the result of its command: write it with <NO_HIDING_SIGN>` |
| `pnpm build && vitest run src/email-sign-in.test.ts` | `task 1: "- Proof:" takes one command, and only "cd <folder> &&" may come before it` |

  In `test/team-plan.test.ts`:
  - no line gives `task 1 has no "- Proof:" line`, two give `task 1 has two "- Proof:" lines`, and an empty one gives `task 1: "- Proof:" is empty`
  - a good proof line with `docker compose run --rm e2e` under "Done when" is accepted
  - a bad proof command and an unknown criterion are reported together
  - `changedFinishedTask` refuses a changed proof of a finished task
  - `readAcceptedPlan` refuses a plan with no line

  For an accepted plan from before this change, in the tests of the walk and in `test/team-restored-card.test.mjs`. In each case NEEDS YOU says `the plan was written before plans had a "- Proof:" line, and temper can't go on with it: task 2 has none` (or `tasks 1, 2 have none`), and no role starts:
  - after a restart, before any code is on the branch
  - after a restart, with code on the branch
  - a finished card that waits to be merged and gets a comment
  - not so for a plan that the Tech lead committed and temper never accepted: the Tech lead goes on as today

- [ ] **Step 4: Run them by name.** Expected: FAIL, each for its own reason.

- [ ] **Step 5: Implement.**
  - `readTask` reads the `Proof` line as its other fixed lines. `none` becomes null.
  - `proofLineProblems` gives at most one problem for a task, in the order of the table: `none` or not, backticks, hidden result, has a dash that `readProofItem` cuts at, joined, names no test file. A plan is read apart from any folder, so `testFilesIn` gets a made-up one, `/worktree`. Not `/`: a path that starts at the root would then match.
  - `planProblems` calls it straight after `noTestsProblems`.
  - An accepted plan without the line refuses the whole walk. Today a plan that can't be read only makes the place unclear: the Architect then looks, or the reason is replaced by one about unproven code. So the reason needs a way of its own from `planAt` in `branch-texts.ts` to a `Refusal` of `walkFrom`, before `withAllCodeReviewed`. It also survives `walkOfRebased` in `finished-again.ts`. `provenBranch` then shows it with `leftToUser`. The words are temper's own and quote nothing from the plan. They don't say that adding the line helps, as temper reads the plan at the commit where it was accepted.

- [ ] **Step 6: Bring the example plans up to date.** Each task with tests gets a command that runs its first test file, as that repo runs its tests. Each with none gets `- Proof: none`. Change only what these examples need.

- [ ] **Step 7: Run each changed test file once.** Expected: PASS.

- [ ] **Step 8: Commit** as `feat(TEMPER-163): refuse a plan whose proof command can't be accepted`

### Task 2: Tell the roles about the proof line

**Files:**
- Modify: `lib/team/core/proof-line.ts`, `lib/team/core/rules-beyond-keys.ts`, `lib/team/briefs/tech-lead.md`, `lib/team/briefs/engineer.md`
- Create: `evals/tech-lead-docker-test/{scaffold-case.sh,invocation.json,graders/proof-names-test-file.md}`
- Modify: `README.md`, the number of evals
- Test: `test/team-start-message.test.ts`, `test/team-briefs.test.ts`

**Interfaces:**
- Consumes: the `- Proof:` line of Task 1
- Produces: `PROOF_LINE_RULE: string` in `proof-line.ts`, part of the Tech lead's plan rules

- [ ] **Step 1: Write the failing tests.** The start message of:
  - a Tech lead that writes a plan holds each point of `PROOF_LINE_RULE`
  - an Engineer on a task with tests says to start from the command on its `- Proof:` line, what to do when that can't run the test, and that these rules win over the plan
  - an Engineer on a task with `- Tests: none`, and on a chore, leaves out the sentence about a test that fails before the code. The brief itself is in every start message, so look only at the new paragraph
  - an Engineer in a round about the whole card says that a test file of any task will do
  - a Tech lead that is asked by such an Engineer says to leave the plan of a finished task as it is

  The brief of the Engineer no longer has "at most once" for Docker tests, and says what is allowed instead.

- [ ] **Step 2: Run them by name.** Expected: FAIL.

- [ ] **Step 3: Write the rules.** The points are fixed; keep the words this plain:
  - **Tech lead, `PROOF_LINE_RULE`:** "The command on `- Proof:` runs one of the task's test files. The file's path in the repo is a word of its own in it, also inside a longer command such as `docker compose run`, and never inside a quoted command. It is one command, written with <NO_HIDING_SIGN>, and with no — or – between spaces. The Engineer runs it before the code, to see it fail, and again after. On a chore it passes both times, so it names a test file that is there already. When the chore only adds new ones, write `- Tests: none` and list them under `- Files:`. With `- Tests: none`, write `- Proof: none`. Name a command that must fail first on this line only. Whole suites and gates may stand under what shows that the task is done."
  - **Tech lead, when asked about a command that can't run the test:** find the cause and correct the line in the plan. For a finished task, or in a round about the whole card, give the right command in the answer and leave the plan as it is, as a finished task may not change. Ask the user when only they can put it right.
  - **Engineer:** "Start from the command on your task's `- Proof:` line. When the command itself is wrong, such as a wrong folder or package name, correct it: the new one still names one of your test files. When you can't, ask the Tech lead, and give the command, the error and what you tried. A tool that fails, such as Docker or a missing key, is not a wrong command: end stuck, as your shared brief says. A test that runs and fails before the code is what you want, so do not ask about that. When the plan and these rules differ, these rules win." In a round about the whole card there is no line of its own: a command that names a test file of any task will do.
  - **`engineer.md`, for "Run the compose end-to-end tests at most once, only when you add or change one.":** "Run a test in Docker only when it is your task's: once before the code, once after your last edit, and again after a fix. Never run the whole Docker suite." Take out as many words elsewhere as this adds, without losing a rule.

- [ ] **Step 4: Write the eval `tech-lead-docker-test`,** modelled on `tech-lead-setup-task`. Its repo has `compose.yaml` with an `e2e` service and `tests/e2e/greet.test.js`, and its `README.md` says those tests run only with `docker compose run --rm e2e`, which takes a command after it. The design names that test file. Its own grader reads the plan and needs a `- Proof:` line that starts with `docker compose run` and has `greet.test.js` in it. The case's plan is also held to `readPlan`, as for every Tech lead case.

- [ ] **Step 5: Run each changed test file once,** with `test/evals-layout.test.ts`. Expected: PASS.

- [ ] **Step 6: Commit** as `feat(TEMPER-163): tell the roles what a proof command must be`

### Task 3: Tell test runs from other commands

**Files:**
- Create: `lib/test-commands.ts`, `lib/team/core/test-runs.ts`
- Modify: `lib/guard/test-runs.ts` (keeps only `refuseJoinedTest`), `lib/guard/{index.ts,shell.ts}`, `lib/team/core/logged-commands.ts`
- Test: `test/test-commands.test.ts` (new), `test/team-test-runs.test.ts` (new), `test/team-logged-commands.test.ts`; `test/guard-test-runs.test.ts` passes with only its imports changed

**Interfaces:**
- Consumes: `parseShell`, `unwrap` and `SHELLS` from `lib/guard/shell.ts`; `mentions`, `hidesItsResult` from `own-result.ts`; `testFilesIn` from `proof.ts`
- Produces:
  - `startsTest(words)` and `startsPackageTest(program, args)`, moved unchanged to `lib/test-commands.ts`
  - `runsATest(command: string): boolean` in `lib/test-commands.ts`, for a whole shell command
  - `LoggedCommand.startedAt: number | null`, from the `timestamp` of the line that holds the call
  - `testRunsIn(commands: readonly LoggedCommand[], known: { testFiles: readonly string[]; proofCommands: readonly string[]; gates: readonly string[]; worktree: string }): TestRun[]`, with `TestRun` as in Code design

- [ ] **Step 1: Write the failing tests.** `runsATest` is true for:
  `npm test` · `npm test | tail -5` · `cd web && pnpm test` · `CI=1 npx vitest run` · `pnpm exec vitest run a.test.ts` · `bash -c "npm test"` · `node --test test/a.test.ts` · `uv run pytest -q` · `temper status; npm test`

  It is false for:
  `grep -rn vitest .` · `echo "npm test"` · `cat test/a.test.ts` · `npm run build` · `vitest --help` · `docker compose run --rm e2e` · `echo "it is` (which can't be parsed) · `npx temper` · `node bin/temper.js`

  `testRunsIn`, with test file `test/a.test.ts`, proof `make check-a`, gate `pnpm typecheck`:
  - lists `docker compose run --rm e2e vitest run test/a.test.ts`, `make check-a`, `pnpm typecheck` and `npm test`
  - leaves out `git status` and `sed -n 1,20p lib/a.ts`
  - lists the proof command and a gate behind a wrapper: `timeout 600 make check-a`, `time make check-a`, `env CI=1 make check-a`, `bash -c "make check-a"`, `if make check-a; then echo ok; fi`, and `make check-a | tail -5`
  - leaves out `echo "make check-a"`
  - leaves out a command that names the test file and runs no test: `cat test/a.test.ts`, `git add test/a.test.ts`, `git add test/a.test.ts && node build.js`, `npx eslint test/a.test.ts`, `prettier --write test/a.test.ts`, and a heredoc that writes a text with the file's name in it
  - gives `passed` and `failed` for those exits, and `no-result` for `background` and `no-result`
  - gives `isHidden: true` for `npm test | tail -5`, and false for `npm test 2>&1`
  - gives the runs in the order they started, as a helper's commands stand after the session's in what `readLoggedCommands` gives. A run without a time stays after the one before it

  `readLoggedCommands` gives the time of each call, and null when its line has none.

- [ ] **Step 2: Run them by name.** Expected: FAIL.

- [ ] **Step 3: Implement.** `lib/test-commands.ts` gives the simple commands that a shell command starts: it parses it, unwraps each one, and follows shells and package runners to the program that they start. `runsATest` and the rules for proof commands, gates and test files all judge those, each on its own, never the whole text.
  - `checkWatcher` follows package runners through its `recheck`, but throws `Deny` for some commands. Catch that for each simple command, so one refused command hides no other. A text that can't be parsed starts nothing.
  - It doesn't follow `bash -c`. `checkShell` in `lib/guard/index.ts` does: move its scan of the options to where both can use it, and don't copy it. The guard goes on to refuse exactly what it refuses today.
  - Git, and programs that only read, print, change, lint or format files, don't count for the rule about test files. Keep that set small, beside the rule, and named for what it means.

- [ ] **Step 4: Run each changed test file once,** with `test/guard-test-runs.test.ts` and `test/guard.test.mjs`. Expected: PASS.

- [ ] **Step 5: Commit** as `feat(TEMPER-163): tell test runs from other commands in a session log`

### Task 4: Show every test run on the ticket

**Files:**
- Create: `lib/team/session-test-runs.ts`, `lib/team/core/ticket/test-runs.ts`
- Modify: `lib/team/core/ticket/{story.ts,comments.ts,split-story.ts,story-changes.ts}`, `lib/team/role-steps.ts`, `lib/team/quiet-look.ts`, `lib/team/saved-looks.ts`, `lib/team/cut-off-card.ts`, `lib/team/restored-card.ts`, `lib/team/card-ticket.ts`, `README.md` (the sections of a ticket)
- Test: `test/team-tests-on-ticket.test.mjs` (new, whole cards), `test/team-ticket-comments.test.ts`, `test/team-split-story.test.ts`, `test/team-story-changes.test.ts`

**Interfaces:**
- Consumes: `testRunsIn`, `TestRun`; `readSessionLog(home, sessionId, env)`; `PlanTask.proof`
- Produces:
  - `sessionTestRuns(options: ResultOptions, session: { sessionId: string; worktree: string; from: string; at: number; gates: readonly string[]; tasks: readonly PlanTask[]; report: string | null }): SessionTestRuns`, which never throws. `tasks` is the one task of the role, or all of them for a role on the whole card.
  - `withTestRuns(before: readonly SessionTestRuns[], one: SessionTestRuns): SessionTestRuns[]`: takes the place of an entry with the same `sessionId`, and leaves out one with no runs and no problem
  - `testRunLines(one: SessionTestRuns): string[]`

- [ ] **Step 1: Write the failing tests of the text.** The section is `🧪 **TEST RUNS**`, with "Every test that a role ran, from the log of its session. Times are UTC; a time without a date is on the day the build started." It is there from the first entry on. Each session is one entry, with its lines in a fenced block:

```text
17:26  failed     docker compose run --rm e2e vitest run src/a.test.ts
17:58  passed     npm test | tail -5  (doesn't count: a pipe, ; or line break can hide its result)
18:02  no result  npm test
```

  Also: a command over several lines is one line; one with backticks breaks no fence; a run with no time shows `--:--`; control and format characters, such as `\r`, U+2028 and right-to-left overrides, become spaces; a command over 300 characters is cut with `…`; a problem gives `The log of this session can't be read: <why>`; a long list goes on in a next part; `storyOnParent` and `whereRoleWorks` treat `testRuns` as the other details.

- [ ] **Step 2: Write the failing tests of whole cards,** with the build rig:
  - a whole Story: the Engineer's failed run, then its passed run, and the Check's gate, each under its role
  - an Engineer whose first report is refused for a proof command: both tries are listed, and the first has that command
  - a role that crashes after a test run: the run is listed
  - a secret in a test command shows as `***`
  - a damaged log: the section says that it can't be read, and the card goes on to its second try or its end as it does today
  - a write that Kaneo refuses once, then takes: each run is there once
  - temper stopped while the Engineer runs a test, then restarted: that session is there once, with a proof command that only the plan makes known, such as `make check-a`
  - the same with a plan or settings that can't be read: the runs that `runsATest` knows are there, and the card stops as it does today
  - a saved story of a split card whose sub-tickets have no `testRuns`: the ticket is written, with none for them
  - a proof command that a refused report gives with a pipe, `docker compose run --rm e2e | tail -5`: listed, and marked as not counting
  - a look by the Investigator that ran a test: listed under the Investigator

- [ ] **Step 3: Run them by name.** Expected: FAIL.

- [ ] **Step 4: Implement.**
  - The runs are read in `settleEndedRole`, `settle` of a quiet look and `attachLogOfCutOffRole`, before any local copy of a log is deleted. They reach the story in the same write as the role's report.
  - Proof commands are those on the `- Proof:` lines of `tasks`, and those that the report gives under a key with a `proof` rule. A refused report counts too, so it is read with `readLines` and `readProofItem`. When `readProofItem` refuses an item because its command hides its result, its `item` is that command. A report that can't be read gives none.
  - A session with no log and no snapshots file never ran a command, as in `readEarlierTry` of `session-result.ts`: it is no problem and gives no entry. Any other log that can't be read is a problem, an empty one too.
  - The whole entry goes through `redactedAll` before it is stored, and so before a command is put on one line or cut. The reason that a log can't be read comes from `reasonOf`, which does that itself.
  - `sessionTestRuns` never throws, whatever a role wrote: it also catches what `testRunsIn` throws, as for thousands of nested commands, and says then that the test runs can't be read.
  - `attachLogOfCutOffRole` runs before the settings and the plan are read. Its caller in `restored-card.ts` gives it the worktree, the gates and the tasks of the plan on the branch. What can't be read is an empty list, and it never throws.
  - `savedStory` fills in missing parts of the story, but not of its sub-tickets. It must do both, as the tickets of finished cards are written again from the file.

- [ ] **Step 5: Bring the README up to date.** Its list of ticket sections gains TEST RUNS: what is listed, and the known gap.

- [ ] **Step 6: Run each changed test file once.** Expected: PASS.

- [ ] **Step 7: Commit** as `feat(TEMPER-163): show every test run on the ticket`

### Task 5: Close the guard's hole for commands split over lines

Added on 2026-12-31, as the user decided: the hole was on main before this work, and is fixed in this pull request.

**Files:**
- Modify: `lib/guard/shell.ts` (`parseShell`), `lib/test-commands.ts` (its own clean-up of continuations goes)
- Test: `test/guard.test.mjs`, `test/guard-test-runs.test.ts`; the tests of continuations in `test/test-commands.test.ts` and `test/team-test-runs.test.ts` stay and still pass

**Interfaces:**
- `parseShell(src: string): Command[]` keeps its type. What changes: a backslash with a line break right after it joins the two lines, as in bash. Today it becomes a line break inside a word, so the guard sees a program named "\n" and lets it through.

- [ ] **Step 1: Write the failing tests.** `decide` refuses each of these with the same reason as the command on one line (⏎ is a real line break):
  - `cd web && \⏎  temper stop` and `cd web && \⏎temper stop`
  - `tem\⏎per stop`, `temper \⏎ stop` and `"tem\⏎per" stop`
  - `CI=1 \⏎ npm test | tail` for a role whose tests run alone
  - a git, gh, docker, board and file-writing command that the guard refuses on one line, each split before its program and once between its words
  - the same inside `bash -c "…"`, `$(…)` and a heredoc that a shell runs

  Allowed as before: `cd web && \⏎ npm run build`, `git commit -m 'one \⏎ two'`, and a backslash and line break inside single quotes, which bash keeps as they are. A backslash before a carriage return is no continuation.

- [ ] **Step 2: Run them by name.** Expected: the refusals FAIL, as `decide` allows them.

- [ ] **Step 3: Implement** in the parser, once for each place where bash joins lines: outside quotes, inside double quotes, and in a heredoc whose delimiter has no quotes. A continuation between words leaves no empty word. Don't add a pass over the text before parsing: it would also join lines inside single quotes.

- [ ] **Step 4: Take the clean-up of continuations out of `lib/test-commands.ts`,** as the parser now does it, and run its tests again.

- [ ] **Step 5: Show that nothing else changed.** Compare the old and the new `decide` on the commands of the guard's tests, with a throwaway script outside the repo: only commands with a backslash and a line break may differ, and each of those must equal the decision for the joined command.

- [ ] **Step 6: Run each changed test file and the three guard test files once.** Expected: PASS.

- [ ] **Step 7: Commit** as `fix(TEMPER-163): let no command past the guard by splitting its lines`
