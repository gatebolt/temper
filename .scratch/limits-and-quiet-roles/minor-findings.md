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
