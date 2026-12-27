# Corrections to the designs, from the attacks before the code

They win over the text of the same task in plan.md. The findings behind them are in attack-<n>.md, attached to TEMPER-126.

## Task 1: text for the brief

**Files, in place of the lists:**
- Create: as in the brief.
- Modify, besides the brief's list: `lib/team/role-phases.ts` (`because`, the phase `trying-again`), `lib/team/build.ts` (that phase), `lib/team/build-phases.ts` (`orderSecondTry`), `lib/team/{restored-card,cut-off-card}.ts` and `core/decisions/{questions,restored-place,walk-the-chain}.ts` (the renamed field), `scripts/eval-shapes.ts`.
- Tests, besides the brief's list: `test/helpers/{fake-claude,build-rig}.mjs`, `test/helpers/going-on.ts`, `test/team-second-try.test.mjs`, `test/team-session-result.test.mjs`, `test/team-round.test.mjs`, `test/team-card-build.test.mjs`, `test/watch-transcripts.test.mjs`, `test/team-role-stop.test.mjs`, `test/team-questions.test.ts`, `test/team-ticket-comments.test.ts`, `test/team-progress-on-card.test.mjs`.

**Step 0 (new): the test seam.** The fake `claude` gets `apiError` on `resultEvent`: it first prints `{ type: 'assistant', parent_tool_use_id: null, error: <apiError>, message: … }`, then the result. `FAILS` becomes `{ apiError: 'model_not_found', resultEvent: { ...DONE.resultEvent, is_error: true } }`: a role that stops the card with no second try. A crash in a test is `{ exit: 3 }`, or `errorResult`.

**Signatures:**

```ts
// core/session-output.ts
export type LimitReport = { status: string; resetsAt: number | null; needsCredits: boolean }; // resetsAt in ms
// OutputReader gets: apiError(): string | null; limit(): LimitReport | null; apiFailure(): { status: number | null } | null
// limit(): the newest rate_limit_event, whatever its status. apiFailure(): from a result with terminal_reason 'api_error'.

// core/why-ended.ts
export function whyEnded(ended: {
  endedWell: boolean;
  stoppedByWatcher: boolean;
  apiError: string | null;
  apiFailure: { status: number | null } | null;
  limit: LimitReport | null;
}): EndCause;

// core/types.ts
export type FailedHow = 'refused' | 'crashed' | 'stuck';
export type FailedTry = { sessionId: string; how: FailedHow; why: string };
// SettledResult: { kind: 'died'; isCrash: boolean }   SessionResult: … | { kind: 'unavailable'; why: Unavailable }
// RetryNote: { reason: 'handoff-refused' | 'session-crashed' | 'session-stuck'; to; about; why } | Decision | Answered

// core/decisions/history.ts (RefusedTry and refusedTries are renamed, as a crash is not refused)
export type PlacedTry = FailedTry & { answersBefore: number };
// RoundSoFar.failedTries: readonly PlacedTry[]

// session-result.ts, used there and by resultOfRound in round.ts
export function resultOfBadEnd(ended: SessionEnded): SessionResult | null; // null: it ended well

// failed-tries.ts
export type TryAgain = { how: FailedHow; why: string };
export function verdictOn(round: Round, result: SessionResult, errorText: string, branch: string):
  { problem: NeedsYou | null; tryAgain: TryAgain | null }; // tryAgain replaces EndedRole.retryReason

// round.ts
export function secondTry(round: Round, failed: TryAgain, worktree: CardWorktree): Round;
export function whyTriedAgain(round: Round): string | undefined; // replaces isTryAfterRefusal
// core/decisions/stops.ts
export function failedTwice(step: RoleStep, tries: readonly FailedTry[], branch: string): NeedsYou; // replaces refusedTwice
```

`cause` on `SessionEnded` is worked out in `finalFacts`. In `follow`, `stoppedByWatcher` is also true when `options.signal?.aborted` is true once the session has ended.

