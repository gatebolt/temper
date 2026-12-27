# Minor findings, for the whole-branch review

The final session's whole-branch review decides every line: fix, or leave with a reason.

| # | Task | Where | Finding | Decision |
|---|---|---|---|---|
| 1 | 1 | `lib/team/core/ticket/progress.ts`, the length of a line | Session ids aren't counted: 25 sessions with two long refusals gave 5,080 characters (limit 5,000). It still reads back, and a comment holds 10,000 | leave |
| 2 | 1 | `read-progress.ts`, the `Groups` type | It says that every group is present, and a comment corrects it. No reader gets it wrong today | leave |
| 3 | 1 | `read-progress.ts`, the JSON checks | `null` goes through many small functions only to refuse bad JSON; about 30 lines could go | later |
| 4 | 2 | `lib/team/build-phases.ts`, `lookAtMain` and `lookAtInstall` | No build test looks at PROGRESS after the look at main or after a real install. Both use `ownStepDone`, which other tests cover | leave |
| 5 | 2 | `lib/team/role-phases.ts:119`, `place: {}` | It needs its comment to be understood | leave |
| 6 | 3 | `lib/team/core/decisions/walk-the-chain.ts`, `foundStep` | Without PROGRESS, a report that temper never accepted counts as proven when the report of an Architect's look follows it, so a task can lack an accepted review. The most important of these: decide it first | fixed |
| 7 | 3 | the same, `foundStep` | Without PROGRESS, a gate in doubt reads as a failed Check, so an Engineer is next for a gate that the card may not have broken | later |
| 8 | 3 | the same file | About 15 to 20 lines repeat rules of `next-step.ts`, `role-phases.ts`, `round.ts`, `questions.ts` and `history.ts`. One exported function each | later |
| 9 | 3 | the same, `newestCommit` | It relies on the order of a `Set` and needs its comment to be understood | leave |
| 10 | 3 | `evals/architect-unclear-place`, the grader `names-what-is-missing.md` | It passes any answer with "no" or "still" near `src/cli.js`, also one that calls the file finished | later |
| 11 | 3 | `test/helpers/going-on.ts` | The fake branch gives one plan and design at every commit, and no files since, so the contract can't see faults in the rule on unreviewed code | leave |
| 12 | 3 | `lib/team/briefs/architect.md` | It says to change the design when the answer needs it, while the rule for the look says to change nothing. `round.ts` refuses a change; the evals show if that is enough | leave |
| 13 | 3 | `walk-the-chain.ts`, the rule on unreviewed code | When the first Engineer's step isn't proven and a pull request comment came later, the card is refused (Blocked). Without the comment it goes on. It follows ruling 15 | later |
| 14 | 3 | the same, `walkReports` | It carries a `commentedLater` that is always empty | leave |
| 15 | 4a | `lib/team/core/decisions/restored-place.ts`, `eventsToGoOnFrom` | A role at work that isn't next on a clear walk skips the rule that no code goes unreviewed. Only a PROGRESS from another version of temper, or an edited one, gets there. Decide it with 6 | later |
| 16 | 4a | `lib/team/restored-card.ts`, `restoreCard` | A Ready card with a closed pull request, or whose GitHub call fails, is cleaned up, read and looked up again at every poll while another card is built | later |
| 17 | 4a | `lib/team/core/retry-note.ts`, `cutOffText` | "its work, which is on the branch" isn't true when the files could not be saved | fixed |
| 18 | 4a | `lib/team/build-phases.ts`, `withSessionsHere` | The next `now:` line of PROGRESS no longer names the sessions that this machine lacks | leave |
| 19 | 4a | `lib/team/card-worktree.ts:126` | `--force --force` also removes an entry that a user locked, when its folder is away. The second one only when it is half-made | fixed |
| 20 | 4a | `lib/watch/user-moves.ts:121` | With an `Answer:` and a closed pull request, the card says that temper has no work of the team, though the branch is there | leave |
| 21 | 4a | several files | 35 to 45 lines could go: the list is at the end of review-4a.md | later |
| 22 | 4a | `lib/team/card-ticket.ts`, `writeProgress` | Without a story file, a card that ends in Blocked can keep the STATUS "temper is getting the card ready". Add `temperStopped('and the card waits for you')` to that story | fixed |
| 23 | 4a | the same function | Without a story file, a PROGRESS of more than one part, and Kaneo failing between the parts, the next poll finds the place unclear. Nothing is lost | leave |
| 24 | 4a | `restored-place.ts`, `commitAtStop`, and its table in `test/team-restored-place.test.ts` | The row "the clone's tip, when the commit on the card is not in the branch" names a case that can't happen any more | leave |
| 25 | 4b | `restored-card.ts:97`, `lib/watch/user-moves.ts:31` | `notSaved` is lost when the card is in Ready, or when the first try fails after PROGRESS says `stopped`. The user isn't told why files could not be committed | later |
| 26 | 4b | `cut-off-card.ts:52`, `workerOfLastStop` | With `place-unclear` after the stop, a second try says "between two steps" though a role was at work | leave |
| 27 | 4b | the same function | It says "stopped while X was at work" of a normal stop that was killed before its NEEDS YOU. The real reason is then only in REPORTS | leave |
| 28 | 4b | `closing.ts:98` | With an open question, the error that stopped temper is not in NEEDS YOU | later |
| 29 | 4b | the cut-off's upload | Every failed try uploads the whole log again. A long fault leaves many copies | later |
| 30 | 4b | `cut-off-card.ts:40` | `card.column` becomes Blocked also when `close` found the card moved or deleted. Wrong until the next poll | leave |
| 31 | 4b | `lib/watch/forbidden.ts:51` | The note says "Kaneo fails on this card" when it was storage | leave |
| 32 | 4b | `README.md:979` | "A card that only waited in In Progress is Blocked once more" isn't true of a card that the user dragged there | fixed |
| 33 | 4b | `README.md:984` and `994` | "What you can do depends on where it stopped" now stands under "After a restart or a crash". Move the new section after it. One line is far too wide | fixed |
| 34 | 4b | `lib/watch/pr-comments.ts:73` | A comment still says that such a card "was lost by a restart" | fixed |
| 35 | 4b | `test/watch-cut-off.test.mjs` | `Kaneo fails at each write` has no second card on the board | leave |
| 36 | 4b | `claim.ts:121`, `user-moves.ts:117`, `cut-off-card.ts:70` | About 10 lines could go: the list is at the end of review-4b.md | later |
| 37 | 4b | `restored-card.ts:70` | A computer that is used again can have an old story file. When Kaneo also refuses a write for good there, the older place is used. Use the file only when its `build started` isn't older than the card's | later |
| 38 | 4b | `standingNeedsYou` | A question that was read is asked once more when temper had moved the card to In Progress, was killed, and the user moved it back to Ready while temper was off | leave |
| 39 | 4b | `restored-card.ts:41` | For a card in Ready, `unsaved` goes only to the log. Decide it with 25 | later |
| 40 | 4b | `test/team-stopped-cards.test.mjs` | No plain test of `goOnWith` with `ask-user` for a card held for another reason in the same run | leave |
| 41 | 4b | `cut-off-card.ts`, `workerOfLastStop` | It calls `nextStep` without a guard, the fault that made a stop fail in two other places. No way to get there was found. Guard it in the same way | fixed |
| 42 | 4b | `letGoOfDeletedCards` | A card that is deleted or finished by hand while temper is off leaves the stderr and snapshot files of its open round on the machine for good | later |
| 43 | 4b | `hasLogOf` | An entry that got only a part of a session's files before Kaneo failed never gets the rest | later |
| 44 | 4b | `test/team-build-failures.test.mjs:107`, `:131`, `test/team-finished-card.test.mjs:454` | They go on by a drag to In Progress, and not by the move to Ready that the text names | leave |
| 45 | 4b | STATUS after a stop with Kaneo down | It keeps its line that the history is not attached, though the log is linked later | later |

