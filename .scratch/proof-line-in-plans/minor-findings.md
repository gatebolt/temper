# Minor findings, for the whole-branch review to decide

| # | Task | Where | Finding | Decision |
|---|---|---|---|---|
| 1 | 1 | `lib/team/core/decisions/walk-the-reports.ts:73` | Without PROGRESS, an accepted old plan followed at once by an Architect's report counts as not accepted. Nothing on the branch tells the two apart (ruling 11). | |
| 2 | 1 | `lib/team/core/decisions/branch-texts.ts:51-55` | `planAt` reads the plan twice. Read it once, and share the wording with `readFrom`. | |
| 3 | 1 | `test/team-restored-card.test.mjs:396` | Four new tests took 11 to 45 seconds each on a busy Mac. Look at their time in CI. | |