**Words:**
- PROGRESS: `…, sessions <ids>, failed [["<session>","crashed","<why>",0]]`. The reader takes four items, and `how` must be one of the three.
- `because:` is `its last report was refused`, `its last session crashed` or `its last session was stuck`.
- The note of a crash: `Crashed:`, the header lines, `attempt: 2 of 2`, `why: <error, cut to 3,000, or "it gave no error">`, and the `what to do:` line of `cutOffText`. The note `Handoff refused:` stays letter for letter, as an eval holds it. `briefs/shared.md` stays, as the evals hold its text.
- NEEDS YOU: `try 1: <why>` for a refused report as today, `try 1: it crashed: <why>` for a crash. The last try decides the way on: `answer` after a refused report, `ready` after a crash (ruling 3).

**Step 1, rows to add or change:**

```ts
limit → resetsAt null: 'rate_limit', a rejected event, then an 'allowed' event
limit → resetsAt null: 'rate_limit' and a rejected event without a finite resetsAt
outage: 'unknown' with apiFailure { status: null }, and with { status: 502 }
crash:  'unknown' with apiFailure { status: 400 }, and with no apiFailure
crash:  'max_output_tokens'
null:   an error in a message of a helper (parent_tool_use_id set), then a good result
```

**Step 3, tests to add or change:**
- "a role that crashes once goes on from its saved work": also `because: its last session crashed`.
- "a refused report leaves its uncommitted files to the second try": no commit `save the unfinished work`.
- "a model that does not exist stops the card with no second try".
- "a role that systemd ends together with temper has not crashed": in a second try, the role's process gets SIGTERM and the watcher's signal is aborted during a poll. NEEDS YOU says that temper stopped, and never "two tries".
- In place of "the role gets the try it had": "a stop by temper uses no try": after Ready the role starts with `Cut off:` and has two new tries, as after every stop that the user ends.
- In `team-second-try.test.mjs`, the row "crashes" of "stops the card with that problem" moves to "two tries that both fail stop the card with both reasons".
- In `team-round.test.mjs`: "a session at its usage limit is unavailable, not dead", through `resultOfRound`.

**Step 4, in place of its last sentence:** `orderSecondTry` calls `saveUnfinishedWork` after `branchProblem` and only when `how` is not `refused`.

---

## Task 2: text for the brief

**Files, besides the brief's list:** `lib/team/role-steps.ts` (`EndedRole.trouble`), `lib/team/failed-tries.ts` (`unavailable` stops no card any more), `lib/team/failures.ts` (its words), `lib/watch/cycle.ts` (the hold), `lib/watch/boards.ts` (a board no longer watched). Tests: `test/team-questions.test.ts`, `test/team-progress.test.ts`, `test/team-story-changes.test.ts` (it lists every event), `test/watch-team.test.mjs`.

**Signatures:**

```ts
// core/decisions/claude-trouble.ts
export function troubleWith(
  why: Unavailable,
  at: { now: number; triesSoFar: number; errorText: string; branch: string },
): Trouble;
export function goOnAfterWait(progress: Progress, soFar: RoundSoFar): Progress;

// build.ts
| { kind: 'waiting-for-claude'; round: Round; wait: Extract<Trouble, { kind: 'wait' }>; errorText: string; isSaved: boolean }
// Changing: waitsInARow: number

// watch/types.ts
claudeHold: { cardId: string; projectId: string; ticket: string; why: 'login' | 'billing'; told: Set<string> } | null;
claudeMissingSince: number | null;            // both in Memo, and in memoOf
waitsFor(): StatusFile['waitsFor'];           // in CardBuild

// watch/building.ts
export const mayStartRole = (m: Memo): boolean => m.claudeHold === null;
export async function endHoldIfOver(m: Memo, ctxs: readonly Ctx[]): Promise<void>;
```

**The wait, step by step:**
1. `endRole` works out `trouble` once. For `ask-user` it is `role.problem`, and `m.claudeHold` is set when the build has no ending yet. `waitsInARow` goes up by one at `unavailable`, and to 0 at any other end.
2. `save` goes `secondTryAfter ?? waitAfter ?? nextStepAfter`. `waitAfter` gives the phase `waiting-for-claude` with `isSaved: false`. `progress` and `openRound` stay as they are.
3. The phase is handled in `advanceRole`. First: `branchProblem` stops the card, else `saveUnfinishedWork`, then `isSaved: true`. After that, each poll writes STATUS and PROGRESS with `tryToWrite` (the same text each time, so Kaneo is asked once) and gives back the same phase until `now >= wait.until`.
4. Then, in one advance: `branchProblem`; `progress = goOnAfterWait(progress, soFarOf(round))`; `orderRole` with the step from `nextStep(progress)`; changes `{ progress, openRound: null }`. Never through `between`.
5. `goOnAfterWait` adds `{ kind: 'stopped', soFar }` and `{ kind: 'claude-back' }`. When the events already end with such a pair, of the same start commit and with as many failed tries, it replaces that pair.
6. `questions.ts`: `afterStop` keeps `failedTries`; `afterUser` empties those of the role that goes on, before anything else, but not when the user answers a question that was asked of them. `claude-back` adds the "Cut off:" reply and keeps them.

