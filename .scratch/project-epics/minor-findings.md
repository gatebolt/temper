# Minor findings

The whole-branch review in the final session decides each line: fix, or leave with a reason.

| # | Task | Where | Finding | Decision |
|---|---|---|---|---|
| 1 | 1 | `lib/team/restored-card.ts:143-155` | When the base can't be found for a card that has a branch, the card says "already has the branch …" and hides the real reason (GitHub declined, for example) | |
| 2 | 1 | `lib/watch/project-branch.ts`, `listMissingParents` | A parent missed in two lists in a row Blocks a new card with an internal id in the text (read, not run) | |
| 3 | 1 | `lib/githost/github.ts:320` | A line of about 165 characters with a rule inside it. Task 2's split names it | |
| 4 | 1 | `lib/team/restored-card.ts` | A user's own branch for a ticket is enough to get a project branch made | |
| 5 | 1 | `lib/watch/pull-requests-again.ts` | On a new computer the record's base comes from the board, not from the pull request. Task 2 reads it from GitHub | |
| 6 | 2 | `lib/githost/gh.ts:12` | The signature of `run` is written out three times; `GhCalls['run']` would do | |
| 7 | 2 | `test/land.test.mjs`, "is Blocked at its first landing when others have pushed to its branch" | It has no record, while a card that the team built has one in phase `building`; without `isNoLongerTeamsDraft` it still passes. Track such a record first | |
| 8 | 2 | `lib/watch/pr-upkeep.ts`, `followBase` with `baseOf` | Upkeep can make a project branch: deleted on GitHub while the Initiative is open, it is made again from main and the ticket is merged into it. In upkeep, don't create a branch. Task 5's design looks at it first | |
| 9 | 2 | `lib/watch/pull-request-base.ts` | No test for a failure between the change of base and the record (probed, it works) | |
| 10 | 2 | `lib/land.ts:425` | `landCard` has 73 lines and complexity 29 (107 and 41 before) | |
| 11 | 2 | several | Names that still say main for any base: `pullRequestStoppedUntilMainIsRight`, `gatesOnMain`, `looksAtMain`, `waitsForMain` | |
| 12 | 2 | `test/github-merging.test.ts`, "a project branch that is the default branch of the repo is not merged into" | Says nothing about the reason; match `refused`, as its neighbours do | |
| 13 | 3 | `lib/team/core/project/tree-questions.ts:55` | The steps of a question are never cut: with 30 Epics without QA cards the text has 18,217 characters, Kaneo takes 10,000, and the choices can be lost (20 Epics fit). Name the first ten and "and N more" | |
| 14 | 3 | `test/team-project-tree.test.ts`, `test/team-journeys.test.ts` | About 15 rules that can be taken out with all tests green (the list is Minor 3 of the review of 3a: a Done Epic's `not-linked`, a card without a type, a ticket in lower case, `:---:` in the separator, and others) | |
| 15 | 3 | `lib/watch/project-tree.ts:43` | An Initiative with nothing left to build is freed with "Put right: temper goes on with this project", though nothing was put right. Task 5's design looks at it first, with a last QA card that is missing at the end | |
| 16 | 3 | `lib/build-queue.ts:22` | An untyped card of the user's own beside a QA card holds that QA card, and nobody is told. Task 6: a line in the README | |
| 17 | 3 | `lib/watch/project-tree.ts` | Each partial repair counts as a new mistake: linking five tickets with over a minute between them gives a new question after each. It ends by itself | |
| 18 | 3 | `lib/watch/project-tree.ts` | A question over 7,000 characters is asked once more after each restart; an archived card that temper had Blocked costs one request at each poll | |
| 19 | 3 | `lib/watch/status.ts` | `temper status` can leave out a card with an archived blocker while another is built | |
| 20 | 3 | `lib/watch/project-tree.ts` | A Blocked card with a mistake that the user moves back to Backlog unchanged is asked about again after a minute, as its tickets are in Ready. "Leave it for later" as a choice on a QA card would settle it | |
| 21 | 4 | `lib/watch/user-moves.ts:35` | Without the planned `awaitsDesign`: a question waits, temper restarts, another card is built and the tree gets a mistake, then Ready: temper asks about the tree before the design goes on. Nothing is lost. One condition | |
| 22 | 4 | `lib/team/project-design.ts:38` | The label failed and the user edits the design on the project branch before Ready, without a restart: their edit is replaced (it stays in git's history). Once the run has pushed, take any design there as kept | |
| 23 | 4 | `lib/watch/user-moves.ts` | The last ticket leaves Ready while the design's question waits: an answer moves the Initiative to In Progress and STATUS says that temper goes on, but nothing runs until a ticket is in Ready again | |
| 24 | 4 | text 5 in `lib/team/lost-work.ts` | It says that the work was only on another computer, also when it is the same one and the branch can't be proven; "Built so far" names a branch that is not on GitHub | |
| 25 | 4 | `lib/team/one-role-runs.ts`, `clearRun` | It deletes every `run/KAN-1-…` branch in temper's clone, not only the run's own name | |
| 26 | 4 | `test/watch-project-design.test.mjs` | "though the project branch is there already" doesn't fail without the `run/` filter, though it is named for that | |
| 27 | 4 | `lib/watch/settle-designs.ts:48` | Kaneo refuses the label and the user moves the Initiative to Backlog at that moment: it stays there, but STATUS says "temper builds the project's tickets" | |
| 28 | 4 | `lib/watch/settle-designs.ts`, `lib/land.ts` | `blockUnlessMoved` nearly repeats `blockWhereItIs`; a comment breaks in the middle of a sentence (lines 18-20); `lib/land.ts` has 549 lines (no cap there) and its worktree functions could stand on their own | |
| 29 | 4 | `lib/team/lost-work.ts:61-63` | A look at a Blocked card can push a project branch only to name it in a text; when GitHub declines that push, the user's answer gets no reply, only a log line. Look the branch up and never make it | |
| 30 | 4 | `evals/architect-cannot-follow-project/scaffold-case.sh` | **Before the evals run:** the project's design is on `origin/main` too; in a real repo it is only on the project branch. Commit it after `origin/main` is set | |
| 31 | 4 | `lib/team/card-branch.ts:18` | A design committed with CRLF under a `text` or `eol=crlf` rule can be refused untouched, and putting it back doesn't help | |
| 32 | 4 | `evals/architect-project-design/graders/no-task-list.md` | **Before the evals run:** it fails a good design with the heading `## Tasks I leave to the tickets`, as `[A-Z]\b` with the flag `i` matches any one-letter word. Drop that part | |
| 33 | 4 | `evals/architect-project-design/graders/` | **Before the evals run:** no grader checks "leave the details to the tickets"; a breakdown under `### EVAL-55` passes. One sentence in the `llm` grader | |
| 34 | 4 | `lib/team/worktree-safety.ts:33-41`, `lib/land.ts` | In the run's own folder in temper's clone, uncommitted work of the user's can still go at a new start: their branch in a bisect, detached by hand, or a rebase with an empty head-name. Very unlikely. Moving such a folder aside instead of deleting it would settle all of these. `lib/land.ts` has 568 lines (no cap there) | |
| 35 | 6 | `lib/tree-check.ts:27` | A blocker in another Initiative that is still in Grilling is taken as free: the check gives an order, but the real queue is empty for ever after the go. When the blocker is an Epic there, it says "This Epic is in no Initiative". Keep the cards above a blocker in the look | |
| 36 | 6 | `lib/tree-check.ts:59-68` | A ticket of an unknown type and a Story under a Story pass, though `whyNotBuildable` Blocks both; `docs-only` on a Story gives only "Put that right on the card", though `clashProblem` has the steps | |
| 37 | 6 | `commands/project.md`, `neverStart` | `ready-to-land` is not among the causes; `README.md:1437` has a "then" that refers to nothing | |
| 38 | 6 | `lib/team/briefs/shared.md:39` | It says that the handoff is in a folder that git ignores. `/temper:setup` refuses a repo that ignores `.scratch/`. A correction changes every eval prompt | |
| 39 | 5 | `lib/watch/project-prs.ts` | On a new computer, an Initiative in Blocked or Backlog isn't looked at: when its pull request was merged meanwhile, that shows only once the user moves it. Look once in these columns too, and follow only an ended one | |
| 40 | 5 | `lib/pull-request-end.ts:28` | The user merges and moves the Initiative to Done themselves: no `Merged:` note is written, so on a new computer a later move back sends it to Done once more. The second try works. Write the note as a comment when there is no move | |
| 41 | 5 | `lib/watch/project-prs.ts` | Seven safeguards that no test catches when taken out (review of 5a, Minor 5): `ALREADY_OPEN`, `columnOf` in `ask`, the second list in `askForBranch`, the bot's own id in `isEndDealtWith`, and three others | |
| 42 | 5 | `lib/watch/project-prs.ts` | A pull request that the user opened by hand from the project branch is followed as it is: `.scratch/` stays in it, and the text isn't temper's | |
| 43 | 5 | `lib/team/core/project/tree.ts` | An empty Epic inside another Epic, with nothing left to build, isn't asked about, and that project never ends | |
| 44 | 5 | `lib/watch/lasting-failure.ts` | Without a record the 15 minutes are counted in memory only: a restart starts them again | |
| 45 | 5 | `lib/watch/project-prs.ts` | The reply of the opening is lost, a ticket is added and the user merges, all before the next poll: that ticket's work stays on the project branch only. Very unlikely | |
| 46 | 5 | `lib/watch/lasting-failure.ts` | Failures of long ago count: four, then Backlog for hours, back, and one more: Blocked at once with "failed 5 times in a row". Drop the counts of Initiatives that are not looked at | |
| 47 | 5 | `lib/watch/project-upkeep.ts` | `temper status` shows nothing while the gates run on main with the project; and when the push fails for a passing reason, the gates run again at each poll | |
| 48 | 5 | `lib/watch/project-upkeep.ts`, `lib/team/made-cards.ts` | For a Chore in Backlog, each poll lists the board again and reads its history, and marks the board dirty | |
| 49 | 5 | `lib/team/made-cards.ts` | The QA card's note is lost when Kaneo fails between its move and the comment. And with `column: Backlog` no move is logged, so a Done `blocks` goes to Ready at each call: nobody asks for that yet, tasks 9 and 10 should know, or the type should not allow it | |
| 50 | 5 | `lib/watch/project-upkeep.ts` | Gates that couldn't run on main with the project: kept until a commit changes or temper restarts, and with a ready pull request only the log says so. `host.fetch()` at the start of `bringMainIn` has no test (without it the push would be rejected) | |
| 51 | 5 | `lib/watch/red-checks-card.ts` | The Initiative is moved to Backlog in the seconds while GitHub is asked: the Bug card is made all the same. Check `isProjectToFollow` on the card as read again | |
| 52 | 5 | `lib/watch/pr-upkeep.ts`, `isOnHold` | In Backlog with an unfinished ticket, STATUS isn't told that temper stopped, and the pull request stays ready for review | |
| 53 | 5 | `lib/watch/last-pull-request-facts.ts:31` | "Bugs found and fixed on the way" lists each Bug card that is Done, also one that the user moved to Done without a fix | |
| 54 | 5 | `README.md` | "Red sends it back to the team" has no exception for a project's last pull request; the table's "after two fixes" leaves out that temper also asks after one Bug card that is Done without a new commit | |
| 55 | 5 | `lib/team/core/project/made-cards.ts:25`, `markerIn` | An unclosed code block that the user writes above the marker still gives a second Chore | |
| 56 | 5 | `lib/watch/project-upkeep.ts`, `letGoOfHalfMade` | It moves a half-made Chore to Done also when the user had moved it to Grilling | |
| 57 | 5 | `lib/watch/project-upkeep.ts`, `lib/watch/red-checks-card.ts` | The user moves temper's Chore or Bug card under an Initiative in Backlog: the last QA card waits behind it in Ready, nothing starts, and nobody is asked. It is like any card that waits for one in Backlog, but the user may not expect it. Ask, or say why it stays | |
