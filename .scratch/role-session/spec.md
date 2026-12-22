# Spec: starting a role session and checking its work (TEMPER-108, slice 5 of TEMPER-98)

Grill decisions, with their examples, are in `decisions.md` beside this file and as comments on TEMPER-108. The rule behind all of them, in the user's words: "We need to be explicit. No guessing."

## Problem Statement

temper is becoming a team: each role is its own short AI session that does one job and hands over a written report. Slice 3 defined the roles, their start messages and the report format. Slice 4 decides what happens next. Nothing yet starts a role, watches it, reads its report or checks that the report is true.

Without that check, temper has only the AI's word. A role can say "I wrote the test first" or "all tests pass" when it did not happen. The user also cannot see when a task was too big for one session, and a role can change the user's board by mistake.

## Solution

temper starts a role session with exact instructions and its own scratch folder, and never waits on it. While the session runs, temper can ask how it is doing and how full its context is. When it ends, temper reads the report at the one path it gave out, and checks it against its own record of what ran and which files had changed. Work that does not match is refused, and the refusal says what was wrong, why, and what to do. Only temper changes the board.

This slice is code the watcher does not call yet. Slice 6 connects it.

## User Stories

Starting a session
1. As the watcher, I want to start any of the nine roles without waiting for it, so that I can keep polling the board.
2. As the watcher, I want to choose the model, session id, task, round and base for each session, so that the decision logic stays in one place.
3. As a role, I want my start message to give the exact path of every file I read or write, so that I never search for one.
4. As a Reviewer, I want the exact path of the Engineer's handoff and the range to review, so that I judge the right work.
5. As a role that must fix or answer something, I want a note written before I start, so that I know why I am running.
6. As a role, I want `TMPDIR` to be my own empty folder, so that throwaway files go to a safe place.
7. As the watcher, I want the scratch folder deleted when the session ends, however it ends, so that nothing piles up.
8. As the user, I want each session to hold its own Kaneo key, deleted at the end, so that no key outlives its job.
9. As the watcher, I want a failed start to clean up its key, note and folder and give its own error, so that a failure leaves nothing behind.

Watching it
10. As the watcher, I want each poll to say at once whether the session is running or ended, so that a slow session never blocks me.
11. As the watcher, I want the time of the last activity, so that I can tell when a session has gone quiet.
12. As the watcher, I want to stop a session and everything it started, so that nothing keeps running.
13. As the watcher, I want the session to count as ended only when its process has gone, so that an early report in the output is not taken for the end.

Measuring context
14. As the user, I want each session's peak context, so that I know how close a task came to being too big.
15. As the user, I want each compaction counted, with the size before it, so that I know when details were lost.
16. As the watcher, I want these figures while the session runs, so that slice 6 can act before it is too late.
17. As the user, I want an unknown window size reported as unknown, so that no percentage is made up.

Reading the end
18. As the decision logic, I want the raw facts of the end (exit code, signal, error text, final report), so that I can tell a usage limit from a crash.
19. As the watcher, I want a missing, an uncommitted and an unfinished handoff refused separately, so that the role is told which it was.
20. As the watcher, I want the tokens and cost of every session, a crashed one included where the log has them, so that the card's total is right.

Checking the work
21. As the user, I want proof that a test ran and failed before any code changed, so that "test first" is a fact.
22. As the user, I want an edit made by a script to count like any other, so that the check cannot be passed by accident.
23. As the Tech lead, I want to name each task's test files in the plan, so that nobody guesses which files are tests.
24. As the user, I want work that changed after its last passing test refused, so that what is saved is what was tested.
25. As the user, I want a chore's tests to pass before the first change and after the last, so that a refactor changes no behaviour.
26. As the user, I want only runs with a clear result accepted, so that a hidden failure is never taken for a pass.
27. As the user, I want each gate the Check lists to have really run with the result it claims.
28. As the user, I want the Investigator's commands to have really run, and its reproducing command to have failed.
29. As the user, I want proof that each role loaded the skills it was told to load.
30. As a role retried after a crash, I want proof from the earlier session on the same task to count, so that good work is not redone.
31. As the user, I want helper agents' commands to count, so that work done through them is checked too.
32. As the user, I want a missing or unreadable log reported as a broken tool, so that a role is not blamed for it.
33. As a refused role, I want to know the line, what I ran, why it does not count and what to run, so that I get it right the second time.

The board
34. As the user, I want roles unable to move, label or comment on cards, so that the board says only what temper decided.
35. As a role that tries, I want to be told to use my handoff, so that I know where to put it.
36. As the user, I want today's watcher to keep working until slice 6 replaces it.

## Implementation Decisions

**The role session.** One module starts a session and returns a handle with `poll`, `stop` and the session's identity. It takes the model as an input: choosing it is slice 4's. It takes the slice 3 `Invocation` and `Note` and builds nothing of those formats itself.

**Formats go only through the core.** Handoffs are read with `readHandoff`, notes written with `noteText`, start messages built with `startMessage`. Each of `Invocation`, `HandoffFacts` and `Note` is filled in one place, because slice 4 is adding fields to them. Key names come from the core's constants.

