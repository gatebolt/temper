# Minor findings, for the whole-branch review
1. (Task 1, review 1) The rule "a safe whole number of at least LOWEST_LIMIT" is written twice: `FITS.context` in `lib/vm/limits-command.ts` and the rule in `lib/watch/settings.ts`. One shared check in `memory-limit.ts` would keep them the same.
2. (Task 2, review 2) The Engineer that goes on with a split task is refused for an honest new failing test, as code from the full session counts as changed first (`check-proof.ts`, proven). Costs one of two tries. **Goes into task 3.**
3. (Task 2) `SPLIT_TASK_RULE` says nothing of open findings when a task is split in a fix round. **Goes into task 3.**
4. (Task 2) The same rule says "ask the user", but if the user answers "go on as it is" the Tech lead has no valid report. **Goes into task 3.**
5. (Task 2) The same rule doesn't say that no new task may take the split task's old name. **Goes into task 3.**
6. (Task 2) `when-full.ts`: `tasksFromSplits` keeps old numbers when a later plan swaps tasks that have not started (proven). Accepted as rare; the comment there claims more than that. For the whole-branch review.
7. (Task 2) The Tech lead's brief has no section for the note about a full memory. **Goes into task 5**, which changes the brief.
