# Architect: the design of tasks 7 and 8

These are decisions. They win over the task briefs, handover-4 and ruling E where they differ. Read at db84d923; nothing was run. Paths are under `lib/`.

## The idea in five lines
1. The word of the user (`user-answered` or `retried`) is added in one place: `claimCard`, in the same turn as the card leaves `stoppedCards`. No poll adds events.
2. The poll (`user-moves.ts`) only writes STATUS and moves a held card to In Progress. In Progress is picked before Ready (`workflow.ts` tiersOf), so the card goes before new cards.
3. Answers are read only for a hold whose `wayOn` is `answer`. Such a hold always has its own NEEDS YOU, newer than every answer used before.
4. A build that ends because the user moved its card is held with `wayOn: 'ready'`. Done differs in one thing: nothing is pushed.
5. What Ready means after a red main is worked out from the event list.

## Decisions
**1. An answer is used once.** Nothing marks it: the way on does. Going on reads comments only when `wayOn === 'answer'`. After Backlog the hold is `ready`, so the used answer is not read again, and it is still in the events for a round that goes on. *Why: no second record that can disagree with the list.*

**2. Exactly one start.** The order is now: STATUS, the move with its comment, and later the claim: read the comments, then without any `await`: `goOnWith`, delete from `stoppedCards`, `heldBuild`. This replaces "goOnWith first, then move" of handover-4.
- Kaneo fails at STATUS or the move: the card is still in Blocked, and the next poll does the same again (STATUS is edited in place).
- The move was made and its reply lost: the card is in In Progress, so the next poll does nothing. The comment `Going on with your answer` can then be missing; STATUS has it.
- The claim can't read the comments: it throws, the card stays held, the next poll claims it.
- An answer written between the move and the claim counts, as the claim reads again. One written after the claim is not an answer: the card is not in Blocked.
*Why: every step can be repeated, and the one that can't is not split by a request.*

**3. See table A.** The user's drag to In Progress means the same as Ready. *Why: both say "go on".*

**4. A NEEDS YOU of the bot** has `userId === o.keys.botUser().id` and starts with `🔀 temper: Moved to Blocked\n\n✋ **NEEDS YOU**` or with `🔧 temper: ✋ **NEEDS YOU**` (`moveCard` writes the second when the card is in Blocked already, board.ts). A quote never stands at the start. The order is Kaneo's `createdAt`, one clock for all. At equal times the answer counts as later. *Why: losing an answer is worse than taking one early.* Real Kaneo comments have `userId` and `createdAt` (seen in comments.txt); the `Comment` type lacks `userId`: add it.

**5. After a restart** temper doesn't wait for an `Answer:`. A Blocked card that temper doesn't hold, whose newest NEEDS YOU promises to go on, gets one new NEEDS YOU. *Why: decision 1 says temper says it on the card, and the old promise is false from the restart on.*
- "Promises to go on": its options have ``comment `Answer: ...` `` or `goes on where it stopped`. The new NEEDS YOU has neither, so it is said once, also after a second restart or a lost reply.
- It "stands" only when the bot has made no later move on the card. So a person's own Blocked card gets nothing, nor does one that never could go on. A pull request stop says `follows the pull request again`: it survives a restart and gets nothing.
- An `Answer:` where none can help (way on `ready` or `none`, or after the new NEEDS YOU) gets one plain reply. It is said already when the newest reply of the bot is later than the newest answer.

**6. STATUS** is written by `user-moves.ts` with `continueStory`, before the move. Texts below. Don't call `nextStep` there: a throw would stop the whole watcher at every poll. *Known limit:* when the user drags the card to In Progress while another is built, STATUS says so only when the card starts.

**7. Kaneo's limit.** Held cards in Blocked: one request each a poll. Other Blocked cards with a type (no Initiatives): one card a board a poll, by a cursor in memory, `Memo.blockedCursor: Map<projectId, number>`. `scanCursor` and `handledComments` are both used by `follow-ups.ts` for Done cards: don't touch them. *Why: a cursor needs no file.*

**8. See table B.**

**9. Done with no pull request stays held.** `letGoOfEndedCards` becomes `letGoOfDeletedCards` and looks only for deleted cards. *Why: decision 6 says Done → Ready goes on, with no exception for a pull request; it costs a little memory until a restart.* The task 6 test "is moved to Done with no pull request" changes to: kept, and Ready goes on.

