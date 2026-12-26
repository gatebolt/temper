# Architect: Backlog holds a finished card

Read at 39656e4f; nothing was run. Corrected after `backlog-design-attack.md`. Paths are under `lib/` unless they start with `test/`. This replaces ruling 10 of `design-tasks-7-8.md`, on the user's decision.

## The rule
A finished card in Backlog is on hold: temper does not move it, does not push to its pull request and does not look at its checks, and STATUS says once that temper has stopped. When the user moves it to Ready, In Progress or In Review, temper follows the pull request again; a pull request that is merged or closed ends the card as today.

## The design in one idea
The record already has a phase for "left to the user": `blocked`. Upkeep skips it but still sees a merge or a close (`upkeep.ts:209-238`), and `isToFollowAgain`/`followAgain` start it again once the card is in Ready, In Progress or In Review (`watch/pr-upkeep.ts:137-154`). So the first poll that finds the card in Backlog writes STATUS and sets the record to `blocked`. No new phase, no new field and no second way back.

## What was settled
| Question | Answer | Why |
|---|---|---|
| Merge main and push? | No | spec story 39 says "on hold". The way back merges main anyway, as it goes through upkeep from the start |
| Red CI, or a conflict? | Not looked at, so no fix, no comment and no Blocked. The next look is after the way back; then the fix or Blocked as today | sending it to a fix or to Blocked moves the card |
| "Ready to merge" in STATUS? | Not written while on hold. If it was there already, it is replaced by the text below | one rule for both phases, `ci` and `review`. The user can still merge: that ends the card in Done |
| Upkeep that keeps failing? | It never Blocks a card in Backlog. The log has each failure until the 15 minutes are over, then goes quiet as today. The way back clears the count (`pr-upkeep.ts:150`), so a lasting failure Blocks the card once it is followed again | on hold wins; nobody waits for that pull request now |
| Merged or closed? | As today: the check stands before the new code (`upkeep.ts:221-234`). Merged: Done. Closed: stays in Backlog, no move and no comment. Both clean up | decision 6 and the README |
| STATUS | Now: `temper has stopped, as the card was moved to Backlog`. Next: nothing. It is the text that a build and landing already use | written once, as the record is `blocked` from then on, also after a restart |
| Order of the two writes | STATUS first, the record last | Kaneo without an answer: `tell` throws, the record is unchanged, the next poll does both again. Kaneo refusing for good: a note in the log, as for every `tell` |
| The label `ready-to-land` | Upkeep still skips it (line 238 stands before the new code). Landing takes the label off and writes the same STATUS (`land.ts:675`, `581-588`). At the next poll, a record that is `building` stays so and goes on by Ready as table B says; one that is `ci` or `review` is put on hold | no change to landing |
| An Initiative with a project pull request | The same code and the same rule, but no STATUS: the team never built it, so it has no story to go on with (`team/card-ticket.ts:110-118`). `projectBlocks` can still move it out of Backlog. Neither can happen before TEMPER-110. Ready: `resumeInitiatives` moves it to In Progress, then it is followed again | `test/upkeep.test.mjs:808`: the same rules for a project |

## Cases
"Record" is the phase in `prs.json`.

| Card, record | What happens | Result |
|---|---|---|
| in Backlog, `ci` or `review`: checks green, red, none or pending; main moved; conflict | first poll: STATUS, record `blocked`. Later polls: nothing | stays in Backlog; no push, comment or NEEDS YOU |
| in Backlog, `blocked` (it was Blocked before) | as today: nothing | STATUS keeps "and the card waits for you" |
| in Backlog, `building` (waits for a fix, or stopped at landing) | as today: `user-moves.ts` writes STATUS, Ready goes on | unchanged, table B |
| on its way to a fix, half sent as Kaneo failed (`isToFix`, record still `ci` or `review`) | on hold like the others; `isToFix` stays on | Ready: followed again, then `finishSending` sends it to its fix |
| Backlog → Ready | `followAgain`: STATUS "waits for its checks", record `ci`, move to In Progress with `Following the pull request again` | green: In Review. Red or conflict: fix, or Blocked after a restart |
| Backlog → In Progress | `followAgain`, no move by temper | the same |
| Backlog → In Review | `followAgain`, no move by temper | green: stays, STATUS "ready to merge". Red: back to the team |
| Backlog → Done | nothing; record stays `blocked` | cleaned up when the pull request ends |
| Done → Backlog, record `ci` or `review` | put on hold as in the first row | STATUS says Backlog |
| Backlog → Blocked, Grilling, Testing or a column temper doesn't know | nothing | waits for one of the three columns |
| temper restarts while on hold | the record is on disk, so nothing is written again. The team's memory of the card is gone, as after every restart | the way back works; red CI then Blocks |
| card deleted | as today, `cardless` | |

