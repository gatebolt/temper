# Architect: the design of tasks 7 and 8

These are decisions. They win over the task briefs, handover-4 and ruling E where they differ. Read at db84d923, and again at 07b0943c and b8de90ba after task 7's reviews; nothing was run. Paths are under `lib/`.
## The idea in five lines
1. The word of the user (`user-answered` or `retried`) is added in one place: `claimCard`, in the same turn as the card leaves `stoppedCards`. No poll adds events.
2. The poll (`user-moves.ts`) only writes STATUS and moves a held card to In Progress. In Progress is picked before Ready (`workflow.ts` tiersOf), so the card goes before new cards.
3. Just before temper asks, it remembers which `Answer:` comments are on the card. Only others count, for this stop alone. No text, time or move of a comment decides which stop is which.
4. A build that ends because the user moved its card is held with `wayOn: 'user-moved'`. Done differs in one thing: nothing is pushed.
5. What Ready means after a red main is worked out from the event list.
## Decisions
**1. An answer is used once.** `StoppedCard.answersBefore` has the `Answer:` comments (id and text) that were on the card just before its NEEDS YOU was first tried. An answer counts when it is not among them, or its text was changed since.
- **Written** once, in `endAs` (`closing.ts`), directly before `block`, when `needs.wayOn === 'answer'`: `build.answersBefore ??= answersNow(await ctx.board.comments(card), botId)`. A later try to tell the same stop keeps it, as the build is the same. `hold` copies it. A new build starts with null.
- **Read** by `user-moves.ts` and the claim: they read comments only when `answersBefore` is not null, in place of `wayOn === 'answer'`. `isToldAgain`, `textOf`, `offersAnAnswer` and "counted from which NEEDS YOU" go.
- **Never used twice:** a claim uses comments that are on the card, and in the same turn the hold is gone. The next hold's `answersBefore` is read after that, so it has them all.
- **Never lost silently:** whatever is written after the first try to ask is not in `answersBefore`, and the hold stays until a claim has read it.
- **Not an answer**, by the user's own rule (only on a card in Blocked, newer than its last stop): one written while the role works. The next stop asks anew. One that comes in the moment between the read and the question counts: better early than lost.
- **Why not ids in `user-answered`:** they keep out used answers, but an `Answer:` written while the role works, or on a `ready` stop, would then answer the next question before the user has seen it. This rule needs no second one. TEMPER-126 has to save `answersBefore` with the hold, like `tipAtStop`.
- **Who else can speak on or move a held card** (checked): only `blockUntyped`. `claimCard` returns before its own `block`; `lookAtOneNotHeld` leaves held cards out; `blockHalfBuilt` does since task 7 (`waitsForTeam`); a held card's record is always `building`, so upkeep and landing don't touch it.
- An answered card without a type label waits, as nothing would pick it. In Ready `blockUntyped` says so; once the label is back, the answer still counts.

| Order of events | Result |
|---|---|
| reply lost at the move to Blocked, at the comment, or at both; or the comment failed; an answer before the last try | it counts: `answersBefore` is from before the first try |
| then the user drags to In Progress before the stop is told in full | `close` puts it in Blocked again, holds it, and the next poll finds the answer |
| then the user drags to Ready, Backlog or Done before that (8b) | held as `user-moved` with `answersBefore`: Ready goes on with the answer; without one, a question is asked again |
| the held card is dragged to In Progress, Ready or Blocked, with or without a move by the bot | no effect on what counts |
| two stops with equal text, the first answer used, the second told only by `🔧`, any number of times | waits for a new answer |
| a second answer before the claim | both are used, oldest first |
| a second answer after the claim | not an answer; not used for the next stop either |
| `Answer:` on a `ready` stop, then a stop with `answer` | not used for the second |
| a used answer that the user edits after the next question | its new text counts |