**10. The ending knows.** `leave` is the user's move (`movedTo`) and is held. A new kind, `pull-request-ended`, comes only from `CardBuild.letGo`, which only upkeep calls: nothing saved, not held, local files deleted, as today. Saving would make a commit that GitHub lacks, and `whyKept` (upkeep.ts) would then keep the worktree for ever. A deleted card stays as it is: `close` and `finishDeletedCard` delete its files.

**11. In the event list.** A Check's round with a gate that fails is recorded as `gate-in-doubt`, not `round`. So no rule can take it for a failure of the card, however the build ends meanwhile. Only main's answer `card-only` turns it into a `round`, and then the Engineer starts as today. In doubt means: merge main, then the Check again with its own findings. This also holds when main could not be asked. Landing: a card that stopped after its last Check merges main before it lands. *Why: TEMPER-126 saves the list, and nothing is kept beside it.*

**12. Closed in task 8.** `FinishedCard` gets the branch's tip at the handover, and `fixBuild` passes it on as `tipAtLastStop`. `withCodeOfOthers` and `hold` do the rest, also for a start refused after taking the code. *Why: about 6 lines; and Ready on a stopped landing would open the gap wider.* Main merged by upkeep counts as changed code too: at worst one QA and one Check more.

**13. Upkeep in Done:**
- `upkeepPr`: directly after the `if (hasEnded) {...}` block, before the line with `'building'`: `if (card.column === COLUMN.done) return 'skipped';`. In the `hasEnded` block, `to` is Done when merged or when the card is in Done; return `to === COLUMN.done ? 'done' : 'backlog'`. The clean-up is `forget()`, unchanged.
- `followAgain`: Done is not followed, so nothing changes.
- `landAll`: `landCard` already skips a card in Done and takes its label off. New: after the gates and before `host.push` in `pushTicket`, read `board.columnOf(card.id)`. In Done, throw `MovedToDone`, handled in `landFailure` beside `PullRequestEnded` as `waiting`, with STATUS `temperStopped('as the card was moved to Done')`; the next poll takes the label off.
- `upkeepFailed` and a red landing: both go through `CardSpeaker.block`. It reads the column first; in Done it writes that same STATUS and does not move the card.
- Backlog with a finished pull request stays as today (upkeep goes on): the spec lets go of the pull request only for Done.

**14. No file needs a split.** See the line counts. `land.ts` (over 700) is not under the cap and gets about 10 lines.

**15. Task 7 is one commit, task 8 is two.** Ready without an answer moves from task 8 to task 7, as it is the same code (replaces ruling E).
- 7: `feat(TEMPER-125): go on when the user answers`
- 8a: `feat(TEMPER-125): go on from a gate that is red on main` (questions 11, 12, and Ready for a finished card)
- 8b: `feat(TEMPER-125): follow the user's moves on the board` (Backlog, Done, upkeep, following again)
One review for 8a and 8b together.

## Table A: a held card (`stoppedCards`), never the card of `m.build`
"Answers": `Answer:` comments since the newest NEEDS YOU.

| Column now | wayOn | Answers | What temper does |
|---|---|---|---|
| Blocked | answer | yes | STATUS, move to In Progress, `Going on with your answer` |
| Blocked | answer | no | nothing |
| Blocked | ready | yes, and the NEEDS YOU stands (4, 5) | the plain reply, once |
| Blocked | ready | no | nothing |
| Ready | answer | yes | STATUS, move to In Progress, `Going on with your answer` |
| Ready | any | no, or not read | STATUS, move to In Progress, `Going on where it stopped` |
| In Progress | answer | yes | claim: `user-answered`, with all of them, oldest first |
| In Progress | any | no, or not read | claim: `retried`; for a question the user has not seen yet no event, and it is asked next (as today) |
| any other | any | any | nothing; it stays held |
| deleted | any | any | let go, with its local files |

`none` is never held. If the user drags an answered card back to Blocked before it starts, the answer still counts and it goes on: Backlog is the column to wait in. `claimCard` gives null for a held card that it finds in Ready (moved there during the poll): the next poll takes it up.

## Table B: the user's other moves

