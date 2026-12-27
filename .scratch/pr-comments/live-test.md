# Live test of part 2, for the helper of session G

On snrdev-temper-01, board RIGTS (`satjighm1eyiw3dtzn6w9sgy`), repo `junayed711/temper-rig-ts` (private). It behaves like real use (grill decision 5): Claude plays the user, with ordinary Stories and comments. Nothing says that it is a test.

**Rules.** The way in is `ssh incus1@incus1 "incus exec snrdev-temper-01 -- su - dev -c '…'"`; change nothing on the host. Never answer a prompt of temper, never pass `--yes`, never merge or close a pull request: ask the user. Print no key or token. Touch only cards and pull requests made for this test, and list every one, with every action and its time.

**Helpers** from part 1, in the worktree `questions-and-answers`, `.superpowers/sdd/plan/live/`: `user.mjs` (say, move), `watch.mjs` (prints each change). Copy them, and don't change the originals. `temper-board card-comment` adds temper's marker, so the user's own words go through `user.mjs`. Comments on the pull request go through `gh api`, from the user's account.

**Before the start**
1. `pnpm build`, then `pnpm pack`. Install it on the box; note which build ran before, to put main back afterwards.
2. List the open pull requests of the repo. Each one that has old comments and is still in the box's `prs.json` gets one "temper has restarted" reply at the first start: that is expected, once each. On 2026-12-26 at 22:50 UTC none was open.

**Two Stories,** made in Backlog. `whisper(name)` is in `src/greet.ts`, and no flag uses it.
- **A:** "Add a --whisper flag to the greet CLI". C1: `npx greet Ann --whisper` prints `hello, ann` and exits 0. C2: with another flag that prints a message of its own, or with `--shout`, it prints the usage line to stderr and exits 1. C3: the usage line and the README name the flag. No new dependencies.
- **B:** "Add a --from flag that signs a greeting". C1: `npx greet Ann --from Bob` prints `Hello, Ann` and on the second line `From Bob`. C2: it works with each flag that prints a message. C3: `--shout` leaves the name of the sender as it was typed. C4: the usage line and the README name the flag. No new dependencies.

| # | What the user does | What should happen |
|---|---|---|
| 1 | A to Ready, wait for In Review | As before part 2. No reply on the pull request |
| 2 | On A's pull request, together: a comment on a line of `src/cli.ts`, "can this also have a short form, -w?"; "why does it not work together with --shout?"; "the text in the readme is not right" | One round. Pull request to draft, card to In Progress. One reply quotes all three: a change, no change with the reason, and a question. It ends with "Don't merge yet." |
| 3 | While the Engineer works: "please show -w in the readme example too" | Not read until this round is over, then a round of its own |
| 4 | Answer to the question: "I mean the line under Usage, it should say that --whisper stands alone" | The Tech lead knows which question it answers. The reply quotes the unclear comment again, before the answer |
| 5 | Wait | A `changed` reply for each Engineer round, with a commit that is on the pull request. One last reply for each time the team is done. It says "Ready to merge." when no question is open. While the readme question is open, it quotes that comment and says that the question is still open, in place of "Ready to merge." Each reply once. The tests use made-up commits, so look on GitHub that each named commit is really on the pull request |
| 6 | An unsent review with one line comment, through the API with no `event`; look for 3 polls; then delete it | temper says nothing. Note whether GitHub lists its line comment |
| 7 | B to Ready, wait for In Review. Restart temper while no card is being built. Then comment on B: "can the sender come before the greeting?" | One "temper has restarted" reply that quotes it, and no second one, also after another restart |
| 8 | B to Done, then a comment | No reply, no push, no move |

`temper stop` asks a question while a card is being built, and only the user may answer it. So a restart in the middle of a round is left to the tests, unless the user is there.

A comment that needs no change ends with "the team is done. Ready to merge.", and one that got a change with "the Reviewer, QA and the Check have passed the change. Ready to merge." While a question is open, the last reply quotes the unclear comment, and in place of "Ready to merge." it says "The Tech lead's question about the comment above is still open. Answer it in a new comment, or merge without an answer."

**Also write down**
- `updated_at` of the pull request before and after each kind of comment (ordinary, on a line, a review, an edit): the docs don't say when it changes, and temper relies on it.
- How long each comment waited, and the cost of the sessions.
- Any secret, path of the box or git command in a reply: there must be none.

**Afterwards:** main's build back on the box, checked file by file. The report goes to the session as a file, with links to each card and reply.