**2. Exactly one start.** The order is now: STATUS, the move with its comment, and later the claim: read the comments, read the column again (it must still be In Progress, else null), then without any `await`: `goOnWith`, delete from `stoppedCards`, `heldBuild`. This replaces "goOnWith first, then move" of handover-4.
- Kaneo fails at STATUS or the move: the card is still in Blocked, and the next poll does the same again (STATUS is edited in place). The move was made and its reply lost: the card is in In Progress, so the next poll does nothing. The comment `Going on with your answer` can then be missing; STATUS has it.
- The claim can't read the comments: nothing has changed, the card stays held, and the next poll claims it (7a). The claim finds the card in another column: null, and the next poll reads the board again.
- An answer written between the move and the claim counts, as the claim reads again. One written after the claim is not an answer: the card is not in Blocked.
- **A move at the same moment:** `board.columnOf` is read directly before the move, after STATUS. Still the listed column, or Ready by now: move. In Progress: nothing. Deleted: nothing. Any other: no move, and STATUS is put right (6). Then set `card.column` to what was read, so that the claim in this poll sees it. A card that is not held: the same read directly before `block`; when it is no longer Blocked, nothing is posted. A plain reply needs no second read, as it moves nothing.
- **What is left:** the three reads that `moveCard` makes before its write, usually under a second. A move undone there loses nothing once 8b holds the card; the user moves it again.
*Why: every step can be repeated, and the one that can't is not split by a request.*
**3. See table A.** The user's drag to In Progress means the same as Ready. *Why: both say "go on".*
**4. A NEEDS YOU of the bot** has `userId === o.keys.botUser().id` and starts with `🔀 temper: Moved to Blocked\n\n✋ **NEEDS YOU**` or with `🔧 temper: ✋ **NEEDS YOU**` (`moveCard` writes the second when the card is in Blocked already, board.ts). A quote never stands at the start. The order is Kaneo's `createdAt`, one clock for all. At equal times the answer counts as later. This is only for the plain reply and the message after a restart (5), never for which answers are used. Real Kaneo comments have `userId` and `createdAt` (seen in comments.txt); the `Comment` type lacks `userId`: add it.
**5. After a restart** temper doesn't wait for an `Answer:`. A Blocked card that temper doesn't hold, whose newest NEEDS YOU promises to go on, gets one new NEEDS YOU. *Why: decision 1 says temper says it on the card, and the old promise is false from the restart on.*
- "Promises to go on": its options have ``comment `Answer: ...` `` or `goes on where it stopped`. The new NEEDS YOU has neither, so it is said once, also after a second restart or a lost reply.
- It "stands" only when the bot has made no later move on the card. So a person's own Blocked card gets nothing, nor does one that never could go on. A pull request stop says `follows the pull request again`: it survives a restart and gets nothing.
- An `Answer:` where none can help (way on `ready` or `none`, or after the new NEEDS YOU) gets one plain reply. It is said already when the newest reply of the bot is later than the newest answer. It keeps reading the card alone, now and in 8b: for a card not held there is nothing else, each NEEDS YOU is newer than what was used before it, and a mistake here costs one comment, never an answer.
**6. STATUS** is written by `user-moves.ts` with `continueStory`, before the move. Texts below. Don't call `nextStep` there: a throw would stop the whole watcher at every poll. *Known limit:* when the user drags the card to In Progress while another is built, STATUS says so only when the card starts.
- **STATUS doesn't promise a start that no longer comes (8b).** `Memo.saidToGoOn: Set<string>` has the ids of the cards whose STATUS says that temper goes on. `moveToInProgress` adds the id before it writes `goesOnSoon`; the claim takes it out where the card stops being held.
- `lookAtHeld` puts STATUS right when the id is in the set and the card neither goes on in this poll nor is in In Progress. In Blocked: `temperStopped('and the card waits for you')`. In any other column: `temperStopped('as the card was moved to <column>')`. Only then does it take the id out, so a failed write is made again.
- This is the one place that writes it: the claim still gives null and writes nothing, and `canStillMove` no longer writes. So STATUS is right at the next poll, with one write for each such move and no extra request at other polls. *Why in 8b: the text is wrong until then, but nothing is lost or started, and 8a first adds finished cards, which need the same.*
**7. Kaneo's limit.** Held cards in Blocked: one request each a poll. Other Blocked cards with a type (no Initiatives): one card a board a poll, by a cursor in memory, `Memo.blockedCursor: Map<projectId, number>`. `scanCursor` and `handledComments` are both used by `follow-ups.ts` for Done cards: don't touch them. *Why: a cursor needs no file.*
**7a. One card that Kaneo fails on doesn't stop the others.** A new `onCard` in `forbidden.ts`, beside `onBoard`, runs the work of one card.
- **Caught:** a `KaneoError` with any status but 0, 401, 403 and 429. Kaneo answered, and only this request is bad.
- **Passed on:** 401 (the watcher's key), 403 (`onBoard` skips the board), 429 (the limit is for the key), 0 (no answer: an outage, or the watcher stops), and all that is no `KaneoError`: `BotLoginError`, `HostError`, `ClaudeMissing`, a mistake in the code.
- **A whole outage with 5xx** still ends the cycle, and the watcher backs off: every poll starts with reading the boards.
- **Told** with `o.noteOnce`, once for each reason, in the log and not on the card, as Kaneo fails there. The next poll tries again. **Used around:** each held or finished card and the one not held in `user-moves.ts`; `columnOf` in `letGoOfDeletedCards`; the `block` in `blockUntyped` (one line; its column is set only when it worked); `claimCard` in `claimNext`.
- **The claim has the same weakness, and a second one:** a card that fails would be picked first again. `claimNext` therefore picks again, in the same call, with that card shown as In Review. It stays in the list, or an epic could look as if all its children were done; with nothing else it gives `idle`, so there is no loop without a pause. `m.lastBoard` is set only when the claim did not fail, or a failing card takes the turn of the others on its board.
- **A held card in Ready is never picked:** `asPicked` shows it as In Review, and the guard for Ready in `claimCard` goes. Else a card whose move is refused is picked and given back without end.
*Why: `upkeepAll` does the same for each pull request.*
**8. See table B.**
**9. Done with no pull request stays held.** `letGoOfEndedCards` becomes `letGoOfDeletedCards` and looks only for deleted cards. *Why: decision 6 says Done → Ready goes on, with no exception for a pull request; it costs a little memory until a restart.* The task 6 test "is moved to Done with no pull request" changes to: kept, and Ready goes on.
**10. The ending knows.** `leave` is the user's move (`movedTo`) and is held. A new kind, `pull-request-ended`, comes only from `CardBuild.letGo`, which only upkeep calls: nothing saved, not held, local files deleted, as today. Saving would make a commit that GitHub lacks, and `whyKept` (upkeep.ts) would then keep the worktree for ever. A deleted card stays as it is: `close` and `finishDeletedCard` delete its files.
**11. In the event list.** A Check's round with a gate that fails is recorded as `gate-in-doubt`, not `round`. So no rule can take it for a failure of the card, however the build ends meanwhile. Only main's answer `card-only` turns it into a `round`, and then the Engineer starts as today. In doubt means: merge main, then the Check again with its own findings. This also holds when main could not be asked. Landing: a card that stopped after its last Check merges main before it lands. *Why: TEMPER-126 saves the list, and nothing is kept beside it.*
**12. Closed in task 8.** `FinishedCard` gets the branch's tip at the handover, and `fixBuild` passes it on as `tipAtLastStop`. `withCodeOfOthers` and `hold` do the rest, also for a start refused after taking the code. *Why: about 6 lines; and Ready on a stopped landing would open the gap wider.* Main merged by upkeep counts as changed code too: at worst one QA and one Check more.
**13. Upkeep in Done:**
- `upkeepPr`: directly after the `if (hasEnded) {...}` block, before the line with `'building'`: `if (card.column === COLUMN.done) return 'skipped';`. In the `hasEnded` block, `to` is Done when merged or when the card is in Done; return `to === COLUMN.done ? 'done' : 'backlog'`. The clean-up is `forget()`, unchanged.
- `followAgain`: Done is not followed, so nothing changes. `landAll`: `landCard` already skips a card in Done and takes its label off. New: after the gates and before `host.push` in `pushTicket`, read `board.columnOf(card.id)`. In Done, throw `MovedToDone` (this is directly before the push), handled in `landFailure` beside `PullRequestEnded` as `waiting`, with STATUS `temperStopped('as the card was moved to Done')`; the next poll takes the label off.
- `upkeepFailed` and a red landing: both go through `CardSpeaker.block`. It writes STATUS, then reads the column directly before `block`; in Done it writes that other STATUS and does not move the card.
- Two moves in `upkeepPr` read `board.columnOf` again directly before them: to In Review (Done now: return `'skipped'`, record unchanged) and, after `stopBuild`, which can take long, the one at the end of the pull request (`to` is worked out from what was read).
- Backlog with a finished pull request stays as today (upkeep goes on): the spec lets go of the pull request only for Done.
**14. No file needs a split.** See the line counts. `land.ts` (over 700) is not under the cap and gets about 10 lines.
**15. Task 7 is one commit, task 8 is two.** Ready without an answer moves from task 8 to task 7, as it is the same code (replaces ruling E).
- 7: `feat(TEMPER-125): go on when the user answers`
- 8a: `feat(TEMPER-125): go on from a gate that is red on main` (questions 11, 12, and Ready for a finished card)
- 8b: `feat(TEMPER-125): follow the user's moves on the board` (Backlog, Done, upkeep, following again)
One review for 8a and 8b together.
## Table A: a held card (`stoppedCards`), never the card of `m.build`
"Answers": as decision 1 counts them. "answer" in the column wayOn means that `answersBefore` is not null. A card with no type label is left alone in every row.

| Column now | wayOn | Answers | What temper does |
|---|---|---|---|
| Blocked | answer | yes | STATUS, move to In Progress, `Going on with your answer` |
| Blocked | answer | no | nothing |
| Blocked | ready | yes, and the NEEDS YOU stands (4, 5) | the plain reply, once |
| Blocked | ready | no | nothing |
| Ready | answer | yes | STATUS, move to In Progress, `Going on with your answer` |
| Blocked | user-moved, `answersBefore` null | not read | nothing: nobody asked |
| Ready | any | no, or not read | STATUS, move to In Progress, `Going on where it stopped` |
| In Progress | answer | yes | claim: `user-answered`, with all of them, oldest first |
| In Progress | any | no, or not read | claim: `retried`; for a question the user has not seen yet no event, and it is asked next (as today) |
| any other | any | any | nothing; it stays held |
| deleted | any | any | let go, with its local files |

`none` is never held. If the user drags an answered card back to Blocked before it starts, the answer still counts and it goes on: Backlog is the column to wait in. A held card that is moved to Ready during the poll is not picked (`asPicked`): the next poll takes it up.
## Table B: the user's other moves

| Card | Moved to | What temper does |
|---|---|---|
| being built, or being taken up again | Backlog, In Review, Blocked, any other column | stops the role, saves history and files, pushes, STATUS, holds with `user-moved` |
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
export const sortByCreated: (comments: readonly Comment[]) => Comment[];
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
export type Answers = ReadonlyMap<string, string>;                   // by comment id; the comment's whole text
export function answersNow(comments: readonly Comment[], botId: string): Answers;
export function answersIn(comments: readonly Comment[], botId: string, before: Answers): string[];   // trimmed, oldest first
export function standingNeedsYou(comments: readonly Comment[], botId: string): string | null;
export function isAnswerIgnored(comments: readonly Comment[], botId: string): boolean;
// watch/forbidden.ts: false when Kaneo failed on this card
export async function onCard(o: CycleOptions, ticket: string, fn: () => Promise<void>): Promise<boolean>;
// watch/status.ts
export function asPicked(o: Options, m: Memo, cards: Card[]): Card[];
// watch/user-moves.ts
export async function takeUpStoppedCards(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void>;
// team/stopped-cards.ts
export function goOnWith(stopped: StoppedCard, answers: readonly string[]): StoppedCard;  // none: Ready
// StoppedCard and Build both get: answersBefore: Answers | null; null: temper did not ask for an answer
export type HeldFor = WayOn | 'user-moved';                         // StoppedCard.wayOn, and the last argument of hold (8b)
export async function letGoOfDeletedCards(o: CycleOptions, m: Holding, ctx: Ctx): Promise<void>;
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
**answers.ts.** An answer: content matches `/^\s*answer:\s*(\S[^]*)$/i`, not by the bot. `answersIn` gives the texts that decision 1 counts. `standingNeedsYou`: the newest NEEDS YOU, or null when a later comment of the bot is a move (`movedTo(content) !== null`). `isAnswerIgnored`: a NEEDS YOU stands, and an answer is later than it and than the bot's newest plain reply. So a used answer on a card that the user later puts in Blocked gets no reply.
**user-moves.ts.** For each card of `ctx.cards` except `m.build`'s: held in `stoppedCards` as table A; in `finishedCards` and Ready, without a followed record, the same move; in `finishedCards` and Blocked, only the plain reply. Then one card of the others in Blocked: `promisesToGoOn(optionsIn(standing))` gives `block(o, ctx, card, placeLostByRestart())`, else the plain reply if `isAnswerIgnored`. The plain reply is `board.comment`. After a move set `card.column = COLUMN.inProgress`. Each card runs in `onCard` (7a). Before a move or a `block` the column is read again (2). It runs in `respondToBoardMoves`, after `letGoOfDeletedCards`.
**claim.ts.** In this order: label `ready-to-land` gives null; stopped and In Progress: read answers if `answersBefore` is not null, then as decision 2; finished and In Progress: read the column again as for a stopped one, then `fixBuild` (no longer only `isToFix`; `asPicked` keeps followed ones away). `fixBuild` uses `progressToGoOn` and `tipAtHandOver`; when `isToFix` is false its phase is `{ kind: 'taking-up', what: 'card' }`.
**status.ts.** `asPicked` shows as In Review: a card in `stoppedCards` in Ready (task 7); a card in `finishedCards` in Ready, and a followed card in Ready as well as in In Progress (8a). Without this it is claimed and Blocked with "already has the branch".
**pr-upkeep.ts.** Follow again when the record is `blocked`, or is `ci`/`review` and the card in `ctx.cards` is in Ready. For Ready the order is STATUS, record to `ci`, `columnOf` (no longer Ready: don't move, go on with what the column is), move. Then set the column in `ctx.cards`. `upkeepAll` already keeps one failing card from the others. `isSentToFix` becomes: phase `building` and the card is in `stoppedCards` or `finishedCards`. Otherwise an answered card that waits in In Progress is Blocked after 15 minutes without GitHub.
**closing.ts.** `leaveWorktree` for every ending but `pull-request-ended`. When the ending is `leave` to Done, use `comparison(...).run()` (backup.ts) in place of `pushCommits`. `isWhereTemperPutIt` is true for `pull-request-ended`, so a move doesn't replace that ending. A `leave` tells in STATUS also what could not be saved or is not committed (the same list as `block`), then `leaveWithUser`, then `hold(m, ctx, build, 'user-moved')`, which copies `answersBefore`: it is not null when the user's move came between two tries to ask. That is no `ready`: no NEEDS YOU of this stop is on the card, so an answer used long ago must get no plain reply. In `stopNow`, `pull-request-ended` takes the place of `leave`.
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
| log, once for each reason | `KAN-1 watch: note — Kaneo fails on this card, so temper goes on with the others: <reason>` |
| STATUS after a move by the user | as today: `temper has stopped, as the card was moved to Backlog` |
## Files and expected lines (before → after)
| Commit | Files |
|---|---|
| 7, fixes 2 | `answers.ts` 58→50, `closing.ts` 144→149, `build.ts` 88→91, `card-build.ts` 360→361, `stopped-cards.ts` 107→111, `ways-on.ts` −4, `user-moves.ts`, `claim.ts`, `building.ts`, `forbidden.ts` +0; about 25 in all |
| 8a | `history.ts` 212→228, `next-step.ts` 309→326, `questions.ts` 160→161, `role-phases.ts` 130→134, `build-phases.ts` 244→248, `finished-cards.ts` 37→48, `card-build.ts` 361→365, `claim.ts` 84→88, `user-moves.ts` 84→90, `status.ts` 77→79, `prs.ts` +2 |
| 8b | `build.ts` 91→93, `closing.ts` 149→165, `card-build.ts` →367, `stopped-cards.ts` +2, `user-moves.ts` 90→98, `claim.ts` +1, `types.ts` +2, `options.ts` +1, `pr-upkeep.ts` 143→157, `card-speaker.ts` 72→78, `upkeep.ts` +10, `land.ts` +10 |
Task 7 is built, but for the row above; about 160 lines for task 8. `round.ts` (360) is not changed. If `card-build.ts` would pass 380, stop and report.
## Tests to add to those of the briefs
**Task 7:** those of 07b0943c and f63eebce are in the repo and stay, but for the ones named below. Still to add:
- after review 2, through the real cycle, each ending with a look at what the role got and how many sessions ran:
  - the reviewer's N1: the same question twice, one 503 at the comment of the second NEEDS YOU: the card waits in Blocked. The same with the user's drag to In Progress in place of temper's move, and with the reply to `Going on with your answer` lost.
  - an answer after a first telling whose reply was lost, at the move, at the comment and at both: used once. With the user's drag to In Progress before the second telling: used once.
  - a second answer while the role works, then a new question, also with equal text: not used, the card waits.
  - `Answer:` on a `ready` stop, Ready, then a question: not used, the card waits.
  - reading the comments before the question fails once: asked at the next poll, and the next answer is used.
  - pure: an answer in `answersBefore` doesn't count, with a changed text it does; times, texts of the bot and moves change nothing. The tests of `answersIn` that count from a NEEDS YOU go.
  - the reviewer's N2: KAN-1 fails at the claim, KAN-2 and three APP cards in Ready: the boards take turns.
**Task 8a**
- pure: `gate-in-doubt` gives merge-base, clear-scratch, Check round 2 with its findings; no failure counted by `whatNow`; red again: the same again; after an earlier failed Check and after a new card, `toldOfMovedWork` still works; `card-only` starts the Engineer as before. The random test gets the new event.
- whole: red on main at the Check, main put right, Ready: no Engineer, lands. Main not right: Blocked again.
- landing red on main, Ready: main is merged, no role runs, it lands. Main conflicts then: the Engineer.
- the user pushed code to a finished card: with nothing to fix, and with a stopped landing, QA and the Check run before it lands; also after a start that was refused after taking the code. Nobody pushed: no extra round.
- FinishedCards built by hand in tests get `tipAtHandOver` (watch-finished-card, team-finished-card).
**Task 8b**
- each row of table B, and Backlog while a held card is taken up: its answer is still given after Ready.
- a question told once with its reply lost, then the user moves the card to Ready or Backlog, with an answer and without: with one it is used once; without one the question is asked again.
- moved to Backlog while main is asked about a gate: after Ready main is merged and the Check runs, no Engineer.
- Done while a role works: no push after the move, the history is on the card, the unpushed commits are told; Ready then goes on and pushes.
- Done during the gates of landing, green and red: no push, not Blocked, stays in Done.
- upkeep that fails for 15 minutes leaves a card in Done there.
- pull request closed while the role works: nothing saved, not held, worktree gone.
- a used answer, the user drags to In Progress and later to Blocked: held, no plain reply and no restart message; after a real restart, one message.
- a card that waits its turn in In Progress, dragged to Backlog, to Done and back to Blocked without an answer, and one moved between temper's move and the claim: STATUS says so at the next poll, once, also when Kaneo refused the first write; the polls after it write nothing. The same for a finished card. The task 7 tests that expect this STATUS in the same poll now expect it at the next.
- set to Done at the moment upkeep moves it to In Review, Blocks it, or ends its pull request: it stays in Done.
- a finished card in Ready whose move is refused: the next card starts, and the watcher pauses between polls.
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
11. Kaneo failing on one card, with an answer, leaves only that card out. If wrong: one list of statuses.
**Known limits, for the handover:**
- A move by the user in the moment before temper's own write can be undone (decision 2). A push by upkeep that has started when the user moves to Done still happens. `close` and `sendToFix` have the older, somewhat longer gap: one STATUS write.
- `Answer:` on a stop with way on `ready`, moved to Ready before the next poll: the role doesn't get it and nothing is said. NEEDS YOU didn't ask for it.
- A card that makes Kaneo not answer at all looks like an outage, so it still stops the cycle.
- After a restart, a held card that `blockUntyped` had Blocked says only at Ready that its place is lost.
**For task 9 (README):** Ready, Backlog, Done and `Answer:`; Backlog is the column to wait in; what a restart does.
**For the user:** nothing. **For a card:** the one below; the older gap is closed in 8a.
**Not checked:** how Kaneo's editor stores `Answer:` when the user makes it bold or a list (session D's live test shows it); whether a test other than those named reads STATUS's "Next" while main is asked.
## Changes after task 7's review 1 (built in f63eebce)
The column is read again (2), `onCard` and the claim that picks again (7a), `lookAtHeld`. For task 8: `user-moved`, the column read again in `followAgain`, `CardSpeaker.block`, `upkeepPr` and the claim of a finished card, `asPicked` for finished cards in Ready, and `saidToGoOn` (6). Its rule for which answers count is replaced below.
## Changes after task 7's review 2 (what the builder of the last fixes does)
1. **Important 1:** decision 1 as it now stands. `closing.ts`: the one line before `block`. `build.ts`, `newBuild` in `card-build.ts`, `stopped-cards.ts`: `answersBefore`. `answers.ts`: `answersNow` and the new `answersIn`; `isToldAgain`, `textOf` go. `ways-on.ts`: `offersAnAnswer` goes, with its test. `user-moves.ts`, `claim.ts`: read when `answersBefore` is not null.
2. **Important 2, confirmed:** in `claimNext`, set `m.lastBoard` only after `claim` gave true.
3. **Minor 2:** the new log line (Exact texts). It is true in every case. The NEEDS YOU that is missing when a Block moved the card and its comment failed is older: it is in the card for Grilling.
4. **Plain reply:** no change, now or in 8b (5). **Minor 1 and 3:** in 8b, `saidToGoOn` (6).
## A card to post in Grilling, linked to TEMPER-125 (type Improvement)
**Title:** One card that Kaneo keeps failing on must not stop the watcher
**Description:** TEMPER-125 leaves a card out when Kaneo answers with an error for it alone: at the board moves and at the claim. Other steps still end the whole cycle, on every board, at every poll: `followUps` (`lib/watch/follow-ups.ts`), `rollUps`, `resumeInitiatives`, `projectBlocks` and `handBackLeftovers`. A build also waits for ever when Kaneo gives 5xx for its own card only, and no other card starts. To settle: `followUps` makes a card and then links it, so trying again after a failed link makes the card twice; that has to be right before its failures are left out. How long may a build wait for its own card while Kaneo answers for others, and what then? What of a card for which Kaneo gives no answer at all? When temper Blocks a card (no type label, or at the claim) and only the comment fails, the card stands in Blocked with no NEEDS YOU, and nobody says why: how is that told later? Done when a test for each step shows that a card on another board still starts.