| Card | Moved to | What temper does |
|---|---|---|
| being built, or being taken up again | Backlog, In Review, Blocked, any other column | stops the role, saves history and files, pushes, STATUS, holds with `ready` |
| the same | Done | the same, but pushes nothing |
| the same | Ready | the same; the next poll moves it to In Progress and it goes on |
| the same | In Progress | nothing: it is there |
| the same, no worktree yet | any of these | not held; Ready builds it from the start |
| finished, waits for a fix or stopped at landing (record `building` or none) | Backlog, Done, In Review | nothing; stays in `finishedCards` |
| the same | Ready, then In Progress | move with `Going on where it stopped`; then its fix, or merge main and land |
| finished, record `ci`, `review` or `blocked` | Done | upkeep skips it until its pull request ends |
| the same | Backlog | as today |
| the same | Ready | `followAgain`: STATUS, record to `ci`, move to In Progress; also after a restart |
| the same | In Progress, In Review | as today |
| any with an open pull request, in Done | – | merged or closed: clean-up, let go, stays in Done |

## Interfaces
```ts
// board.ts
export type Comment = { ...; userId?: string | null };
export const sortByCreated: (comments: Comment[]) => Comment[];      // moved from follow-ups.ts
// prs.ts
export const isFollowedOnGithub: (rec: PrRecord) => boolean;         // phase is not 'building'
// team/core/ticket/needs-you.ts
export const NEEDS_YOU = '✋ **NEEDS YOU**';
export function optionsIn(needsYou: string): string;                 // after the last '**What you can do:**'
// team/core/decisions/ways-on.ts: wayOnOptions uses the same two constants
export function promisesToGoOn(options: string): boolean;
// team/core/decisions/stops.ts
export function placeLostByRestart(): NeedsYou;                      // wayOn placeLost
// team/core/ticket/story-changes.ts
export function goesOnSoon(isAnswered: boolean, building: string | null): Pick<CardStory, 'now' | 'next'>;

// watch/answers.ts (pure)
export const ANSWER_CANNOT_HELP: string;
export function answersIn(comments: readonly Comment[], botId: string): string[];
export function standingNeedsYou(comments: readonly Comment[], botId: string): string | null;
export function isAnswerIgnored(comments: readonly Comment[], botId: string): boolean;

// watch/user-moves.ts
export async function takeUpStoppedCards(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void>;

// team/stopped-cards.ts
export function goOnWith(stopped: StoppedCard, answers: readonly string[]): StoppedCard;  // none: Ready
export async function letGoOfDeletedCards(m: Holding, ctx: Ctx): Promise<void>;

// team/finished-cards.ts
export type FinishedCard = { ...; tipAtHandOver: BranchTip };
export function progressToGoOn(finished: FinishedCard): Progress;    // isToFix: as it is; else + stopped (soFar null), retried

// team/build.ts
export type Ending =
  | { kind: 'block'; needs: NeedsYou }
  | { kind: 'leave'; column: string }
  | { kind: 'pull-request-ended'; why: string };

// team/core/decisions/history.ts, in CardEvent
  // The Check found a gate that fails, and nobody knows that the card broke it.
  | ({ kind: 'gate-in-doubt' } & AcceptedRound)
export function blamedOnCard(progress: Progress): Progress;          // the last event, gate-in-doubt, becomes a round
```
**answers.ts.** An answer: content matches `/^\s*answer:\s*(\S[^]*)$/i`, not by the bot. `answersIn` gives the texts, trimmed, not older than the newest NEEDS YOU of the bot; none without one. `standingNeedsYou`: the newest NEEDS YOU, or null when a later comment of the bot is a move (`movedTo(content) !== null`). `isAnswerIgnored`: a NEEDS YOU stands, and an answer is later than it and than the bot's newest plain reply. So a used answer on a card that the user later puts in Blocked gets no reply.

**user-moves.ts.** For each card of `ctx.cards` except `m.build`'s: held in `stoppedCards` as table A; in `finishedCards` and Ready, without a followed record, the same move; in `finishedCards` and Blocked, only the plain reply. Then one card of the others in Blocked: `promisesToGoOn(optionsIn(standing))` gives `block(o, ctx, card, placeLostByRestart())`, else the plain reply if `isAnswerIgnored`. The plain reply is `board.comment`. After a move set `card.column = COLUMN.inProgress`, as `blockUntyped` does. No catch: Kaneo's failures go to the cycle, like its neighbours. It runs in `respondToBoardMoves`, after `letGoOfDeletedCards`.

**claim.ts.** In this order: label `ready-to-land` gives null; held or finished, in Ready, gives null; stopped and In Progress: read answers if `wayOn` is `answer`, then as decision 2; finished and In Progress: `fixBuild` (no longer only `isToFix`; `asPicked` keeps followed ones away). `fixBuild` uses `progressToGoOn` and `tipAtHandOver`; when `isToFix` is false its phase is `{ kind: 'taking-up', what: 'card' }`.

