# Minor findings, for the whole-branch review
1. (Task 1, review 1) The rule "a safe whole number of at least LOWEST_LIMIT" is written twice: `FITS.context` in `lib/vm/limits-command.ts` and the rule in `lib/watch/settings.ts`. One shared check in `memory-limit.ts` would keep them the same.
2. (Task 2, review 2) The Engineer that goes on with a split task is refused for an honest new failing test, as code from the full session counts as changed first (`check-proof.ts`, proven). Costs one of two tries. **Goes into task 3.**
3. (Task 2) `SPLIT_TASK_RULE` says nothing of open findings when a task is split in a fix round. **Goes into task 3.**
4. (Task 2) The same rule says "ask the user", but if the user answers "go on as it is" the Tech lead has no valid report. **Goes into task 3.**
5. (Task 2) The same rule doesn't say that no new task may take the split task's old name. **Goes into task 3.**
6. (Task 2) `when-full.ts`: `tasksFromSplits` keeps old numbers when a later plan swaps tasks that have not started (proven). Accepted as rare; the comment there claims more than that. For the whole-branch review.
7. (Task 2) The Tech lead's brief has no section for the note about a full memory. **Goes into task 5**, which changes the brief.
8. (Task 3a) `when-full.ts`, `hasUserSpokenLast`: any report ends the user's word, so after a question to the Architect the user can be asked the same twice, one whole session later. As designed. The name could say more: `hasUserSpokenSinceLastReport`.
9. (Task 3a) `split-into: 1`: the Tech lead can still change the text, files and model of the task that is left whole. Nothing breaks; the key's meaning says "as it is".
10. (Task 3a) The `git status` flags are written in both `work-so-far.ts` and `card-worktree.ts`. One shared list would keep them the same.
11. (Task 3a) `work-so-far.ts`: git's state letters are in the hash, so `git add` alone counts as new files.
12. (Task 3a, re-review) `round.ts:210`: the Reviewer in a fix round of a split task still gets the sentence about a reason under `no-failing-test` for the whole round.
13. (Task 3b) `full-memory.ts`, `deleteHalfWritten()` in `asItEnded` has no test: leave a `.tmp.<pid>.<id>` file beside the lock in the lock test.
14. (Task 3b) No test for two rulings: a refused report of a stopped role is a full memory without a try, and a save that fails Blocks the card with the round open.
15. (Task 3b, re-review) No test in the repo for an unfinished full role that is ended through `startEnding` after an error; a probe showed the right result (one event, its code saved, the Tech lead next).
16. (Task 4) `core/ticket/full-memory.ts`: the block says `nothing, as the role had ended` also when temper itself stopped the role (`temper stop`, a user's move, a stuck role). Untrue for a window of one poll. Fix: `nothing, as the role was being stopped already`. Look at this one first.
17. (Task 4) `restored-card.ts`: a report that the walk finds after a restart closes no block, so its result stays `not known yet`. Fix: `withResults` for the reports that the walk adds.
18. (Task 4) `memory-on-card.ts`: a `carry-on` block that Kaneo refuses for good is lost, with a note in the event log.
19. (Task 4) `memory-on-card.ts`: `saved: nothing` for a role that had ended with a question, although temper may have committed its files.
20. (Task 4) A card that the user moves to Done while the role is being stopped keeps `started a fresh ...` or `asked the Tech lead ...`.
21. (Task 4) `card-ticket.ts`, `savedStory`: the default covers every part, so a damaged file that still parses is hidden. Tighter: only `investigations` and `fullMemory`.
22. (Task 4) Sizes that can't be read are tested on the function only, not in a whole watcher. Landing with an old saved story has no test of its own.
23. (Task 5a) `walk-the-chain.ts`, `withNewestCodeReviewed`: a kept plan names older commits than the build before it, so at a second restart `provenUpTo` is the end of the Tech lead's report and not `tip` (probe). When no tip was noted, the team's own code could be taken for the work of others. Rare. Fix: keep the plan with `tip` as both its commits.
24. (Task 5a) `split-checks.ts`, `pieceTasksProblem`: two rules, three sets of numbers and a closure in one function. Split it into a check for mixed tasks and one for coverage, joined with `??` as in `splitProblem`.
25. (Task 5a) `pieces.ts`, `pieceOfTask`: `at` is the place of a piece there, and of an event everywhere else. Call it `index`.
26. (Task 5a) `split-checks.ts`, `criteriaProblem`: "C3, C4 is not finished and in no piece" is wrong for more than one.
27. (Task 5a) No test splits the card in a decision. It works in a probe.
28. (Task 5a, re-review) No test that a question of a role on the whole card, or a gate in doubt, ends the last piece.
29. (Task 5b) `rules-beyond-keys.ts`, `POINTS_OF_PIECE_RULE`, `PIECES_RULE` and `stops.ts`: once every piece is built, a Tech lead who answers or decides still reads "the piece that is built now", and so does the user when the card stops at 8 points. Word them for work after the pieces too.
30. (Task 5b) The user's "it goes on as it is" for a piece is only in the notes of that round. A later answer that changes the plan sizes it at 8 again, and the user is asked the same twice. The same holds for a whole card that the user lets go on (re-review of 5b).
31. (Task 5b) `team-round.test.mjs:692`: the case "its pieces leave out a criterion" proves that C1 is there twice. Name it so.
32. (Task 6) `lib/board.ts`, `createTask`: it reads the new card back for its number only, and Kaneo's answer has the number (checked on the real one, 2026-12-29).
33. (Task 6) `core/criteria.ts`, `criteriaTexts`: text after the list goes to the last criterion, and a second "Acceptance criteria" section is read too (probe). Only the text on the sub-ticket is wrong.
34. (Task 6) `sub-tickets.ts`: when two listings in a row miss the first card, its copy without labels stays in Backlog with no word on why. It is never built.
35. (Task 6) The criteria that are copied from the parent to a sub-ticket are not redacted, though the constraint says that everything written to a card is. The same text is on that board already.
36. (Task 6) `sub-tickets.ts`, `putOlderOnesAway` and `isOlder`: they also take a newer double, so the names mislead.
37. (Task 6) `board.link` takes every 409 as done, and the real Kaneo also gives 409 for the link the other way round (checked for `subtask` and `related`). `card-link` then says that a link was made that wasn't. A second parent and another type of link are accepted.
38. (Task 7) `watch/sub-tickets.ts`, `followParents`: a sub-ticket whose first line the user has edited no longer follows its parent. Fix: `parentId` when the text names no parent.
39. (Task 7) `sub-ticket-columns.ts`, `sayWhichAreGone`: when Kaneo refuses the parent's comments for good, each poll makes one more listing and one more refused write. Fix: remember in the build that it was tried.
40. (Task 7) `watch/time-entries.ts`: its reading through the one function has no test. No split card can be under an Initiative today.
41. (Task 7) `watch/types.ts:89`: say "Puts each sub-ticket in the column of its piece."
42. (Task 8a) `unfinished-tasks.ts`, `commitsToKeep`: with commits of others inside a paused round of another task, a file of that round can be taken for a shared one, and the user is asked about it for nothing.
43. (Task 8a) `closing.ts`, `blockAndHold`: when the STATUS write after the Block fails, the closing is done again and the question is on the card twice.
44. (Task 8a) `undo-commit.ts`, `wouldRemove`: a file with a line break in its name cuts the list on the card there. The next try names the rest.
45. (Task 8b) `heed-moves.ts:34`: a piece that the user holds in the moment its role finishes the last task Blocks the parent for one poll, with a needless NEEDS YOU.
46. (Task 8b) `piece-moves.ts:26`: a held sub-ticket that was deleted while another piece is being planned costs one more listing at every poll, and a 500 there ends the whole poll, as it is not inside `onCard`.
47. (Task 8b) `sub-ticket-columns.ts:48`: a waiting sub-ticket that the user drags to In Progress costs 3 requests a poll while the parent is built.
48. (Task 8b) `watch/late-sub-tickets.ts:28`: when Kaneo gives no answer while "too late" is written, the card shows it only with the next write of STATUS.
49. (Task 8b) `sub-ticket-columns.ts:47`, `watch/sub-tickets.ts:48`: a finished sub-ticket that the user drags to Ready in the same moment that temper moves it to Done ends in Done one poll later. The piece is finished, so nothing is built wrongly. The builder found no small rule for this and 50 (about 30 lines).
50. (Task 8b) `watch/sub-tickets.ts:49`: the user's move in the same moment as temper's is lost when Kaneo also refuses the put-back with a 500, and the piece is built. Kaneo's history still has the move.
51. (Task 8b) With two sub-tickets on hold and one of them taken out, the parent goes on waiting for the other, and STATUS names the move only once the parent goes on.
52. (Task 8b) `heed-moves.ts:32`, `piece-moves.ts:40`: when Kaneo fails once on the history right after the parent was freed, the old question is asked once more before the right one.
53. (Task 10a) `test/helpers/eval-history.ts`, `fullMemoryOf`: `next` comes from the note in the case, so the replay does not prove that temper would choose it. Both are right today. Calling `whenFull` would keep them so.
54. (Task 10a) `evals/tech-lead-full-task/graders/saved-work-stays.md:7` is stricter than temper: it wants both files of the saved work under Task 2, also when only one still changes. Look at it first if that eval goes red.
55. (Task 10a) `about-the-full-task` and `key-answer` have no wrong answer in the tests.
56. (Task 9a) `lib/team/card-ticket.ts:60`, `dropUnwritten`: a look that Kaneo takes on the sub-ticket but refuses for good on the parent stays on the sub-ticket until its details next change. Proven, unlikely in practice.
57. (Task 10b) README, "What the card tells you": it does not say that PROGRESS is only on the parent of a split card.
58. (Task 9b) `split-story.ts:17`: "waits for its turn" is also said while the Tech lead plans that piece, also when that Tech lead asks something. "not built yet" would be true in both cases.
59. (Task 9b) `closing.ts`, `whatWasTried`: a stop in which "temper asks you how to go on" names the task but not its sub-ticket.
60. (Task 10a) `lib/team/core/roles/tech-lead.ts:45`: `tasks` doesn't say whether it counts all tasks or only the new ones, and temper never compares it with the plan.
