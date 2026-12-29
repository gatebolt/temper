# Minor findings, for the whole-branch review

| # | Task | Where | What | Decision |
|---|---|---|---|---|
| 1 | 1 | `restored-card.ts`, `workIsGone` | "Built so far" says to look at the card's branch, right after "What happened" says that the branch is gone | |
| 2 | 1 | `needs-you.ts`, `needsYouText` | The room for `happened` can go below zero when held sub-tickets have very long names (6 of 700 characters), and the board then cuts the choices | |
| 3 | 1 | `needs-you.ts`, `needsYouText` | The closing fence isn't counted in the room. It only matters for a fence of about 70 backticks with a cut `also` | |
| 4 | 1 | `built-so-far.ts`, `tasksToBuild` | The filter on `droppedTasks` does nothing on a card that isn't split | |
| 5 | 1 | `stops.ts` | The empty line before `type WentWrong` is gone | |
| 6 | 1 | `team-card-build.test.mjs` | The check of "the design" stands in the test about events.log, so a failure names the wrong thing | |
| 7 | 1 | `team-gates-on-main.test.mjs:40` | Writes out by hand what the helper `goOnText` gives | |
| 8 | 2 | `user-moves.ts:33`, `workflow.ts:93` | A started card whose type label is taken off is never picked up, and nobody is told. Older than this work, and the same for a Story | |
| 9 | 2 | `restored-card.ts`, `problemWithoutPlace` | A started card with lost PROGRESS and an unknown type gets the texts of a card that never started, with "Build it as a Story" recommended | |
| 10 | 2 | `watch-card-types.test.mjs` | "Killed while its Architect worked" keeps the label, so it doesn't prove that the type comes from PROGRESS. Another test does | |
