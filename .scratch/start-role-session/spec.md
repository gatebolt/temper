# Spec: start one role session, read how it ended, measure its context (TEMPER-121, slice 4.2 of TEMPER-98)

The decisions are on TEMPER-121 and its comments, and on TEMPER-98. Where this spec and a card differ, the card wins.

## Problem Statement

temper is becoming a team: each role is its own short AI session that does one job. Slice 4.1 settled what each role is told and what it writes back. Nothing in temper can start a role yet. The 4.1 live test did it with a throwaway script.

Three things also go wrong with sessions started today:

- Nobody can see how full a session's context got, or whether it was compacted and lost details.
- A session has no temporary folder of its own, so a role that writes to `$TMPDIR/x` writes to `/x` and fails.
- A role can move, label or comment on cards, though only temper should.

## Solution

temper can start one role session without waiting for it, ask how it is doing, stop it, and get a full account of how it ended: exit, error, time, tokens, cost, peak context and every compaction. Whatever happens, it cleans up what it made. A role can read cards and cannot change them.

The watcher does not call this yet. Slice 4.4 (TEMPER-123) connects it.

## User Stories

Starting
1. As the watcher, I want to start any of the nine roles without waiting for it, so that I can carry on with other cards.
2. As the watcher, I want to choose the role, model, card, task, round and session id, so that the decisions stay with the caller.
3. As a role, I want my start message to be the one the 4.1 formats build, so that I am told exactly what to do and write.
4. As a role with a note, I want the note in place before I start, at the path my start message gives, so that I know why I am running.
5. As a role without a note, I want no note file and no mention of one, so that I do not look for it.
6. As a role, I want `TMPDIR` to be my own empty folder, so that my throwaway files have a safe place.
7. As the user, I want each session to have its own board key, so that no key outlives its job.
8. As the user, I want a role session to have the same guard, Safety Net, git identity and secret-free environment as today's card sessions, so that nothing gets less safe.
9. As the watcher, I want a start that fails to say why and leave nothing behind, so that a failure needs no cleaning up.
10. As the watcher, I want a missing `claude` told apart from any other failed start, so that it is reported as today.
11. As the watcher, I want a worktree that does not exist refused before anything is made, so that the mistake is clear.

Watching and stopping
12. As the watcher, I want to ask at any time whether a session is running or has ended, and be answered at once.
13. As the watcher, I want the time of its last activity, so that a later slice can tell when it goes quiet.
14. As the watcher, I want its context figures while it runs, so that a later slice can act in time.
15. As the watcher, I want to stop a session and everything it started, so that nothing keeps running.
16. As the watcher, I want stopping twice, or stopping one that has ended, to be harmless.
17. As the watcher, I want a session to count as ended only when its process has gone and its clean-up is done, so that a report printed early is not taken for the end.

Reading the end
18. As the watcher, I want the exit code or signal, so that I can tell a crash from a normal end.
19. As the watcher, I want to know that I stopped it myself, so that a stop is not taken for a crash.
20. As the user, I want the error text when there is one, with secrets redacted, so that I can see what went wrong.
21. As the user, I want tokens and cost for every session, and the tokens of a crashed one when its log has them, so that the card's total is right.
22. As the user, I want the start and end times and the versions used.
23. As the user, I want everything the card needs handed to the caller, so that the card can hold all the history (TEMPER-98).

Measuring context
24. As the user, I want the peak context of the main session, so that I know how close a job came to being too big.
25. As the user, I want helper agents left out of that figure, because each has its own context.
26. As the user, I want every compaction recorded with the size before it, so that I know when details could have been lost.
27. As the user, I want the model's window when it is known and "unknown" when it is not, so that no percentage is made up.

Cleaning up
28. As the user, I want the note file, the temporary folder and the key removed however the session ends, so that nothing piles up and no later role reads an old note.
29. As the watcher, I want one clean-up step that fails to be reported and not stop the others.

The board
30. As the user, I want a role refused when it moves, labels, comments on, creates or changes a card, so that the board says only what temper decided.
31. As a role that tries, I want to be told to put it in my handoff, so that I know where it goes.
32. As the user, I want that to hold however the board command is started, so that it cannot be passed by accident.
33. As the user, I want today's card sessions to keep changing their own cards until slice 4.4 deletes them.

## Implementation Decisions

