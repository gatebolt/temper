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
