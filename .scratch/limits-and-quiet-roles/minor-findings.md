# Minor findings, for the whole-branch review

| # | Task | Where | What | Decision |
|---|---|---|---|---|
| 1 | 1 | `lib/team/role-session.ts`, `errorTextOf` | a good result, then an error at the end: the crash says "it gave no error" | with task 2 |
| 2 | 1 | `README.md:929` | "crashes or ends without a report … two times" can be read as two rules | with task 2 |
| 3 | 1 | `lib/team/role-session.ts:17` | import order | with task 2 |
| 4 | 1 | `scripts/eval-case.ts:45` | "refused handoffs" for every failed try | with task 2 |
| 5 | 1 | `test/team-second-try.test.mjs` | the expected text is worked out from another one | |
| 6 | 1 | `test/team-crashed-role.test.mjs` | `cutOff` holds the `Crashed:` note | |
| 7 | 2 | `lib/team/core/decisions/claude-trouble.ts`, `goOnAfterWait` | after nearly 3 days of outage the list of sessions is longer than one comment, and PROGRESS no longer reads back | |
| 8 | 2 | `lib/team/waiting-for-claude.ts`, `goOn` | each try in an outage commits a note and adds to NOTES, REPORTS and STATUS, up to about 96 a day; the pushes can start CI | |
| 9 | 2 | `lib/team/core/decisions/questions.ts`, `withWordOfUser` | also used for `claude-back`, where the user said nothing | |
| 10 | 2 | `lib/team/round.ts`, `whyTriedAgain` | without a transcript of the session that met the limit, PROGRESS says "its last session crashed" (by reading only) | |
| 11 | 2 | `test/watch-claude-trouble.test.mjs` | no test has `columnOf` fail while the card is not listed | |
| 12 | 2 | NEEDS YOU after a stop during a wait | says "while the Engineer was at work" | |
| 13 | 2 | `lib/watch/cycle.ts`, `mayClaimNext` | the old STATUS stays while temper is paused or Safety Net isn't ready | |
| 14 | 2 | `lib/watch/building.ts:47` | records of deleted or unwatched cards stay until temper restarts; harmless | |
| 15 | 2 | `lib/watch/cycle.ts:76`, `mayClaimNext` | the name reads as a question, but it writes | |
| 16 | 2 | `lib/watch/building.ts:49` | a finished card's `Next:` becomes "goes on where it stopped" | |
| 17 | 2 | `lib/watch/building.ts:36` | no new test needs the ticket in the record (by reading) | |
| 18 | 2 | `test/team-pr-replies-build.test.mjs`, `test/watch-claude-trouble.test.mjs` | both are over 400 lines | |
| 19 | 2 | `lib/team/role-phases.ts`, `announce` | in a first build STATUS can name the next role without the pull request link, usually for up to a minute (found with the flaky test) | |
