# Minor findings of tasks A, B and C

For the whole-branch review of session G: decide each one, as "fix now", "later, on a card" or "harmless", in one pass. None of them started a fix round.

| # | Task | Where | Finding |
|---|---|---|---|
| 1 | A | `core/pull-request/replies.ts:13` | The mark isn't counted in the 60,000 characters. About 300 comments in one round pass GitHub's limit of 65,536, and a refused reply holds up the later ones (ruling 20) |
| 2 | A | `core/pull-request/reply-mark.ts:5` | Repeats the marker of `lib/board.ts:47`; no test ties the two together |
| 3 | A | `test/githost-conversation.test.mjs` | No test goes from a lost post to reading it again. Task C has added one ("the answer to a post is lost" in `test/team-pr-replies-build.test.mjs`): check, then close |
| 4 | A | `test/team-pr-replies.test.ts` | The names of the loop tests give a number, not the reply |
| 5 | B | `core/rules-beyond-keys.ts` | The Engineer isn't told where to give the reason for a change in a doc that stands beside a change in code |
| 6 | B | `test/team-comment-round.test.ts:148` | No test has two failures, a decision and a third failure, and then comments. The code is right |
| 7 | B | `scripts/eval-shapes.ts:40` | Any value is accepted as a comment's line |
| 8 | B | `core/rules-beyond-keys.ts:40` | QA isn't told to skip a refused report of the Tech lead |
| 9 | B | `core/rules-beyond-keys.ts` | The Tech writer, and the role that decides after a failed fix, don't get ruling 13's text |
| 10 | B | `core/note.ts` | A comment's line that starts with `decided:` looks like the Tech lead's in the note. Only people with write access can write it |

| 11 | C | `lib/watch/pr-comments.ts:39` | With `unread.length === 0 &&` taken out, no test fails. The condition is right and needed |
| 12 | C | `test/vm-lock.test.ts` | Not from this branch. In the full run of session F the file stopped as a whole after 124 ms, with no cause in the output. Alone it then passed 123 times of 123. Cause not found: does it come back in session G's full run? |
| 13 | C | stop replies | A stop at the cost limit shows the amount spent on the pull request. Not a secret, but public on a public repo |
| 14 | C | `lib/team/card-build.ts:294` | The stop "could not make and link the new card" quotes the Architect's title in its first line, so a role's own words reach the pull request. Redacted and escaped, but against ruling 21's rule: move the title to the details |
| 15 | C | `lib/upkeep.ts:189` | No test holds the line break in the plain "CI failed" stop. One assertion in `test/upkeep.test.mjs`, "red posts the failed log …", would |
