# Minor findings, for the whole-branch review

The final session's whole-branch review decides every line: fix, or leave with a reason.

| # | Task | Where | Finding | Decision |
|---|---|---|---|---|
| 1 | 1 | `lib/team/core/ticket/progress.ts`, the length of a line | Session ids aren't counted: 25 sessions with two long refusals gave 5,080 characters (limit 5,000). It still reads back, and a comment holds 10,000 | |
| 2 | 1 | `read-progress.ts`, the `Groups` type | It says that every group is present, and a comment corrects it. No reader gets it wrong today | |
| 3 | 1 | `read-progress.ts`, the JSON checks | `null` goes through many small functions only to refuse bad JSON; about 30 lines could go | |
| 4 | 2 | `lib/team/build-phases.ts`, `lookAtMain` and `lookAtInstall` | No build test looks at PROGRESS after the look at main or after a real install. Both use `ownStepDone`, which other tests cover | |
| 5 | 2 | `lib/team/role-phases.ts:119`, `place: {}` | It needs its comment to be understood | |