**Files and paths.** The note is written in the card's `.scratch/<slug>/notes/`, named like the handoff, and is not committed. The handoff is read as committed on the card's branch.

**The session's environment** follows today's card sessions: the guard and Safety Net, the user's settings only, no secrets in the environment, its own key file, the git hooks. Code both need is shared, not copied. `TMPDIR` is added for role sessions only.

**The file record.** A hook in the role session's settings runs before each Bash command. It records, by tool-call id, which files differ from the commit the round started at, and the contents hash of each. It leaves out `.scratch/` and files git ignores. It is stored in the watcher's state folder, which the guard already stops a session from writing to. Once the hook cannot record, the check reports a broken tool.

**The log reader** turns a session's log, helper agents' included, into a list of commands with their results, plus the skills loaded. It joins each command to the file record by tool-call id. Facts confirmed in a real headless session: a failed command is an error result starting `Exit code <n>`; a pipe turns a failure into a success; a background run logs no result; a search that finds nothing exits non-zero but is not logged as an error, and is marked as "no match".

**A run counts as proof** when the written command is the last thing in its Bash call, with only a change of folder or variable settings before it. Whitespace is ignored. Each way of failing this has its own reason.

**The checks**, as one pure function over the handoff, the plan's task, the runs and the committed files:
- Skills: every skill the role's table names was loaded in this session.
- `test-failed-before-code` (today `red`): each command ran and failed with its test file already new or changed; at least one of these runs came before any code file had changed.
- `test-passed-after-code` (today `tests`): each command passed on exactly the contents that were committed. For a chore, each also passed before any file changed.
- `gates`: each ran on the committed contents, with the result its verdict allows.
- Investigator: each evidence command ran, and `reproduce` failed.
- Stuck: the named command ran.
- A code file is any file not under the task's `Tests:`.

**The result of an end** is one of: an accepted handoff, a refusal with its reason, or a broken tool with its reason. A usage limit is not judged here.

**Context.** Peak is the largest prompt of the main session; helper agents have their own context. The window comes from the session's final report. Compactions come from Claude Code's `compact_boundary` events.

**The plan format** gains `- Tests: <path>, <path>` per task, each also under `Files:`. The Tech lead's brief and examples follow.

**Slice 3's findings:** a Reviewer's invocation must have `reviewRange`, by its type. Changed files leave out `.scratch/`.

**The guard** gains a required setting that says whether a session may write to the board. Role sessions may not. Today's card sessions may, until slice 6 deletes them.

**Asked of slice 4:** the key renames and the required `summary:` line. This slice does them if slice 4 declines.

## Testing Decisions

A good test drives a real seam and checks what comes out, not how. Every refusal test checks the reason given.

1. **The main seam: a role session, from start to its result,** with a fake `claude` in a real git repo. The fake misbehaves: it crashes, hangs, never writes a handoff, writes a bad one, leaves it uncommitted, compacts, reports twice, has no log, or edits through a script. Two cases the user asked for by name:
   - **It compacts its context:** the fake emits a `compact_boundary` event with its `pre_tokens`. temper records the compaction with that size, and the peak context is at least that size, both while the session runs and at its end.
   - **Its log is missing or cannot be read:** one test for each. The result is a broken tool with its reason, never a refused handoff, even when the handoff itself is good.

   Prior art: `test/session.test.mjs` and the watcher tests' fake `claude`, which is extended.
2. **The pure checks,** as plain data in and a verdict out, for every rule above. Prior art: `test/team-*.test.ts`.
3. **Contract tests at each join:** every role's example handoff passes the checks with a matching log; the log reader reads a log captured from real Claude Code; a refusal reaches the next note unchanged; every start message names every path the session is given.
4. **The guard:** each board write verb is refused for a role and allowed for a card session. Prior art: `test/guard.test.mjs`.
5. **Old bugs in this slice's code:** 28 (roles can write to the board), and 12's part here (a start that dies leaves nothing behind and can be found again).

**Live test before the PR,** on snrdev-temper-01, only after the user says so: each role is started by this code on temper-rig-ts, its handoff is read back and checked, and peak context, compactions, the hook's delay and cost are written on TEMPER-108.

## Out of Scope

- Calling any of this from the watcher, the card's comments, the memory warning, and stopping and splitting an overfull task (slice 6).
- Choosing the next step or the model, and recognising a usage limit (slice 4).
- Clearing folders left by a killed watcher at start-up (slice 6, noted on TEMPER-109).
- The report on context sizes (slice 10).
- Judging whether a test is a good one, or failed for the right reason (the Reviewer).

## Further Notes

- **Known gaps:** a role that hides its code, runs the test and puts the code back is not caught. A change to a file git ignores is not seen.
- **Size:** about 600 to 700 lines of code, over the 400-line guide. It stays one PR (user).
- **Code standard:** readable without comments, clear names, existing conventions, no eslint-disable, no shims. Any breach blocks. If something cannot be done properly, stop and tell the user.
- **Slice 4 runs at the same time.** If it merges first, merge `origin/main` before the live test and rerun the gates. If this slice merges first, write on TEMPER-107 what it relies on in the formats.
- **At the end,** write on TEMPER-109 what slice 6 needs.