**status.ts.** `asPicked` shows a followed card in Ready as In Review too, not only one in In Progress. Without this it is claimed and Blocked with "already has the branch".

**pr-upkeep.ts.** Follow again when the record is `blocked`, or is `ci`/`review` and the card in `ctx.cards` is in Ready. For Ready the order is STATUS, record to `ci`, move, then set the column in `ctx.cards`. `isSentToFix` becomes: phase `building` and the card is in `stoppedCards` or `finishedCards`. Otherwise an answered card that waits in In Progress is Blocked after 15 minutes without GitHub.

**closing.ts.** `leaveWorktree` for every ending but `pull-request-ended`. When the ending is `leave` to Done, use `comparison(...).run()` (backup.ts) in place of `pushCommits`. `isWhereTemperPutIt` is true for `pull-request-ended`, so a move doesn't replace that ending. A `leave` tells in STATUS also what could not be saved or is not committed (the same list as `block`), then `leaveWithUser`, then `hold(m, ctx, build, 'ready')`. In `stopNow`, `pull-request-ended` takes the place of `leave`.

**next-step.ts.**
- `checkStep`: `doubted` is the newest `gate-in-doubt`, if later than the last Check `round`. With one: `merge-base` unless `base-merged` is later than it; then `clear-scratch` if needed; then the Check with `ownFindingsNote(doubted)`. It never counts as passed. Call `toldOfMovedWork` only when the last Check `round` failed, as `streakOf` throws without a failure.
- `land` becomes `landStep`: `merge-base` when the last `stopped` is later than both the last Check `round` and the last `base-merged`; else `land`.
- `nextRoundNumber` counts `gate-in-doubt` too, or two reports get one file name. `questions.ts` treats it like `round`.

**role-phases.ts, build-phases.ts.** `eventOf` gives `gate-in-doubt` when `result.failedGates` is not empty. `nextStepAfter` takes `next` from `looksAtMain(base)` when the next phase is `asking-main`. `lookAtMain` on null (card-only) uses `blamedOnCard(progress)` for the text and in `changes`. `handOver` sets `tipAtHandOver: { commit: worktree.tip() }`, after `clearScratch`.

## Exact texts on the card
| Where | Text |
|---|---|
| move, with an answer | `Going on with your answer` |
| move, without | `Going on where it stopped` |
| move, pull request | `Following the pull request again` |
| STATUS now, answer, other card at work | `temper has your answer, and goes on with this card after KAN-2, which is being built` |
| STATUS now, answer | `temper has your answer, and goes on with this card` |
| STATUS now, Ready, other card at work | `temper goes on with this card after KAN-2, which is being built` |
| STATUS now, Ready | `temper goes on with this card` |
| STATUS next, all four | `temper goes on where it stopped` |
| plain reply | `An answer can't bring this card on. Do what its last NEEDS YOU comment says.` |
| new NEEDS YOU, happened | `temper has restarted since it asked, and lost its place in this card. It cannot go on with a half-built card until TEMPER-126 is done (a card on temper's own board).` |
| its options | `finishOrStartAgain("the card's branch")`, as they are |
| STATUS after a move by the user | as today: `temper has stopped, as the card was moved to Backlog` |

## Files and expected lines (now → after)
| Commit | Files |
|---|---|
| 7 | new `watch/answers.ts` 45, new `watch/user-moves.ts` 85; `claim.ts` 74→88, `stopped-cards.ts` 107→104, `ways-on.ts` 51→60, `needs-you.ts` 50→57, `stops.ts` 346→355, `story-changes.ts` 206→216, `cycle.ts` 116→118, `types.ts` 144→146, `options.ts` 187→188, `follow-ups.ts` 79→77, `board.ts` +4, `pr-upkeep.ts` 143→144 |
| 8a | `history.ts` 212→228, `next-step.ts` 309→326, `questions.ts` 160→161, `role-phases.ts` 130→134, `build-phases.ts` 244→248, `finished-cards.ts` 37→48, `card-build.ts` 360→364, `claim.ts` →90, `user-moves.ts` →93, `prs.ts` +2 |
| 8b | `build.ts` 88→90, `closing.ts` 144→160, `card-build.ts` →366, `stopped-cards.ts` →100, `status.ts` 73→75, `pr-upkeep.ts` →155, `card-speaker.ts` 72→76, `upkeep.ts` +4, `land.ts` +10 |

About 165 lines for task 7 and 130 for task 8. `round.ts` (360) is not changed. If `card-build.ts` would pass 380, stop and report.