`until` is the later of the reset plus 1 minute and `now` plus the waiting time of 1, 2, 4, 8, 15, 15 minutes. A reset in the past, or more than 8 days ahead, counts as none.

**Words:**
- PROGRESS: event `temper: Claude answers again`; `because: Claude answers again`. During the wait `now:` stays the role, with `because: temper waits for Claude until <date and time> UTC` and `next: <the same role>`.
- STATUS with a reset: `temper waits for your usage limit to reset, and goes on at 2026-12-27 14:06 UTC`. Without: `Claude takes no requests now, and temper tries again at … UTC: <error>`.
- `temper status`: `Waiting for your usage limit to reset: goes on at 14:06 (TEMPER-200).`, `Claude takes no requests now: temper tries again at 14:06 (TEMPER-200).`, `Claude can't sign in: see TEMPER-200.`, `Claude has a billing problem: see TEMPER-200.`, `The program claude is missing: temper looks for it until 14:15.` Only while the service runs.
- NEEDS YOU, login: `Claude did not accept the sign-in on this machine`, with the error. Before Ready: `on the watcher's machine, as the watcher's user, run claude and then /login, or do what the error says`. Billing: `Claude can't be used because of a billing problem`, with the error; before Ready: `check the billing of the Claude account`. Both are `ready`.
- A card that the hold keeps: `temper goes on with this card once Claude can be used again: see TEMPER-200`.
- `waitingInWords(ClaudeMissing)`: `temper waits for the program claude, which is missing now`.

**The hold:** in `cycle`, with no build and after the pause: `endHoldIfOver`, then, if `!mayStartRole(m)`, tell each card in In Progress that is in `m.saidToGoOn`, is not the hold's own and is not in `told`, and return `idle` without `sayIdle`. `endHoldIfOver` reads the column from the listing, else from `columnOf`. Board not read: the hold stays. `listedBoards` drops the hold of a board that is no longer watched.

**A missing `claude`:** `recoverFromFailedCycle` sets `m.claudeMissingSince ??= o.now()`, writes `status.json` and waits one poll with `backOff(o, m, o.pollMs())`. From 10 minutes on it stops as today. A cycle that ends well, or fails for another reason, sets it back to null. A `claude` that is missing when temper starts still ends it at once.

**Step 1, cases to add:** the error is in NEEDS YOU for `login` and `billing`; no error text; a reset in 10 seconds after three tries waits 8 minutes; `goOnAfterWait` twice leaves one pair with both sessions; it adds a second pair when a try failed in between.

**Step 2, tests to add or change:**
- "at a usage limit the card waits and goes on by itself": also the same start commit in PROGRESS, and the first session's proof counts.
- "a role that crashed, then met the limit, and crashes again is Blocked": three sessions, `try 1:` and `try 2:`.
- "a file that the role may not commit does not stop the card at a limit".
- "eight failed tries in an outage leave one `Claude answers again` in PROGRESS and one `Cut off:` in the note".
- "temper is killed during the wait": the next one Blocks the card, saves nothing twice, and Ready starts the role with `Cut off:`.
- "temper is killed after the role went on": PROGRESS with `Claude answers again` reads back, with the failed tries.
- "Kaneo fails while the wait is told": the wait goes on, and the role starts once.
- "a throttle is not called your usage limit".

**Step 3, tests to add:**
- "a board that sits a cycle out, or a listing without the card, does not end the hold".
- "a board that is no longer watched ends the hold".
- "a stopped card moved to Ready says that it waits for the hold, once".
- "the card moved away while its role ends holds nobody".

**Step 4:** both tests move the clock through `sleep`. The row "a missing claude" in `watch-outages-and-stops.test.mjs` and "a claude that is gone stops the watcher" in `watch-team.test.mjs` move it by 10 minutes.
