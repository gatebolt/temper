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
| 11 | 3 | `roles/architect.ts:198`, `rules.ts:155` | An Architect that looks for a lost place on a Bug is shown an example that answers a Tech lead. Its keys and rules are right | |
| 12 | 3 | `rules-beyond-keys.ts:35,50`, the briefs | "A file that the design doesn't name, ask the Architect" can be read as every file on a Bug without a design: extra sessions, no stop. Watch it in the live test | |
| 13 | 3 | a Bug without a design | When the Check blocks later on a file that a decision allowed, the Architect is asked once more. It ends well | |
| 14 | 3 | `rules.ts`, `questionRule` | The Investigator reads "one item for each thing you tried" and "one question each, on one line": they pull against each other. Code takes both | |
| 15 | 3 | `roles/engineer.ts:50` | The key list still explains `outside-design` as "files the fix needs that the design does not name", also on a Bug without a design. Goes with 12 | |
| 16 | 4 | `ticket/story.ts:49` | A new docs-only card's STATUS says "next: the Architect" until the first role starts. Older than this work, and already wrong for a Bug. `turnInWords(nextStep(...))` of the events at the start would be right | |
| 17 | 4 | `team-docs-only-steps.test.ts` | No case has a gate in doubt on the docs-only route. A probe showed that it works | |
| 18 | 5 | `docs-only-steps.ts`, `docsOnlyStep` | Red CI, then a comment; the CI round finds that code is needed; Ready without an answer: the next note has only the comment, and the CI finding is gone until CI is red again. Its own finding first when the newest round wasn't about comments | |
| 19 | 5 | `lib/watch/pr-comments.ts:130`, `sayReady` | After a restart, when the card can't be read back, the last reply names the Tech lead on a docs-only pull request. By reading, not probed | |
| 20 | 5 | `rules-beyond-keys.ts:268`, `:270` | On a round about comments, "When you find nothing to change, ask the user" stands beside "Say no change when nothing must change". The first is only meant while no doc has changed | |
| 21 | 5 | `roles/tech-writer.ts`, `commentsProblem` | A blocking finding beside a changed doc is accepted, though the rule says to change nothing. Nothing is lost | |
| 22 | 5 | `walk-the-reports.ts` | PROGRESS lost, and `docs-only` put on a plain Chore after its build began: the team goes on, but the Architect and the Tech lead read that the Tech writer built it alone. A design as the first report could mean "not docs-only" | |
| 23 | 5 | `walk-the-reports.ts`, `stepsUpTo` | PROGRESS lost or a rebase after the label came off, and the Architect first asked the Researcher: its first report has no design, so the card is left to the user with all of the team's work. It stops safely | |
| 24 | 5 | `pull-request-replies.ts:39-50` | After comments from before the label came off, every Engineer's task posts a "changed" reply of its own on GitHub. Only rounds on the whole card should | |
| 25 | 5 | `walk-the-chain.ts:65` | `{ ...LEFT_DOCS_ONLY, docsOnly: true }` says "left docs-only" where it means "started as docs-only". A constant of its own reads better | |
| 26 | 6 | `restored-card.ts:206`, `claim.ts:102` | PROGRESS lost, a pushed branch without a report, and `docs-only` put on since: the card is asked about the labels and "Built so far: Nothing yet", and only then about the old branch. It is Blocked either way. Look for the branch before the clash | |
| 27 | 6 | `conventional.ts:5`, `built-as.ts:5`, `type-stops.ts:15` | The same type three times. Export it from `built-as.ts` | |
| 28 | 6 | `conventional.ts:7` | The comment says that a Chore is `refactor`; a docs-only Chore is `docs` | |
| 29 | 6 | `watch-docs-only-without-qa.test.mjs:12` | Three sessions copied from `watch-left-docs-only.test.mjs`. Move them to `helpers/fix-sessions.mjs` | |
| 30 | 7 | `choices.ts`, `START_AGAIN`, `FROM_NEW_CARD` | They don't say to put `docs-only` on the new card too, so the whole team would build it. Only the README says it | |
| 31 | 7 | README, "Docs-only Chores" | "The two labels don't go together" names only one label before it. Say "`docs-only` doesn't go with the card's type label" | |
| 32 | 7 | README, same section | "That is also so when you took the label off and the Architect has started" is hard to follow. "The same happens when you take the label off, the Architect starts, and you put it back." | |
| 33 | 7 | README, "What temper builds today" | Doesn't say that a started card goes on as the type it was started as when its type label changes, while its title follows the new label | |
| 34 | 7 | `evals-layout.test.ts`, "the new eval repos behave as their cards need" | The `npm run` assertions also pass when `npm` can't start. Look for "Missing script" in stderr | |
| 35 | 7 | `evals/tech-writer-docs-only/graders/shows-the-command.md` | Refuses a right README with `node src/cli.js <name>` or only `npx greet Ada`. Look here first when that eval fails | |