## Tests to add to those of the briefs
**Task 7** (Ready without an answer, from task 8's list, comes here)
- an answer written between the move and the claim is given to the role; two answers, one before and one after the move, in order.
- the claim can't read the comments: nothing is lost, one start at the next poll.
- answer used, role at work, Backlog, Ready: the answer is not given a second time (the hold is made by hand here; whole path in 8b).
- a bot comment that quotes a NEEDS YOU, and a person who pastes one, do not count as one; equal times count as later.
- after a restart: a stop with way on `ready` gets the new NEEDS YOU too; a `none` stop, a pull request stop, a person's own Blocked card and one that the bot moved since get none; a second restart adds nothing; a lost reply adds nothing.
- `Answer:` after the new NEEDS YOU: one plain reply. A second `Answer:`: one more.
- drag to In Progress, with and without an answer. A held card moved to Ready during the poll is not Blocked.
- contract: every stop of `stops.ts` with way on `answer` or `ready`, but the pull request ones, passes `promisesToGoOn(optionsIn(needsYouText(...)))`; every other fails it.
- GitHub out of reach for 15 minutes: an answered card that waits in In Progress is not Blocked.
- the helpers `goesOn` (team-stopped-cards, team-finished-card) post real `Answer:` comments; the claim adds the word.

**Task 8a**
- pure: `gate-in-doubt` gives merge-base, clear-scratch, Check round 2 with its findings; no failure counted by `whatNow`; red again: the same again; after an earlier failed Check and after a new card, `toldOfMovedWork` still works; `card-only` starts the Engineer as before. The random test gets the new event.
- whole: red on main at the Check, main put right, Ready: no Engineer, lands. Main not right: Blocked again.
- landing red on main, Ready: main is merged, no role runs, it lands. Main conflicts then: the Engineer.
- the user pushed code to a finished card: with nothing to fix, and with a stopped landing, QA and the Check run before it lands; also after a start that was refused after taking the code. Nobody pushed: no extra round.
- FinishedCards built by hand in tests get `tipAtHandOver` (watch-finished-card, team-finished-card).

**Task 8b**
- each row of table B, and Backlog while a held card is taken up: its answer is still given after Ready.
- moved to Backlog while main is asked about a gate: after Ready main is merged and the Check runs, no Engineer.
- Done while a role works: no push after the move, the history is on the card, the unpushed commits are told; Ready then goes on and pushes.
- Done during the gates of landing, green and red: no push, not Blocked, stays in Done.
- upkeep that fails for 15 minutes leaves a card in Done there.
- pull request closed while the role works: nothing saved, not held, worktree gone.
- a finished card, In Review → Ready, also after a restart: followed again, not claimed, not Blocked; also when Kaneo fails between STATUS, record and move.

## Rulings for the pull request
1. The word of the user is added at the claim; ruling E is replaced: Ready alone is in task 7. If wrong: one function.
2. The user's drag to In Progress means Ready. If wrong: one condition.
3. After a restart temper says at once, without an `Answer:`, that it lost its place, also for stops that Ready would bring on. If wrong: one condition.
4. A Blocked card with an unused answer goes on, also when the user dragged it back there; Backlog holds it. If wrong: one condition.
5. A card in Done without a pull request stays held until a restart. If wrong: one condition.
6. Done pushes nothing, so the last commits can be only in temper's clone; the card says so. The worktree is then kept when the pull request ends, as no commit may be lost. If wrong: one condition.
7. A Check with a gate that fails on main, or that main can't tell about, is no failure of the card. If wrong: one event kind.
8. A card stopped after its last Check merges main before it lands, with no new QA or Check, as upkeep does. If wrong: one step.
9. Code that others push to a finished card gets a new QA and Check; main merged by upkeep counts too. If wrong: one field.
10. Backlog doesn't let go of a finished pull request, as the spec says it only of Done. If wrong: one condition.

**Known limits, for the handover:** a move to Done in the few seconds in which upkeep works on that same card can be undone by it. When Kaneo loses the reply to a NEEDS YOU, it is posted twice, and an answer written between the two is not read.
**For task 9 (README):** Ready, Backlog, Done and `Answer:`; Backlog is the column to wait in; what a restart does.

**For the user:** nothing. **For a card:** nothing; the older gap is closed in 8a.
**Not checked:** how Kaneo's editor stores `Answer:` when the user makes it bold or a list (session D's live test shows it); whether a test other than those named reads STATUS's "Next" while main is asked.