### Moves at the same moment
| The user moves the card to Backlog | Result |
|---|---|
| just before temper moves it to In Review | `columnOf` is read directly before the move, as for Done: no move, record unchanged. The next poll puts it on hold |
| before `sendToFix` reads the card (red CI, conflict), or just before temper Blocks it for failing upkeep | `sendToFix` gives false. `CardSpeaker.block` reads the column directly before the move: it stays, STATUS says Backlog, and upkeep sets the record to `blocked` as it does now |
| just before landing Blocks it | the same in `block`, and landing takes the label off. Landing leaves the record alone (`land.ts:570-579`): `building` goes on by Ready as table B says; `ci` is put on hold at the next poll |
| while `send` writes that a fix comes, also to Done or any other column | `send` reads the column directly before its move: no move. The rest goes on as if the user had moved the card a moment later, see "The move in `send`" |
| while main is being merged | that one push still goes out, as for Done (known limit in decision 13). The next poll puts it on hold |
| between `followAgain`'s STATUS and its move | `moveOutOfReady` reads the column again; upkeep in the same poll puts it on hold |
| out of Backlog while temper writes the hold | no column is written, so nothing is undone; the next poll follows it again |

Known limits:
- In the second row the comment `CI failed` can still be written, and the log says `CI red — blocked` or `conflict with main — blocked`, both as for Done.
- The reads that `moveCard` makes before its own write (`board.ts:405-418`) stay a small gap, as everywhere.
- GitHub fails for 15 minutes on a card already on hold: `block` writes STATUS twice, once. If Kaneo fails between those two writes, STATUS keeps "and the card waits for you" until the card is followed again.
- A fix that was decided before the hold is not looked at again: from Ready the Engineer starts with that failure, also when the user has put CI right meanwhile. Table B has the same for a card that waits for its fix, and the Engineer can report that there is nothing to fix.
- A held card costs one more reading of the board's cards a poll, as every record in `blocked` does (`followAgain` calls `findCard`).

## The change
| File | Change | Lines |
|---|---|---|
| `workflow.ts` | after `LANDABLE`: the set below | 148 → 151 |
| `upkeep.ts` | the block below, after line 238 and before `finishSending`; line 270 asks the set; import `temperStopped` | 283 → 291 |
| `watch/card-speaker.ts` | `block`: read the column into a const and ask the set in place of `=== COLUMN.done`; STATUS names that column. `send`: read the column before the move | 78 → 82 |
| `vm/status.ts` | `prState`: a `blocked` record whose card is not in Blocked | +4 |
| `prs.ts` | one comment line at `phase`: `'blocked'`: left to the user, also on hold in Backlog | +1 |

About 20 lines. `watch/pr-upkeep.ts` does not change.

```ts
// workflow.ts
// A finished card stays in these, as only the user puts it there while its pull request is open.
export const KEPT_BY_USER = new Set<string>([COLUMN.backlog, COLUMN.done]);

// upkeep.ts, upkeepPr
  if (card.column === COLUMN.backlog) {
    await tell(card, temperStopped(`as the card was moved to ${COLUMN.backlog}`));
    // Last, so that a STATUS that Kaneo did not take is written at the next poll.
    prs.update(rec.cardId, { phase: 'blocked', noneSeen: 0 });
    say(`on hold — the card is in ${COLUMN.backlog}`);
    return 'skipped';
  }
// ... and before the move to In Review:
      const column = await board.columnOf(card.id);
      if (column !== null && KEPT_BY_USER.has(column)) return 'skipped';

// watch/card-speaker.ts, block
      const column = await ctx.board.columnOf(card.id);
      if (column !== null && KEPT_BY_USER.has(column)) {
        await tell(card, temperStopped(`as the card was moved to ${column}`));
      } else { ... }

// watch/card-speaker.ts, send, in place of the `if` around moveCard
    if (card.column !== COLUMN.inProgress && (await isStillThere(card))) {
      await ctx.board.moveCard(card.id, COLUMN.inProgress, `Back to the team: ${whatBroke(failure)}`);
    }
// ... and beside it
  // The user may have moved it while STATUS was written, and then it stays where they put it.
  const isStillThere = async ({ id, column }: Card) => (await ctx.board.columnOf(id)) === column;

// vm/status.ts, prState, before the line with PR_STATES
  if (phase === 'blocked' && ticket !== null && !blocked.includes(ticket)) {
    return 'left to you: move its card to Ready to have it followed again';
  }
```
`temper status` needs its line, or it says "needs you: its card is Blocked" of a card in Backlog (`vm/status.ts:45-49`). The text is true for every column but Blocked. A card whose board is left out of a cycle has no ticket there, and keeps the old line, as today. Line 235 (Done) stays: Done writes no STATUS and leaves the record alone.