- **One module starts a role** and returns a handle: the order it was given, a poll that answers at once, and a stop. The start message, the note and the handoff path come only from the 4.1 core; nothing here writes those formats.
- **The caller supplies** the worktree, the model and a session id never used before. A session id cannot be reused.
- **The ended result** carries: how the process ended (exit code or signal, whether temper stopped it, whether its final report was an error, the error text), start and end times, tokens and cost, versions, context, and the record of its keys, never their values. The start message and the note are available to the caller too.
- **Context** is the main session's largest prompt: input, cache-read and cache-creation tokens of one reply. A compaction's size before counts towards the peak. The window comes from the session's final report, for the main session's model. A session that dies first has an unknown window.
- **Compactions** are read from Claude Code's `compact_boundary` message and its `compact_metadata.pre_tokens`, the shape in its published documentation.
- **A final report can be followed by more work.** Only one with nothing after it says how the session ended.
- **The shared session setup is moved, not copied:** wrappers, hooks, git identity, settings, arguments and environment. Today's card sessions and role sessions both use it. A role adds its model and `TMPDIR`; card sessions do not get `TMPDIR`, because slice 4.4 deletes them.
- **The guard's context must say whether a session may write to the board.** It is required, with no default: a context without it is malformed and refused. Roles read only, from a list of allowed read commands, so a command added later stays closed. Card sessions may write.
- **The refusal says:** only temper changes the board, and what the role wants to say goes in its handoff.
- **A note lives** in the card's scratch folder under `notes/`, named like the handoff, and is never committed by temper. It is removed when the session ends.
- **A key is held before its file is written,** so a failed write still leaves a key that can be deleted.
- **No backward compatibility,** no optional settings kept for old callers, and no toggle.

## Testing Decisions

A good test drives a real seam and checks what comes out, not how. Each new test is seen failing before the code exists, and each refusal test checks the reason given.

1. **The main seam: a role session from start to end,** with a fake `claude` run as a real process in a real git repo, and the fake Kaneo the key tests use. The fake misbehaves: it crashes, hangs, ignores a polite stop, leaves a child running, prints broken lines, reports and then carries on, reports an error, compacts, compacts with no size given, and dies before its final report. Prior art: the session and watcher tests and their fake `claude`, which is extended.
2. **The guard's decision,** an existing seam: every board write is refused for a role and allowed for a card session, directly and through each launcher the guard knows; a context that does not say is refused. Prior art: the guard tests.
3. **Contract tests at the joins:**
   - every one of the nine roles starts, and the fake receives the exact start message the core builds;
   - every path the start message names is where the file really is;
   - the settings a role session is given make the real guard refuse a board write;
   - a real captured stream gives the right peak and window. The compaction message in the tests is checked against the one captured in the live test.
4. **Today's card sessions** keep their existing tests, unchanged in what they expect, to show that the move changed nothing.

**Live test, before the pull request,** on snrdev-temper-01 against temper-rig-ts, using the new code:
- each of the nine roles starts once, and its ending, peak context and any compaction are read back;
- a tenth session, on Sonnet, is made to compact by setting `CLAUDE_CODE_AUTO_COMPACT_WINDOW` to 100000 in its environment, and temper must record it. If it cannot be forced, the result says so;
- no card may be running there. The VM's watcher is stopped first and started again after, because starting a key manager deletes the host's other session keys;
- nothing changes on incus1, `--yes` is never used, and no prompt is answered for the user;
- results and cost are written on TEMPER-121.

## Out of Scope

- Checking a handoff, its proof or its skills, and the facts that needs: the round's start commit, earlier session ids, and the Engineer's handoff path for the Reviewer (4.3, TEMPER-122).
- Calling this from the watcher, choosing the next role or model, installing packages, and putting the history on the card (4.4, TEMPER-123).
- Keeping a role's first job when it is started again (4.5, TEMPER-124), and questions and answers (4.6, TEMPER-125).
- Recognising a usage limit, a login or billing problem or a quiet session, and picking up sessions left by a killed watcher (4.7, TEMPER-126).
- Acting on context: the 60% warning, and stopping and splitting (4.8, TEMPER-127).

## Further Notes

- **Size:** at most 400 lines of code, tests not counted. The archived version of this part is roughly 600 added lines, about 100 of them moved. The plan gives the real count at the start line, and proposes a split if it is over.
- **Code standard, any breach blocks:** readable without comments, names that say what they do, existing conventions, nothing invented, no eslint-disable, no shims, no shortcuts.
- **Archived code** is a starting point and is not trusted: every line is checked against the card.
- **At the end:** write what 4.3 needs on TEMPER-122.
