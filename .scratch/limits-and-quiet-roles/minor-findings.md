# Minor findings, for the whole-branch review

| # | Task | Where | What | Decision |
|---|---|---|---|---|
| 1 | 1 | `lib/team/role-session.ts`, `errorTextOf` | a good result, then an error at the end: the crash says "it gave no error" | with task 2 |
| 2 | 1 | `README.md:929` | "crashes or ends without a report … two times" can be read as two rules | with task 2 |
| 3 | 1 | `lib/team/role-session.ts:17` | import order | with task 2 |
| 4 | 1 | `scripts/eval-case.ts:45` | "refused handoffs" for every failed try | with task 2 |
| 5 | 1 | `test/team-second-try.test.mjs` | the expected text is worked out from another one | |
| 6 | 1 | `test/team-crashed-role.test.mjs` | `cutOff` holds the `Crashed:` note | |