### The move in `send`
Included, as "stays put" is the user's decision. It is sound because it adds no new state: without the move, the card is what table B calls "finished, waits for a fix", moved by the user a moment after `send`. The rest of `send` runs as before:
- **`isToFix`** stays on, and the failure stays the last event. **Record:** `building`, so upkeep leaves the card alone but for a merge or a close; the hold above is for `ci` and `review`. **Label** `ready-to-land`: off, so landing does not come back.
- **`saidToGoOn`** has the id, so the next poll finds the card out of In Progress and writes `temper has stopped, as the card was moved to <column>` (`user-moves.ts:44-53`), once, for Backlog and for Done. Not in `send`: one place writes it (decision 6).
- **Ready or In Progress** then starts the fix. After a restart the place is lost, as for every card that waits for a fix.
- It compares with the column that was read, not with the set: a move to any column wins, and a card that the user already put in In Progress needs no move.

| Caller | Gets | What it does with it |
|---|---|---|
| upkeep, red CI or conflict (`upkeep.ts:182`, `257`) | `sendToFix` gives true, as before | returns `'fixing'`: no `CI failed` comment, no Blocked. False would do both |
| landing, red gate (`land.ts:727`) | true | returns without Blocking; the label is off already. Only a card in In Review gets here with a move; one in In Progress has none |
| `finishSending` in upkeep (`upkeep.ts:240`) and landing (`watch/landing.ts:43`) | true | upkeep returns `'fixing'`, landing goes to the next card. False would go on to merge main, or land |

Kaneo fails at the new read: `send` throws before the label and the record, as when the move fails today, and is done again at the next poll, or the card is put on hold if it is in Backlog by then.

## Tests to write
Each is seen failing first. Run only these files, with the PATH line of constraints.md.

`test/upkeep.test.mjs` (real `upkeepPr`, fake GitHub and Kaneo):
1. `a card in Backlog is on hold: ...`, a loop over `ci` with green, `ci` with red (`runs: [RED_RUN]`), `ci` with no checks, `review` with main moved, `review` with a conflict. Two calls: both `'skipped'`; `sendToFix` and `finishSending` are `assert.fail`; `told` has exactly the one text; no push, no comment; column Backlog; record `blocked`.
2. The same once with `kind: 'project'`.
3. `on hold, it still ends with its pull request`: after the hold, MERGED gives Done, CLOSED stays in Backlog with no move comment; both: worktree and record gone.
4. `a card in Backlog that waits to land is left to landing`: label on, record `ci`: `told` empty, record unchanged.
5. `STATUS that Kaneo did not take is written again`: `tell` throws once; the record is still `ci`; the next call tells and sets `blocked`.

`test/watch-upkeep.test.mjs`, in "a finished card that temper holds" (whole cycle, `finished()`; Kaneo misbehaves through `setKaneo`):
6. `on hold in Backlog says so once, and goes on from <column>`, for Ready, In Progress, In Review, each held and with `isHeld: false`: start with record `ci`, In Progress and green checks, and poll once: the card is in In Review and STATUS is on the card. (`finished()` puts none there, so the first write is a POST.) Move it to Backlog; three polls give one `PUT /comment/`, counted as `statusEdits` in `test/watch-user-moves.test.mjs:220`, and one `on hold` line in the log; after the move and up to three polls: In Review, `ready to merge`, no NEEDS YOU, no session.
7. `with red CI on hold gets its fix only once it is back`: nothing in Backlog; Ready: `assertSentToFix(t, 'ci-failed')`.
8. `half sent to its fix and then put on hold is still sent on from Ready`: Kaneo refuses the move, the user moves the card to Backlog, then to Ready.

