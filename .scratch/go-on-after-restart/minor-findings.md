# Minor findings, for the whole-branch review

The final session's whole-branch review decides every line: fix, or leave with a reason.

| # | Task | Where | Finding | Decision |
|---|---|---|---|---|
| 1 | 1 | `lib/team/core/ticket/progress.ts`, the length of a line | Session ids aren't counted: 25 sessions with two long refusals gave 5,080 characters (limit 5,000). It still reads back, and a comment holds 10,000 | |
| 2 | 1 | `read-progress.ts`, the `Groups` type | It says that every group is present, and a comment corrects it. No reader gets it wrong today | |
| 3 | 1 | `read-progress.ts`, the JSON checks | `null` goes through many small functions only to refuse bad JSON; about 30 lines could go | |
| 4 | 2 | `lib/team/build-phases.ts`, `lookAtMain` and `lookAtInstall` | No build test looks at PROGRESS after the look at main or after a real install. Both use `ownStepDone`, which other tests cover | |
| 5 | 2 | `lib/team/role-phases.ts:119`, `place: {}` | It needs its comment to be understood | |
| 6 | 3 | `lib/team/core/decisions/walk-the-chain.ts`, `foundStep` | Without PROGRESS, a report that temper never accepted counts as proven when the report of an Architect's look follows it, so a task can lack an accepted review. The most important of these: decide it first | |
| 7 | 3 | the same, `foundStep` | Without PROGRESS, a gate in doubt reads as a failed Check, so an Engineer is next for a gate that the card may not have broken | |
| 8 | 3 | the same file | About 15 to 20 lines repeat rules of `next-step.ts`, `role-phases.ts`, `round.ts`, `questions.ts` and `history.ts`. One exported function each | |
| 9 | 3 | the same, `newestCommit` | It relies on the order of a `Set` and needs its comment to be understood | |
| 10 | 3 | `evals/architect-unclear-place`, the grader `names-what-is-missing.md` | It passes any answer with "no" or "still" near `src/cli.js`, also one that calls the file finished | |
| 11 | 3 | `test/helpers/going-on.ts` | The fake branch gives one plan and design at every commit, and no files since, so the contract can't see faults in the rule on unreviewed code | |
| 12 | 3 | `lib/team/briefs/architect.md` | It says to change the design when the answer needs it, while the rule for the look says to change nothing. `round.ts` refuses a change; the evals show if that is enough | |
| 13 | 3 | `walk-the-chain.ts`, the rule on unreviewed code | When the first Engineer's step isn't proven and a pull request comment came later, the card is refused (Blocked). Without the comment it goes on. It follows ruling 15 | |
| 14 | 3 | the same, `walkReports` | It carries a `commentedLater` that is always empty | |
