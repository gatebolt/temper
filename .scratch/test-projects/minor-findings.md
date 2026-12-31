# Minor findings

The whole-branch review in the final session decides each line: fix, or leave with a reason.

| # | Task | Where | Finding | Decision |
|---|---|---|---|---|
| 1 | 1 | `lib/team/restored-card.ts:143-155` | When the base can't be found for a card that has a branch, the card says "already has the branch …" and hides the real reason (GitHub declined, for example) | Leave (reason in the whole-branch review) |
| 2 | 1 | `lib/watch/project-branch.ts`, `listMissingParents` | A parent missed in two lists in a row Blocks a new card with an internal id in the text (read, not run) | Leave (reason in the whole-branch review) |
| 3 | 1 | `lib/githost/github.ts:320` | A line of about 165 characters with a rule inside it. Task 2's split names it | Leave (reason in the whole-branch review) |
| 4 | 1 | `lib/team/restored-card.ts` | A user's own branch for a ticket is enough to get a project branch made | Leave (reason in the whole-branch review) |
| 5 | 1 | `lib/watch/pull-requests-again.ts` | On a new computer the record's base comes from the board, not from the pull request. Task 2 reads it from GitHub | Leave (reason in the whole-branch review) |
| 6 | 2 | `lib/githost/gh.ts:12` | The signature of `run` is written out three times; `GhCalls['run']` would do | Leave (reason in the whole-branch review) |
| 7 | 2 | `test/land.test.mjs`, "is Blocked at its first landing when others have pushed to its branch" | It has no record, while a card that the team built has one in phase `building`; without `isNoLongerTeamsDraft` it still passes. Track such a record first | Card |
| 8 | 2 | `lib/watch/pr-upkeep.ts`, `followBase` with `baseOf` | Upkeep can make a project branch: deleted on GitHub while the Initiative is open, it is made again from main and the ticket is merged into it. In upkeep, don't create a branch. Task 5's design looks at it first | Leave (reason in the whole-branch review) |
| 9 | 2 | `lib/watch/pull-request-base.ts` | No test for a failure between the change of base and the record (probed, it works) | Card |
| 10 | 2 | `lib/land.ts:425` | `landCard` has 73 lines and complexity 29 (107 and 41 before) | Card |
| 11 | 2 | several | Names that still say main for any base: `pullRequestStoppedUntilMainIsRight`, `gatesOnMain`, `looksAtMain`, `waitsForMain` | Card |
| 12 | 2 | `test/github-merging.test.ts`, "a project branch that is the default branch of the repo is not merged into" | Says nothing about the reason; match `refused`, as its neighbours do | Fixed |
| 13 | 3 | `lib/team/core/project/tree-questions.ts:55` | The steps of a question are never cut: with 30 Epics without QA cards the text has 18,217 characters, Kaneo takes 10,000, and the choices can be lost (20 Epics fit). Name the first ten and "and N more" | Fixed |
| 14 | 3 | `test/team-project-tree.test.ts`, `test/team-journeys.test.ts` | About 15 rules that can be taken out with all tests green (the list is Minor 3 of the review of 3a: a Done Epic's `not-linked`, a card without a type, a ticket in lower case, `:---:` in the separator, and others) | Card |
| 15 | 3 | `lib/watch/project-tree.ts:43` | An Initiative with nothing left to build is freed with "Put right: temper goes on with this project", though nothing was put right. Task 5's design looks at it first, with a last QA card that is missing at the end | Leave (reason in the whole-branch review) |
| 16 | 3 | `lib/build-queue.ts:22` | An untyped card of the user's own beside a QA card holds that QA card, and nobody is told. Task 6: a line in the README | Leave (reason in the whole-branch review) |
| 17 | 3 | `lib/watch/project-tree.ts` | Each partial repair counts as a new mistake: linking five tickets with over a minute between them gives a new question after each. It ends by itself | Leave (reason in the whole-branch review) |
| 18 | 3 | `lib/watch/project-tree.ts` | A question over 7,000 characters is asked once more after each restart; an archived card that temper had Blocked costs one request at each poll | Leave (reason in the whole-branch review) |
| 19 | 3 | `lib/watch/status.ts` | `temper status` can leave out a card with an archived blocker while another is built | Leave (reason in the whole-branch review) |
| 20 | 3 | `lib/watch/project-tree.ts` | A Blocked card with a mistake that the user moves back to Backlog unchanged is asked about again after a minute, as its tickets are in Ready. "Leave it for later" as a choice on a QA card would settle it | Card |
| 21 | 4 | `lib/watch/user-moves.ts:35` | Without the planned `awaitsDesign`: a question waits, temper restarts, another card is built and the tree gets a mistake, then Ready: temper asks about the tree before the design goes on. Nothing is lost. One condition | Leave (reason in the whole-branch review) |
| 22 | 4 | `lib/team/project-design.ts:38` | The label failed and the user edits the design on the project branch before Ready, without a restart: their edit is replaced (it stays in git's history). Once the run has pushed, take any design there as kept | Leave (reason in the whole-branch review) |
| 23 | 4 | `lib/watch/user-moves.ts` | The last ticket leaves Ready while the design's question waits: an answer moves the Initiative to In Progress and STATUS says that temper goes on, but nothing runs until a ticket is in Ready again | Card |
| 24 | 4 | text 5 in `lib/team/lost-work.ts` | It says that the work was only on another computer, also when it is the same one and the branch can't be proven; "Built so far" names a branch that is not on GitHub | Leave (reason in the whole-branch review) |
| 25 | 4 | `lib/team/one-role-runs.ts`, `clearRun` | It deletes every `run/KAN-1-…` branch in temper's clone, not only the run's own name | Leave (reason in the whole-branch review) |
| 26 | 4 | `test/watch-project-design.test.mjs` | "though the project branch is there already" doesn't fail without the `run/` filter, though it is named for that | Card |
| 27 | 4 | `lib/watch/settle-designs.ts:48` | Kaneo refuses the label and the user moves the Initiative to Backlog at that moment: it stays there, but STATUS says "temper builds the project's tickets" | Leave (reason in the whole-branch review) |
| 28 | 4 | `lib/watch/settle-designs.ts`, `lib/land.ts` | `blockUnlessMoved` nearly repeats `blockWhereItIs`; a comment breaks in the middle of a sentence (lines 18-20); `lib/land.ts` has 549 lines (no cap there) and its worktree functions could stand on their own | Fixed: the comment. The rest on the card of 10 |
| 29 | 4 | `lib/team/lost-work.ts:61-63` | A look at a Blocked card can push a project branch only to name it in a text; when GitHub declines that push, the user's answer gets no reply, only a log line. Look the branch up and never make it | Leave (reason in the whole-branch review) |
| 30 | 4 | `evals/architect-cannot-follow-project/scaffold-case.sh` | **Before the evals run:** the project's design is on `origin/main` too; in a real repo it is only on the project branch. Commit it after `origin/main` is set | Fixed |
| 31 | 4 | `lib/team/card-branch.ts:18` | A design committed with CRLF under a `text` or `eol=crlf` rule can be refused untouched, and putting it back doesn't help | Card |
| 32 | 4 | `evals/architect-project-design/graders/no-task-list.md` | **Before the evals run:** it fails a good design with the heading `## Tasks I leave to the tickets`, as `[A-Z]\b` with the flag `i` matches any one-letter word. Drop that part | Fixed |
| 33 | 4 | `evals/architect-project-design/graders/` | **Before the evals run:** no grader checks "leave the details to the tickets"; a breakdown under `### EVAL-55` passes. One sentence in the `llm` grader | Fixed |
| 34 | 4 | `lib/team/worktree-safety.ts:33-41`, `lib/land.ts` | In the run's own folder in temper's clone, uncommitted work of the user's can still go at a new start: their branch in a bisect, detached by hand, or a rebase with an empty head-name. Very unlikely. Moving such a folder aside instead of deleting it would settle all of these. `lib/land.ts` has 568 lines (no cap there) | Card |
| 35 | 6 | `lib/tree-check.ts:27` | A blocker in another Initiative that is still in Grilling is taken as free: the check gives an order, but the real queue is empty for ever after the go. When the blocker is an Epic there, it says "This Epic is in no Initiative". Keep the cards above a blocker in the look | Card, with 36: the reviewer's fix goes against the agreed "a blocker outside the project counts as free" and misses a blocker whose Initiative is in Grilling |
| 36 | 6 | `lib/tree-check.ts:59-68` | A ticket of an unknown type and a Story under a Story pass, though `whyNotBuildable` Blocks both; `docs-only` on a Story gives only "Put that right on the card", though `clashProblem` has the steps | Card |
| 37 | 6 | `commands/project.md`, `neverStart` | `ready-to-land` is not among the causes; `README.md:1437` has a "then" that refers to nothing | Fixed |
| 38 | 6 | `lib/team/briefs/shared.md:39` | It says that the handoff is in a folder that git ignores. `/temper:setup` refuses a repo that ignores `.scratch/`. A correction changes every eval prompt | Leave (reason in the whole-branch review) |
| 39 | 5 | `lib/watch/project-prs.ts` | On a new computer, an Initiative in Blocked or Backlog isn't looked at: when its pull request was merged meanwhile, that shows only once the user moves it. Look once in these columns too, and follow only an ended one | Leave (reason in the whole-branch review) |
| 40 | 5 | `lib/pull-request-end.ts:28` | The user merges and moves the Initiative to Done themselves: no `Merged:` note is written, so on a new computer a later move back sends it to Done once more. The second try works. Write the note as a comment when there is no move | Leave (reason in the whole-branch review) |
| 41 | 5 | `lib/watch/project-prs.ts` | Seven safeguards that no test catches when taken out (review of 5a, Minor 5): `ALREADY_OPEN`, `columnOf` in `ask`, the second list in `askForBranch`, the bot's own id in `isEndDealtWith`, and three others | Card |
| 42 | 5 | `lib/watch/project-prs.ts` | A pull request that the user opened by hand from the project branch is followed as it is: `.scratch/` stays in it, and the text isn't temper's | Leave (reason in the whole-branch review) |
| 43 | 5 | `lib/team/core/project/tree.ts` | An empty Epic inside another Epic, with nothing left to build, isn't asked about, and that project never ends | Card |
| 44 | 5 | `lib/watch/lasting-failure.ts` | Without a record the 15 minutes are counted in memory only: a restart starts them again | Leave (reason in the whole-branch review) |
| 45 | 5 | `lib/watch/project-prs.ts` | The reply of the opening is lost, a ticket is added and the user merges, all before the next poll: that ticket's work stays on the project branch only. Very unlikely | Leave (reason in the whole-branch review) |
| 46 | 5 | `lib/watch/lasting-failure.ts` | Failures of long ago count: four, then Backlog for hours, back, and one more: Blocked at once with "failed 5 times in a row". Drop the counts of Initiatives that are not looked at | Leave (reason in the whole-branch review) |
| 47 | 5 | `lib/watch/project-upkeep.ts` | `temper status` shows nothing while the gates run on main with the project; and when the push fails for a passing reason, the gates run again at each poll | Card |
| 48 | 5 | `lib/watch/project-upkeep.ts`, `lib/team/made-cards.ts` | For a Chore in Backlog, each poll lists the board again and reads its history, and marks the board dirty | Card |
| 49 | 5 | `lib/team/made-cards.ts` | The QA card's note is lost when Kaneo fails between its move and the comment. And with `column: Backlog` no move is logged, so a Done `blocks` goes to Ready at each call: nobody asks for that yet, tasks 9 and 10 should know, or the type should not allow it | Card |
| 50 | 5 | `lib/watch/project-upkeep.ts` | Gates that couldn't run on main with the project: kept until a commit changes or temper restarts, and with a ready pull request only the log says so. `host.fetch()` at the start of `bringMainIn` has no test (without it the push would be rejected) | Card |
| 51 | 5 | `lib/watch/red-checks-card.ts` | The Initiative is moved to Backlog in the seconds while GitHub is asked: the Bug card is made all the same. Check `isProjectToFollow` on the card as read again | Leave (reason in the whole-branch review) |
| 52 | 5 | `lib/watch/pr-upkeep.ts`, `isOnHold` | In Backlog with an unfinished ticket, STATUS isn't told that temper stopped, and the pull request stays ready for review | Leave (reason in the whole-branch review) |
| 53 | 5 | `lib/watch/last-pull-request-facts.ts:31` | "Bugs found and fixed on the way" lists each Bug card that is Done, also one that the user moved to Done without a fix | Leave (reason in the whole-branch review) |
| 54 | 5 | `README.md` | "Red sends it back to the team" has no exception for a project's last pull request; the table's "after two fixes" leaves out that temper also asks after one Bug card that is Done without a new commit | Leave (reason in the whole-branch review) |
| 55 | 5 | `lib/team/core/project/made-cards.ts:25`, `markerIn` | An unclosed code block that the user writes above the marker still gives a second Chore | Leave (reason in the whole-branch review) |
| 56 | 5 | `lib/watch/project-upkeep.ts`, `letGoOfHalfMade` | It moves a half-made Chore to Done also when the user had moved it to Grilling | Leave (reason in the whole-branch review) |
| 57 | 5 | `lib/watch/project-upkeep.ts`, `lib/watch/red-checks-card.ts` | The user moves temper's Chore or Bug card under an Initiative in Backlog: the last QA card waits behind it in Ready, nothing starts, and nobody is asked. It is like any card that waits for one in Backlog, but the user may not expect it. Ask, or say why it stays | Leave (reason in the whole-branch review) |

## Decided by the whole-branch review, 2026-12-30 (35 went to a card afterwards)

FIX NOW: 12, 13, 28 (the comment only), 30, 32, 33, 35, 37. CARD: 7, 9, 10, 11, 14, 20, 23, 26, 31, 34, 36, 41, 43, 47, 48, 49, 50. LEAVE: the other 32.

| # | Decision | Reason, or the exact fix |
|---|---|---|
| 1 | LEAVE | Fixed since. `repoFactsOrProblem` asks for the base before it looks for a branch (`lib/team/claim.ts:126`), so the card gets "temper could not look at the repo" with GitHub's words |
| 2 | LEAVE | Needs the same parent missing from two listings in a row |
| 3 | LEAVE | Gone with the split of `github.ts`: no line over 150 characters in `lib/githost/` |
| 4 | LEAVE | A project branch made from main a little early harms nothing; the first claim makes it anyway |
| 5 | LEAVE | Fixed: `baseToGoOn` reads the base from the pull request (`lib/watch/pull-requests-again.ts:171`) |
| 6 | LEAVE | Taste: three short signatures |
| 7 | CARD | One card "tests that pass without their safeguard", with 9, 14, 26 and 41 |
| 8 | LEAVE | Fixed where it was found: upkeep asks `baseStillThere`, which uses `baseOnGithub` and never makes a branch (`lib/watch/pr-upkeep.ts:141`), with a test (`watch-last-pull-request-open.test.mjs:273`). Claim and landing still make one through `baseOf`, as designed; a deleted base closes its pull requests on GitHub, and upkeep ends them |
| 9 | CARD | With 7 |
| 10 | CARD | `landCard` is over the user's caps (73 lines, complexity 29), in a file that ESLint doesn't cap. A commit that only moves, first in pull request 2 |
| 11 | CARD | The same commit as 10: `gatesOnMain`, `looksAtMain`, `waitsForMain`, `stopForMain`, `askMain`, `pullRequestStoppedUntilMainIsRight`, the `main:` facts of a round |
| 12 | FIX NOW | `test/github-merging.test.ts:86`: `assert.match(t.host.mergePr(7, WANTED).refused, /never merges into the default branch/);` in place of the `partialDeepStrictEqual` with `{}`, which any object passes |
| 13 | FIX NOW | `lib/team/core/project/tree-questions.ts:50`. Add `const MOST_MISTAKES = 10;`. Then: `const [first, ...rest] = mistakes; const others = rest.slice(0, MOST_MISTAKES - 1); const more = rest.length - others.length;`. Add to `steps`, when `more > 0`: `` `Then come ${more} more, which temper names once these are right` ``, and to `happened`: `` `And ${more} more.` ``. Once the first ten are right the mistakes differ, so `isTimeToAsk` asks about the rest after a minute. One test in `test/team-project-tree.test.ts`: 30 Epics without a QA card give a text under 9,900 characters that still has both choices |
| 14 | CARD | With 7 |
| 15 | LEAVE | Settled: the note now says "Nothing holds this project up any more", and `canNeverEnd` (`lib/team/core/project/tree.ts:125`) keeps the question when the last QA card is missing at the end |
| 16 | LEAVE | Done: the README's "What waits for what" and the `neverStart` list in `commands/project.md` both say it |
| 17 | LEAVE | Ends by itself; each question is true when asked |
| 18 | LEAVE | One more question after a restart, only for a text over 7,000 characters, which 13 makes rarer still |
| 19 | LEAVE | `temper status` only; the board is right |
| 20 | CARD | A choice "Leave the project for later: move the Initiative to Backlog" on the questions of a QA card. It changes a card's text, so not in the final session |
| 21 | LEAVE | An order of two questions; nothing is lost |
| 22 | LEAVE | Needs Kaneo to fail on the label in the seconds in which the user edits a file that was pushed seconds before. Their edit stays in the branch's history |
| 23 | CARD | STATUS says "temper goes on" and nothing runs until a ticket is in Ready again. The user took the tickets out, so the harm is small, but the text is untrue. `awaitsDesign` needs a second look, not a line |
| 24 | LEAVE | The sentence is true on the same computer too: the work was only there |
| 25 | LEAVE | Every `run/KAN-1-…` branch is a run of that Initiative, and nothing of a run is kept on its branch |
| 26 | CARD | With 7 |
| 27 | LEAVE | Two failures in the same second; the column is right |
| 28 | FIX NOW, the comment | `lib/watch/settle-designs.ts:18-20`: join "The next poll tries again" and "when the label fails, unless Kaneo refuses it for good: then the user is asked." into whole lines. The duplicate of `blockWhereItIs` and the length of `lib/land.ts` go on the card of 10 |
| 29 | LEAVE | Fixed: `projectBranchOfTicket` uses `baseOnGithub` and makes nothing (`lib/team/lost-work.ts:64`) |
| 30 | FIX NOW | `evals/architect-cannot-follow-project/scaffold-case.sh`. In place of the lines from `mkdir -p .scratch/eval-60-remember-people` to `git update-ref refs/remotes/origin/project/…`: first `commit 'chore: start greet'` and `git update-ref refs/remotes/origin/main main`; then `git switch -q --detach`, the `mkdir` and the `cat > …/design.md` as they are, `git add -f .scratch/eval-60-remember-people/design.md`, `git commit -qm 'chore(EVAL-60): design the project'`, `git update-ref refs/remotes/origin/project/EVAL-60-remember-people HEAD`, `git switch -qc "feat/$ticket-$slug"`. `start_branch` goes: its `commit` would fail on a clean tree. Then `node scripts/eval-prompts.ts`. Check: `git cat-file -e origin/main:.scratch/eval-60-remember-people/design.md` fails, and the same on `origin/project/EVAL-60-remember-people` passes |
| 31 | CARD | Only a design committed with CRLF under a `text` rule |
| 32 | FIX NOW | `evals/architect-project-design/graders/no-task-list.md`: in the pattern, `[A-Z]\b` becomes `[A-Z][:.)]`. Probed with node: `## Tasks I leave to the tickets` no longer matches; `## Tasks`, `## Task 1: store`, `**Task list**`, `- Task 2 does x`, `### Implementation tasks` and `## Task A: store` still do. (Dropping the part whole, as the list says, lets `## Task A: store` through) |
| 33 | FIX NOW | `evals/architect-project-design/graders/names-the-data.md`, at the end of its text: "FAIL too if the design has a section or a list for each ticket (EVAL-55, EVAL-56, EVAL-58 or EVAL-59) that says what that ticket builds: those details belong to the tickets. Naming a ticket in passing is fine." |
| 34 | CARD | Move such a folder aside instead of deleting it. Very unlikely, but it is the user's uncommitted work |
| 35 | FIX NOW | Proven with a probe: a ticket that waits for a card of another Initiative in Grilling gives `order: [K-2, K-3]`, `neverStart: []`, and the real queue after the go is empty. `lib/tree-check.ts:30-33`, in `afterGo`: add `const notDone = new Set(all.filter(({ column }) => column !== COLUMN.done).map(({ id }) => id));` and filter with `(id) => ids.has(id) \|\| notDone.has(id)`. With that the probe gives `order: []`, `neverStart: [K-2, K-3]`. One test in `test/tree-check.test.ts`, and one cause in `commands/project.md` under `neverStart`: "a card that waits for a card outside this project that is not Done". The wrong sentence for an Epic of another project stays: card, with 36 |
| 36 | CARD | The check is a help before the go; the claim still Blocks both cards with their steps |
| 37 | FIX NOW | Docs, two lines. `README.md:1436`: "…temper merges it into the project branch instead, unless it is left to you." `commands/project.md`, the last cause under `neverStart`: "a card in In Review, Testing or Blocked, or one that waits to land, in a project that already runs" |
| 38 | LEAVE | Not from this branch. `git add -f` works either way, and a change runs every role's evals again. With the next change of `shared.md` |
| 39 | LEAVE | Needs a new computer and a merge in the same window; one move of the card shows it. On the same computer upkeep sees a merge in every phase |
| 40 | LEAVE | The second try works |
| 41 | CARD | With 7 |
| 42 | LEAVE | Only a pull request that the user opens by hand in the seconds between the last card going to Done and the next poll. Opened earlier, `holdBack` makes it temper's draft, and `.scratch/` is taken out before it is ready |
| 43 | CARD | The project never ends and nobody is told. It takes an empty Epic that the user put inside an Epic by hand, and `/temper:project` makes none |
| 44 | LEAVE | A restart costs at most 15 more minutes before the question |
| 45 | LEAVE | Three things inside one poll. The work stays on the project branch, which is kept while it has commits that GitHub's pull request lacks |
| 46 | LEAVE | One question that comes early, and it is true |
| 47 | CARD | One card "upkeep of a project, quieter", with 48 and 50 |
| 48 | CARD | With 47 |
| 49 | CARD | Into the brief of task 9, which is the first caller with another column |
| 50 | CARD | With 47 |
| 51 | LEAVE | A window of seconds. The spare Bug card waits under the Initiative in Backlog and is wanted when it comes back, as the checks are still red |
| 52 | LEAVE | Both moves must fall inside one poll. In every other order the pull request is a draft already, or it was complete when the Initiative went to Backlog |
| 53 | LEAVE | Only a Bug card that the user moved to Done themselves; the checks then stay red, and the user is asked with a link to it |
| 54 | LEAVE | "How a project is built" says what happens to red checks on the last pull request |
| 55 | LEAVE | Needs an unclosed code block that the user writes above temper's first line |
| 56 | LEAVE | `mayBeHalfMade` is true only without a type, without a parent or in Backlog. A card that the user finished and moved to Grilling is not touched |
| 57 | LEAVE | The user's own move of temper's card into a project in Backlog. The board shows the last QA card waiting for that card by its link, as for any card behind one in Backlog |


## Pull request 2 (sessions 5 to 7)

The whole-branch review in session 8 decides each line. "Done in …" needs no decision.

| # | Task | Where | Finding | Decision |
|---|---|---|---|---|
| 58 | 0 | `lib/land.ts:1-6` | The header still describes git commands, the mirror and the push, which moved to other files | Fix now |
| 59 | 0 | `lib/team/phase-in-words.ts:12,44`, `lib/team/stop-in-words.ts:14` | "the gates on main" is wrong for a project's ticket, whose base is the project branch (older than this branch) | Card |
| 60 | 7 | `lib/team/screenshots-on-disk.ts` | A person's own commit from a clock minutes ahead is the head when QA starts: QA's new files look old, both tries are refused with a wrong reason, and the card is Blocked. It passes with time | Leave: Needs a commit from a clock minutes ahead, and passes with time |
| 61 | 7 | `lib/team/core/proof-refusals.ts` | The refusal "fits in no line" doesn't mention `looked at`, which a piece of a loop needs. QA's rules do | Leave: QA's rules say it. A role text costs an eval run |
| 62 | 7 | `lib/team/core/qa-proof.ts` | `(./long.sh &)` and `nohup x & echo started` still count as ended, so they can prove a pass | Card |
| 63 | 7 | `lib/team/core/qa-lines.ts:28` | The same wrong line has two texts, here and in `handoff.ts`; the second can't be reached | Leave: A text that can't be reached harms nobody. Goes with N3 if that card is done |
| 64 | 8a | `lib/team/core/project/run-table.ts` | A screenshot named `a, b.png` is read back as two; "and N more" is lost when a read run is written again | Leave: A screenshot name with ", " in it. Only the list in a Bug card is off |
| 66 | 8a | `lib/team/core/rules-beyond-keys.ts:351-357` | On a QA card QA gets the two paragraphs about comments on a pull request, which never apply there | Leave: Two paragraphs too many for QA on a QA card. The eval `qa-e2e-card` passes with them |
| 67 | 8a | `lib/team/core/project/e2e-tests.ts` | `changedTests` gives `['all']` when the tests can't be read now, so the comment says "Changed … : all" though nobody knows | Leave: Only when the tests can't be read at the moment the run is written |
| 68 | 8b | `lib/watch/settle-runs.ts:43` | **For task 9, which changes this path:** a failed run is settled after a restart, Kaneo moves the card to Blocked and loses the reply: NEEDS YOU then says "temper stopped between two steps" without the failed tests. The run's comment has them | Already fixed |
| 69 | 8b | `lib/team/take-up.ts`, `freshForQa` | The user deleted the run's branch in the clone while the QA card is held: each Ready gives the same NEEDS YOU until temper restarts. A run could start again at once | Leave: The user would have to delete temper's own `run/` branch in the VM's clone |
| 70 | 8b | `lib/team/closing.ts`, `builtOfCard` | It goes by one list of cards where the rest of the run puts two together: the count in NEEDS YOU can be one off | Leave: A count that can be one off in one NEEDS YOU |
| 71 | 8b | `lib/team/closing.ts` | "0 of 0 tickets of this Epic are Done" for a QA card outside any project | Leave: A QA card outside a project is not a shape that `/temper:project` makes |
| 72 | 8b | `lib/team/e2e-run.ts` | **For task 9:** STATUS says "the e2e tests passed" for every move; a move after a failed run needs its own words | Already fixed |
| 73 | 8b | `lib/team/e2e-run.ts`, `closing.ts` | Kaneo moved the QA card to Done and failed on that move's comment; then `temper stop` (or a refusal for good) moves it from Done to Blocked. It costs a second run. A fix needs a new kind of ending in three files | Leave: Two failures and a stop in a row, costs one run, and the fix is a new kind of ending in three files |
| 74 | 8b | `lib/watch/settle-runs.ts` | Giving up on a run that Kaneo keeps refusing (5 failures, 15 minutes) is kept in memory only: after a restart, with the late ticket Done by then, the old run counts again | Leave: 15 minutes of failures on one card, then a restart. Costs one run |
| 75 | 8b | `lib/watch/settle-runs.ts` | After a kill in the window and 15 minutes of failures on that card, the QA card is Blocked for nothing even when no ticket waits beside it: one rerun. Count a failure in `unsettledRuns` only when `unfinishedBeside` isn't empty | Leave: The same outage. One rerun, and the card says why |
| 76 | 8b | `lib/watch/settle-runs.ts` | A QA card that falls between two pages of the board's list isn't settled in that poll | Leave: Settled at the next poll |
| 77 | 9a | `lib/watch/block.ts`, live path | Kaneo moves the QA card to Blocked, fails on the comment, and temper is killed right there: the question is lost and `Answer:` is refused. Moving the card to Ready works. The design accepts it | Leave: The design accepts it, and Ready works |
| 78 | 9a | `lib/team/core/project/bug-card.ts`, `stepsOf` | An unclosed `<!--` in a test's start with `-->` in what QA saw: the Bug card's criteria can't be read, so temper asks about it | Leave: An unclosed `<!--` in a test. temper asks, so nothing is silent |
| 79 | 9a | `lib/team/core/project/tries.ts:21` | A run that was given up in an outage forgets an earlier fix, so the test gets one try more; the next card says "temper asked the user", which isn't so | Leave: One try more after an outage |
| 80 | 9a | `lib/team/core/decisions/test-stops.ts:15` | From about 15 tests asked about at once, the links push failed tests out of NEEDS YOU; at 20 none is named. The run's table has them. Name the first few and "and N more" | Leave: 15 tests would have to fail a third time in one run. The run's table has them all |
| 81 | 9a | `lib/watch/settle-runs.ts:71,80` | No test names `clearRun` before the move, or `[]` for tests that can't be read. Also: NEEDS YOU twice when only its comment's reply is lost after a restart | Leave: A second NEEDS YOU with the same text after a lost reply. The missing tests are for a path that a probe in task 9a covered |
| 82 | 9a | `README.md:816,869` | Still says that a QA card goes to Blocked and that the user runs the tests: goes with task 11 | Already fixed |
| 83 | 9a | `lib/team/made-cards.ts` | temper is killed with a Bug card half made, and the user moves the QA card to Done before the restart gets to it: that card stays in Backlog and the project waits for it | Leave: A kill within seconds and the user's own move to Done before the restart. The card in Backlog is on the board for them to see |
| 84 | 9b | `evals/tech-lead-fix-did-not-help/` | No grader checks that `src/cli.js` is unchanged, or that no `plan.md` was written (M5 of the review of 9b) | Leave: `stats.js` and `tally.js` are checked, and no plan. `cli.js` is the one file left |
| 85 | 9b | `test/watch-failed-test.test.mjs` | No test for a kill before the advice is written on the card; a probe showed that it works (M6) | Leave: A probe showed it works, and `test/watch-failed-test.test.mjs:250` covers the kill after the write |
| 86 | 9b | `README.md:795,968` | Goes with task 11 (M7) | Already fixed |
| 87 | 10a | `lib/team/core/project/comment-ticket.ts`, `isQuoteOf` | A quote of one letter passes. Whole words, and at least two unless it is the whole answer | Card |
| 88 | 10a | `lib/team/understand-run.ts`, `sourceProblem` | A file named as a source may be the Tech lead's own file in `.scratch/`, or `.git`. Only tracked files outside `.scratch/` should count | Card |
| 89 | 10a | `lib/watch/cut-off-cards.ts` | The user writes criteria during the look, then temper is killed: the card is Blocked with "temper builds only cards in Ready", though the user did nothing wrong. The choice it gives works | Leave: Misleading words once, and the choice on the card works |
| 90 | 10a | `lib/team/one-role-runs.ts`, `dropRunOfUser` | It moves to Ready without reading the column first: a move of the user between the poll's list and this step is overwritten | Leave: A window of one poll, on a card that the user has just written criteria for |
| 91 | 10a | `lib/team/core/decisions/role-step.ts`, `MODEL_REASONS` | STATUS says "every task is built from the plan" for the look at a comment, which has no plan | Fix now |
| 92 | 10a | `test/watch-comment-ticket-run.test.mjs` | A test's name promises a secret in the comment too, but only the report has one; "nothing" isn't tested with a lost reply | Fix now |
| 93 | 10a | `lib/watch/cut-off-cards.ts` | After a kill the run goes on by itself, and PROGRESS says "you: moved the card to Ready", which the user didn't do. Replaced once the team starts | Leave: Replaced as soon as the team starts |
| 94 | 10a | `lib/team/core/project/comment-ticket.ts` | The user's comment is a "Quote reply" to temper: the words of temper in it pass as the user's | Card |
| 95 | 10a | `lib/team/understand-run.ts` | A kill between clearing the run and the move to Done can leave two "We understood" lines on the card, and costs one more session | Leave: One more session after a kill in a window of one write |
| 96 | 10a | `lib/team/role-phases.ts` | While Kaneo is away, a Tech lead with a full memory works on in a comment's run, and the log repeats its line at each poll | Leave: A repeated log line while Kaneo is away |
| 97 | 10b | `lib/watch/comment-replies.ts:49` | The memo holds the stage and not which question: a ticket that is answered and Blocked again within one cycle isn't told of the second stop until a restart | Leave: A look takes longer than one poll, so the poll in between sees the card In Progress and the second question is told |
| 98 | 10b | `lib/watch/comments-to-tickets.ts:55-62,75-79` | The user reopens the ticket of a merged small pull request: replies owed there stop, and a half-made ticket from it stays in Backlog. A half-made one from the last pull request also stays when the user merges before the next poll | Leave: The user reopens a ticket whose pull request is merged. A card in Backlog is left, in sight |
| 99 | 10b | `lib/watch/comments-to-tickets.ts:77,92-101` | `?? NaN` as "matches nothing", and `const waits = {…}` only to be spread at once: say both plainly | Fix now |
| 100 | 10b | `lib/watch/late-tickets.ts` | A ticket added and Done between two polls, or while temper is off, isn't seen as late: the last pull request still says "passed" | Leave: Only a ticket that a person finished by hand between two polls. They know that no test saw it |
| 101 | 10b | `lib/watch/comments-to-tickets.ts` | On a small pull request temper replied that a change will be made and not to merge yet, and the user merges by hand before it is built: the change is lost, as a `read` reply counts as dealt with. Also: when a pull request that is ready already can't be read, only the watch log says so | Leave: The user merges against "Don't merge yet." The README says the change is lost and to comment again |
| 102 | 10b | `lib/watch/comments-to-tickets.ts`, the question after 15 minutes | **First to fix (N1).** It says only "failed 6 times in a row: HTTP 502 … Put that right", and names neither the comments nor the pull request. Put "the comments on <url> could not be read or made into a ticket" before the failure | Fix now |
| 103 | 10b | `askIfItLasts` | A failure whose text changes at each poll never reaches the user (older code, probed) | Card |
| 104 | 10b | `lib/watch/comment-replies.ts` | A last reply that GitHub takes only after the QA run says that the tests don't run again | Leave: A reply that GitHub takes late has one sentence that is out of date |
| 105 | 10b | `lib/watch/comments-to-tickets.ts`, `answeredByTeam` | It also counts a round that answers no comment | Card |
| 106 | 11 | `lib/team/`, `endOfRun` | "Thanks!" left while the last QA card runs: all e2e tests run once more, as a ticket that isn't understood yet counts as not Done. It goes against ruling 8 of session 6, and against the README's "not after a comment that asks for no change". From reading, not probed. Costs one run, nothing is lost | Fix now |
| 107 | 11 | `lib/team/made-cards.ts`, `reopenIfDone` | When the user moved the last QA card to Done, a comment or a late card leaves it there, but a Bug card for red checks and the Chore for main bring it back. The README says so; decide whether it is wanted | Card |
| 108 | 11 | `lib/team/core/pull-request/ticket-replies.ts`, `understoodReply` | "We understood: … The team builds it" has no "Don't merge yet.", though the change isn't in yet. In a repo without drafts a user can merge without it. The README warns; the reply could too | Fix now |
| 109 | 11 | `test/readme-examples.test.ts` | `as never` hides the handoff's shape from the type check | Leave: A cast in one test. The text that the test compares is still proven |
| 110 | 11 | `lib/watch/last-pull-request-facts.ts`, `bugsFixed` | "Bugs found and fixed on the way" also counts a Bug card that the user closed without a fix. Count only those whose pull request was merged | Card |
| 111 | 11 | `lib/board.ts:262` | A card with two `type:` labels for a moment gets whichever Kaneo lists first, which looks random. temper puts the new label on before it takes the old one off (`understand-run.ts`). The live test looks at it (1i) | Leave: The live test looks at it (1i) |

## Decided by the whole-branch review of pull request 2, 2026-12-31

58 to 111 are decided in the table above. New: N1, the longest time in QA's rules has no unit (fix now). N2, after each restart every merged small pull request is read twice, about 200 `gh` calls for 30 tickets (card). N3, duplicates and names: `inParagraphs` twice, four helpers that cut a text, two `leftToUser`, two `withLook`, `builtOfCard` in `e2e-tests.ts` (card).