9. `that the user moves to <column> while STATUS says that a fix comes stays there, and Ready brings the fix`, for Backlog and Done, each from red CI in upkeep and from a red gate at landing (fake `land` that calls `sendToFix`, card moved to In Review first). `t.setKaneo` can only refuse, so wrap `fetch` as `userMovesAt` in `test/watch-user-moves.test.mjs` does: the user moves the card at the first STATUS write that has "will fix it". Then: the column stays, no `Moved to In Progress`, no NEEDS YOU, no `CI failed` comment, label off, record `building`, `isToFix` on. Next poll: STATUS says the column, once in three polls. Ready: In Progress, `isToFix` still on (the watcher is paused, so no session starts).
10. `is sent on when Kaneo cannot say where it is just before the move`: that one GET gets 503; one event, and the next poll sends it.

`test/vm-status.test.ts`: 11. a `blocked` record whose ticket is not in `blocked` prints the new line; one that is prints the old one.

## Existing tests that change
| Test | Change |
|---|---|
| `test/watch-upkeep.test.mjs:442` "is not pulled back when the user has moved it elsewhere: it is Blocked as before" | the column becomes Testing: Backlog is no longer Blocked, and the path stays covered |
| `test/watch-upkeep.test.mjs:378` "moved to Done just before it was to be Blocked stays there" | a loop over Done and Backlog |
| `test/watch-upkeep.test.mjs:113` "failing upkeep leaves a card that the user put in Done there" | a loop over Done and Backlog |
| `test/upkeep.test.mjs:184` "moved to Done just before it goes to In Review stays there" | a loop over Done and Backlog |
| `test/vm-status.test.ts:1368` "what is open, in plain words" | its report has LINK-3 with record `blocked` but `blocked: []`: put LINK-3 in `blocked`, so the last lines say `Blocked:   LINK-3`; add LINK-4 with record `blocked` for test 11 |

Found by searching the tests for Backlog and for the text of `temper status`. `test/watch-upkeep.test.mjs:206` (Blocked, then Backlog) stays as it is.

## Corrections in design-tasks-7-8.md
- **13, Upkeep, first bullet,** add: "A card in Backlog is on hold (user's decision, see the end): STATUS once, record to `blocked`, `'skipped'`. This comes after the line with `'building'`."
- **13, `CardSpeaker.block`:** "in Done it writes `as the card was moved to Done`" becomes "in Done or Backlog it writes `as the card was moved to <column>`".
- **13, two moves:** "to In Review (Done now: ...)" becomes "to In Review (Done or Backlog now: ...)".
- **13, `followAgain`:** the sentence "Backlog with a pull request that upkeep follows stays as today: the spec lets go of the pull request only for Done." becomes "A card on hold in Backlog has the record `blocked`, so Ready, In Progress and In Review follow it again."
- **Known limits,** first bullet: "`close` and `sendToFix` have the older, somewhat longer gap: one STATUS write." becomes "`close` has the older, somewhat longer gap: one STATUS write."
- **Table B,** "finished, record `ci`, `review` or `blocked`": the row "the same | Backlog | as today" becomes "the same | Backlog | on hold: STATUS once, record `blocked`, no push, no move until its pull request ends or the user moves it".
- **Ruling 10** becomes: "Overruled by the user: Backlog holds a finished card too. A finished card in Backlog stays there when its checks turn green."

Text for `decisions.md`: "**Grill decision 7 (user, from the grill of 4.6 part 1, noted 2026-12-26): Backlog holds a finished card.** A finished card that the user moves to Backlog while its pull request waits for GitHub's checks stays there, also when the checks turn green. This overrules ruling 10 of design-tasks-7-8.md."

## Rulings for the pull request
1. On hold covers pushes, fixes and Blocked too, not only the move to In Review. If wrong: one condition.
2. A card already in review that is moved to Backlog is on hold in the same way. If wrong: one condition.
3. Moving it to In Review or In Progress ends the hold, as Ready does. If wrong: one condition.
4. A card that the user moves while temper says that a fix comes stays there, whatever the column; Ready starts the fix. If wrong: one condition.

## For a card in Grilling
- A finished card that the user moves to Blocked, Grilling, Testing or a column of their own while its checks run still goes to In Review on green (`upkeep.ts:269-271`), and to Blocked on red. Should any column that the user chooses hold it?
- A card on hold in Backlog can stay assigned to the bot: `handBackLeftovers` looks only at Done, In Review and Blocked (`watch/assignment.ts:44`). Landing that stops for a moved card has the same.
- `projectBlocks` moves an Initiative out of Backlog to Blocked when a card in it is Blocked (`workflow.ts:117-120`), and `rollUps` moves an Epic out of Backlog: to In Progress when a child has started, to Testing or Done when all are Done (`workflow.ts:101-109`). Is Backlog a hold for those too?

## For the user
Nothing.
