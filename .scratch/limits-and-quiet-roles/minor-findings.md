# Minor findings, for the whole-branch review

| # | Task | Where | What | Decision |
|---|---|---|---|---|
| 1 | 1 | `lib/team/role-session.ts`, `errorTextOf` | a good result, then an error at the end: the crash says "it gave no error" | with task 2 |
| 2 | 1 | `README.md:929` | "crashes or ends without a report … two times" can be read as two rules | with task 2 |
| 3 | 1 | `lib/team/role-session.ts:17` | import order | with task 2 |
| 4 | 1 | `scripts/eval-case.ts:45` | "refused handoffs" for every failed try | with task 2 |
| 5 | 1 | `test/team-second-try.test.mjs` | the expected text is worked out from another one | |
| 6 | 1 | `test/team-crashed-role.test.mjs` | `cutOff` holds the `Crashed:` note | |
| 7 | 2 | `lib/team/core/decisions/claude-trouble.ts`, `goOnAfterWait` | after nearly 3 days of outage the list of sessions is longer than one comment, and PROGRESS no longer reads back | |
| 8 | 2 | `lib/team/waiting-for-claude.ts`, `goOn` | each try in an outage commits a note and adds to NOTES, REPORTS and STATUS, up to about 96 a day; the pushes can start CI | |
| 9 | 2 | `lib/team/core/decisions/questions.ts`, `withWordOfUser` | also used for `claude-back`, where the user said nothing | |
| 10 | 2 | `lib/team/round.ts`, `whyTriedAgain` | without a transcript of the session that met the limit, PROGRESS says "its last session crashed" (by reading only) | |
| 11 | 2 | `test/watch-claude-trouble.test.mjs` | no test has `columnOf` fail while the card is not listed | |
| 12 | 2 | NEEDS YOU after a stop during a wait | says "while the Engineer was at work" | |
| 13 | 2 | `lib/watch/cycle.ts`, `mayClaimNext` | the old STATUS stays while temper is paused or Safety Net isn't ready | |
| 14 | 2 | `lib/watch/building.ts:47` | records of deleted or unwatched cards stay until temper restarts; harmless | |
| 15 | 2 | `lib/watch/cycle.ts:76`, `mayClaimNext` | the name reads as a question, but it writes | |
| 16 | 2 | `lib/watch/building.ts:49` | a finished card's `Next:` becomes "goes on where it stopped" | |
| 17 | 2 | `lib/watch/building.ts:36` | no new test needs the ticket in the record (by reading) | |
| 18 | 2 | `test/team-pr-replies-build.test.mjs`, `test/watch-claude-trouble.test.mjs` | both are over 400 lines | |
| 19 | 2 | `lib/team/role-phases.ts`, `announce` | in a first build STATUS can name the next role without the pull request link, usually for up to a minute (found with the flaky test) | |
| 21 | 3a | `lib/team/core/session-output.ts`, `openCalls` | a call that never gets its result stays open for the whole session, so a later note can name an old command; clear them in `readResult` | |
| 22 | 3a | `lib/team/core/decisions/quiet-role.ts` | all times are of the wall clock: set back during a look, a role that spoke counts as silent | |
| 20 | 3a | `lib/team/briefs/investigator.md` | a look could run a test in the role's folder and change files there, as the guard can't see programs | fixed in task 3a, round 2 |
| 23 | 3a | `lib/guard/git.ts` | a look can still change the role's index with `GIT_INDEX_FILE=…`, and write a file in the role's folder with `git diff --output=…` from its own; only on purpose (both probed) | |
| 24 | 3a | `lib/team/briefs/investigator.md` | two unclear words after the shortening: "as that pauses the watcher", and "It becomes the Engineer's first failing test" ("It" is the command); 2 words are left | |
| 25 | 3b | `lib/team/quiet-look.ts`, `card-build.ts:98` | no test notices when these go: `isRunning` while a look runs, `refuseUnsafe` at settling, the kept log, the redacted cause, a look that systemd ended | |
| 26 | 3b | `lib/team/quiet-look.ts`, `verdictIn` | a look that ended because of its setup, such as an unknown model, is told as "it crashed"; "it ended with an error" is true for both | |
| 27 | 3b | `.github/workflows/ci.yml` | each new test file deals the slow files over the jobs anew, so a job can pass the 5-minute limit after any task (seen once); the number of jobs only reshuffles them. Lasting: split the 6 files over 100 s, or give jobs their files by time | |
| 28 | 3b | `lib/team/saved-looks.ts:47`, `card-ticket.ts:45-58` | a refused look stays in the story file until the next write; a stop or crash in that minute, with one more Kaneo error, brings it back and the role's report goes missing from the card (probed). Fix: a `dropUnwritten()` on the ticket. Look at it first | |
| 29 | 3b | `lib/team/saved-looks.ts` | at the last chance, when the start message can't be uploaded, the look's stderr and snapshots are deleted without being uploaded (by reading) | |
| 30 | 3b | `lib/team/saved-looks.ts` | a look kept for the next write after an outage never gets a time entry (by reading) | |
| 31 | 3b | `lib/watch/time-entries.ts`, `logTime` | its own note can throw on a full disk (by reading) | |
| 32 | 4 | `lib/team/cited-lines.ts:10` | `localhost:5432 — …` and `14:05 — …` have the form of a line in a file, so such a look is `failed` (probed); the rules allow neither form | |
| 33 | 4 | `lib/team/card-ticket.ts:61` | finding 28 is left in one order: an outage at a last chance, then a refusal for good, drops the wrong look (by reading). Finding 28 itself is fixed in task 4 | |
| 34 | 4 | `lib/team/round.ts:103` | a refused report whose leftover git was killed keeps `index.lock`, and the next note then Blocks the card | |
| 35 | 4 | `test/team-stopped-cards.test.mjs:477` | the save now fails in `removeIndexLock`, so `git merge --abort`, which the name of the test is about, never runs | |
| 36 | 5a | `lib/watch/card-speaker.ts`, `send` | temper is killed inside the sending, and CI is green again (or the comment deleted) at the restart: STATUS stays false, and the card can stay in In Progress for good (probed). Look at it first | |
| 37 | 5a | `withNewestCodeReviewed` | after an unclear walk, comments that were answered count as unread; a card held only for an owed reply goes to the Tech lead with nothing new (by reading) | |
| 38 | 5a | `lib/team/finished-again.ts`, `held-again.ts`, `cut-off-cards.ts` | eight small breaks that the two main test files don't notice; listed in review 5a, minor 6 | |
| 39 | 5a | `lib/team/restored-card.ts`, `restore` | GitHub's comments are read before the criteria and the worktree, so for a half-built card a GitHub that is down is met first | |
| 40 | 5b | `lib/watch/pull-requests-again.ts`, `takeBranchToLand` | commits that somebody pushed on top of the team's last one land after the gates alone on a new computer; on the same machine the card is Blocked with both sides | |
| 41 | 5b | `phaseOf` | a draft that the user dragged to In Review before it landed is followed as ready (probed) | |
| 42 | 5b | `phaseOf` | a repo without drafts: a card killed between PROGRESS and the label after a later round reaches In Review without landing's gates (phase probed) | |
| 43 | 5b | `pull-requests-again.ts`, `makeBranchFromGithub` | a git error that is no `HostError` ends the whole poll, so the other cards wait too (probed with a made-up error) | |
| 44 | 6a | `lib/watch/seen-comments.ts:38` | the draft is made again at each poll while GitHub refuses the reply, also when the user made the pull request ready by hand (seen) | |
| 45 | 6a | `lib/watch/user-moves.ts:58` | Kaneo refused the move, then the user moves the card to Backlog: no stop reply, and the promise stays (seen) | |
| 46 | 6a | README, "While the card waits for its turn" | a card that had stopped and is back in Ready gets no reply to a new comment until its round is over | |
| 47 | 6a | `lib/watch/seen-comments.ts:24-59`, `pr-comments.ts:82` | five guards without a test; review 6a, minor 1 | |
| 48 | 5b | `lib/watch/pull-requests-again.ts` | a new build can still start on a new computer: merged before it ever landed (no `PR: ` line), branch deleted, card in Ready. Reading each Ready card once at a start closes it | |
| 49 | 5b | the same | after a merge and a restart, a card that the user brings from Done to Ready goes to Done once more; the second time it is built | |
| 50 | 5b | `finished-again.ts` | after a rebase of the whole branch, a question of the build and its `Answer:` are not kept, so the role may ask again (by reading) | |
| 51 | 6a | `lib/watch/seen-comments.ts:59` | a waiting card that the user drags to In Review and by hand back to In Progress is told "as soon as it can", though an idle temper starts at once | |
| 52 | 6a | the same line | the comment "Not there yet when Kaneo refused the move" doesn't say what "there" is | |
| 53 | 6a | `README.md:894` | "while the card waits for its turn" doesn't say that this needs the card in In Progress | |
| 54 | 5b | `lib/watch/pull-requests-again.ts:126`, `block` | Kaneo takes the move to Blocked and then fails on its comment: the reason is never said (probed) | |
| 55 | 5b | the same function | it doesn't look whether the user moved the card meanwhile (probed); `blockWhereItIs` does | |
| 56 | 5b | `pull-requests-again.ts:88` | a new computer during a second build of a merged card gives Done; needs `mergedAt` from `findPr` | |
| 57 | 6b | `core/rules-beyond-keys.ts`, QA | a broken change that touches none of the card's criteria can only be told in QA's summary, not fail the card; the Check can block (ruling: stays) | |
| 58 | 6b | `core/pull-request/public-words.ts` | a route such as `/home/settings`, and `~3/4`, become a folder, so such a question is unclear on the pull request | |
| 59 | 5b | `lib/watch/pull-requests-again.ts` | only the state folder is lost and the clone keeps the branch: a card merged meanwhile doesn't move to Done by itself (follows from the fix of the second build, not tested) | |
| 60 | 5b | `lib/watch/pull-requests-again.ts` | a landing without drafts that was cut between `openPr` and `prs.track`, and merged while temper was off, isn't moved to Done (by reading) | |
| 61 | 5b | `pull-requests-again.ts:139` | the check of the clone's branch on the way by the `PR: ` line has no test | |
| 62 | 6b | `core/pull-request/public-words.ts` | still shown: paths with escaped slashes, the rest of a path after a space, private IPv6, and a home of one folder right after a colour code | |
| 63 | 6b | `core/pull-request/public-words.ts:21` | a host name that starts with n, r or t gets out after a backslash (`WORK\temper-01`), and a plain-word host in `x\nme@app` with an escaped line end (probed) | |
| 64 | 6b | `core/pull-request/public-words.ts` | harmless text that goes now: `Chrome 100.70.1.2`, `sed -e/opt/x/`, a link or repo path that holds the whole home, `s3://bucket/data/a` with the home `/data` (probed) | |
| 65 | 5b | a scratch probe of review 5b (`P15`: a finished card in In Progress, Blocked or Ready after a restart), not a test of the repo | the probe passed in about 11 s, then its process never exited; it was stopped from outside after about 4 hours. The cause is unknown: it can be the probe, or temper's own code holding something open (a timer, a child process, a socket). The final review checks which | |
| 66 | 7a | `lib/watch/building.ts`, `returned()` | a claim whose answer was lost (Kaneo made the move) is recorded as `not-started`, while the card is in In Progress (probed); the sentence shown is still true | |
| 67 | 7a | `lib/watch/building.ts`, `whyNotTold` | a 401 or 403, also a stop because Kaneo rejects the key, says "can't be reached" of a Kaneo that answered | |
| 68 | 7a | `lib/team/closing.ts`, `tryToWrite` | also false when the story file can't be written on this machine, and then "Kaneo refused a part" is wrong | |
| 69 | 7a | `lib/team/closing.ts`, `leaveWorktree` | a tip that can't be read is null, so one failed read of the two counts as moved; no case found where it matters | |
| 70 | 7a | `lib/team/stop-in-words.ts` | an install or the gates on main that had ended just before the stop are called stopped | |
| 71 | 7a | tests of the stop | five breaks that no test notices: `left` with the ending's column, `wayOn` of the first stop, `beginStopSteps` after `startUp`, `stopIsOver` after `stopKeys`, `whyNotTold` in one of its two branches; see review 7a, minor 2 | |
| 72 | 7a | `lib/team/closing.ts` | PROGRESS told in a poll, then the user moves the card and the new PROGRESS fails at the stop: no line says so (probed) | |
| 73 | 7a | the same | the same silence when the poll wrote only a part of PROGRESS (by reading) | |
| 74 | 7a | `test/watch-stop-steps.test.mjs` | was 493 lines; look again after 7b, which moved its helpers out | |
| 75 | 7b | `lib/vm/update.ts`, `restart` | a watcher that runs but is not enabled stays off after `update --now` with a card at work; the output says so (probed) | |
| 76 | 7b | `lib/watch/cycle.ts`, `mayClaimNext` | `writeStatus` right before `pausedNow`, which writes the status itself: it can go | |
| 77 | 7b | `lib/watch/initiatives.ts:30` | a card that falls between two pages of a listing loses its way on for good and says "see the card" | |
| 78 | 7b | `lib/vm/show-stop.ts:110` | the first line named X, only Y has a record and the watcher was killed: nothing is said of X | |
| 79 | 7b | `lib/vm/show-stop.ts` | within a second after a watcher was killed with a card, `temper stop` can still say that the card is being built (by reading) | |
| 80 | 7b | `openBoard` in `lib/watch` | takes a board out of `skipped` before `m.ctxs` is replaced: when Kaneo then fails, its Blocked cards are missing with no `Not read` line for a while (probed) | |
| 81 | 7b | `lib/vm/running-watcher.ts:18` | a clock set back between two watchers shows the old list until the first report (probed); a watcher that ends by itself with a card at work can give its last list for some seconds (by reading) | |
| 82 | 7b | `README.md:672`, `lib/vm/update.ts` | a line that is not wrapped; the file has 462 lines, as before this task | |
| 83 | 8a | `lib/watch` | after `temper resume`, while Safety Net can't be installed, STATUS still says "temper is paused" | fixed in task 8a, round 1 |
| 84 | 8a | the test of step 2 | also passes without the label check in `workflow.ts`, so it doesn't guard that line | |
| 85 | 8a | `lib/team/restored-card.ts:316-329` | when only the first of two reads of the branches fails, the card is told "temper has no work of the team to go on from", which is false; Ready still restores it (by reading) | |
| 86 | 8a | `lib/watch/cut-off-cards.ts`, `user-moves.ts` | on a computer with no saved story a held card keeps its older STATUS until the build writes (by reading) | |
| 87 | 8a | `lib/team/core/ticket/older-build.ts:6` | a card whose branch was deleted before the first step, moved to Ready while temper was off, says "from another computer" on the same one (by reading) | |
| 88 | 8b | `lib/keys.ts`, `endSession` | when the current key can't be deleted, the older ones are not tried; the next start deletes them | |
| 89 | 8b | `lib/watch/user-moves.ts:34`, `notLookedAt` | a Ready card on which git or GitHub fails for good stays there with one line in the log and nothing on the card | |
| 90 | 8b | `lib/branch-clean-up.ts` | files that the user makes in the worktree of a merged card during a long outage of GitHub are deleted once it is back | |
| 91 | 8b | `lib/branch-clean-up.ts`, `leftBranches` | a `to-clean.json` that can't be read holds up the upkeep of that pull request until somebody deletes the file; `prs.json` is the same | |
| 92 | 8a | `lib/team/half-written.ts:21` | one half-written file that is named keeps the others too; with a conflict marker in another, none of the role's work is saved (rare; the fix is in review 8a, fix round 2). Look at it early | |
| 93 | 8b | `lib/watch/initiatives.ts` | older than this pull request: Kaneo moves an Initiative to Blocked and refuses the comment, so temper forgets that it Blocked it and never frees it (by reading) | |
| 94 | 8b | `lib/keys.ts:253` | a deletion that never works also stops the swap, so a role can lose the board after 24 h (ruling 61); possible: make the new key all the same in the last half hour | |
| 95 | 8b | `test/watch-beside-landing.test.mjs` | the test that each poll "writes the status" checks it once over three polls | |
| 96 | 8b | `lib/watch/initiatives.ts:42` | unchanged state is saved again at each poll while a move is refused; harmless. And finding 93 is real (probed): also a 403 halfway through `projectBlocks` forgets an Initiative that it just Blocked, so it is never freed. Look at 93 early | |