The reasons stand in final-review-1.md, attached to the card. The lines below came up in the final session.

| # | Where | Finding | Decision |
|---|---|---|---|
| 46 | `walk-the-chain.ts`, `isLook` and `walkReports` | Without PROGRESS, after an earlier look: refused for good when the look came right after the Tech lead and the branch has code; a look counts when the chain expects that Architect round | later, with 7, 13 and 15 |
| 47 | `lib/land.ts`, `worktreeEntry` | It knows a half-made worktree by git's word "initializing", which git translates in another language | later |
| 48 | `user-moves.ts`, `lookAtNotHeld` | A Blocked card with an untold stop and no branch to restore from is never told | later |
| 49 | `walk-the-chain.ts` and `restored-place.ts`; `test/helpers/going-on.ts` | The same comparison of role, task and round twice; `commitsIn` copies the switch of `commitsOf` | later, with 3, 8, 21 and 36 |
| 50 | `restored-card.ts` | A wide interface: it restores, answers questions about PROGRESS, blocks and ends the last build | later, with 49 |
| 51 | `retry-note.ts` | "Cut off:" doesn't name the commit of the saved work, as the spec asks | leave (ruling 30) |
| 52 | live test, step 5 | A power cut left Claude Code's half-written `<file>.tmp.<numbers>`, and temper committed and pushed it with the unfinished files. The next Engineer removed it | later |
| 53 | live test, step 6 | After the loss of the state folder: the old STATUS and PROGRESS still say that a role is at work, and the new cost starts at $0.00 | later |
| 54 | live test, step 6 | A finished pull request isn't followed on a new computer. The README says so now | pull request 2 |
| 55 | live test, step 2 | A card that is moved to Ready while temper is paused says "temper goes on with this card", though no role starts before `temper resume` | later |
| 56 | live test | Two kills in one round give the "Cut off:" block twice in the note; "temper stopped cost unknown" in STATUS lacks a full stop; `temper status` after a stop names the Blocked card as Next | later |
