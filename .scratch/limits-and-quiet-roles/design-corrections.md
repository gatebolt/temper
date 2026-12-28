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

---

## Task 3: text for the brief

**Files, in place of the lists:**
- Create: `lib/team/core/decisions/quiet-role.ts`, `lib/team/quiet-look.ts` (start, follow, settle), `lib/team/saved-looks.ts` (put them on the card), `lib/team/look-worktree.ts`
- Modify: `lib/team/{build,role-phases,card-build,role-session,role-command,session-accounts,card-types}.ts`, `core/{note,types,session-output}.ts`, `core/ticket/story-changes.ts`, `core/roles/investigator.ts` (its example), `lib/watch/{session-environment,leftovers,options,types}.ts`, `lib/watch.ts`, `lib/{settings,scratch}.ts`, `lib/guard/{paths,git}.ts`, `lib/vm/{limits-command,status,tree-command}.ts`, `lib/team/briefs/investigator.md`, `scripts/eval-shapes.ts`, README
- Test: as in the brief, and `test/team-session-output.test.ts`, `test/team-note.test.ts`, the guard's tests, `test/vm-status.test.ts`, `test/vm-tree-command.test.ts`, `test/helpers/{fake-claude,watch-setup}.mjs`, `test/watch-keys.test.mjs`; the quiet notes in `test/{eval-scripts,team-parties,team-roles-verify,team-start-message}.test.ts`

**Step 1, in place of its text:** Settled on 2026-12-27, see `attack-3.md`. The guard lets a session read all that a look needs, so it gets no new permission. It gets one new refusal: the role's worktree is only read. A commit in a detached worktree directly in `.claude/worktrees/` changes nothing for the backup, the branch, `mainInBranch`, the proof or the snapshots.

**Signatures:**

```ts
// core/decisions/quiet-role.ts
export const LOOK_AGAIN_MS = 15 * 60_000;
export type Looks = {
  withoutProgress: number;
  lastLookAt: number | null; // when it ended
  lastLook: string | null;
  notBefore: number | null; // Claude takes no requests until then
};
export type Verdict = { result: 'working' | 'no progress' | 'stuck' | 'failed'; cause: string; evidence: readonly string[] };
export function quietMsFrom(stallMinutes: number | null): number; // at least 15 minutes
export function isTimeToLook(quiet: { now: number; lastActivityAt: number; quietMs: number }, looks: Looks): boolean;
export function afterLook(
  looks: Looks,
  verdict: Verdict,
  at: { startedAt: number; now: number; lastActivityAt: number; notBefore: number | null },
): { looks: Looks; stopBecause: string | null };

// quiet-look.ts
export type LookEnded = {
  at: number; // when it started
  quietMinutes: number;
  running: string | null;
  verdict: Verdict;
  stopBecause: string | null; // null too when the role spoke or ended meanwhile
  roleMeanwhile: 'silent' | 'spoke' | 'ended';
};
export type SettledLook = LookEnded & {
  worker: string; // whom it looked at
  session: { order: RoleOrder; startMessage: string; ended: SessionEnded; report: string | null } | null; // null: not started
};
export type Look = { soFar: Looks; running: RunningLook | null; unsaved: readonly SettledLook[] };
export const NO_LOOK: Look;
export function lookBeside(build: Build, ctx: Ctx, phase: PhaseOf<'running'>): Promise<{ look: Look; ended: LookEnded | null }>; // never throws
export function stopLook(look: Look): Promise<void>;
export function lookOfEndedRole(build: Build, ctx: Ctx, round: Round): Look; // after stopLook; never throws

// saved-looks.ts
export function saveLooks(build: Build, ctx: Ctx, chance: { isLastChance: boolean }): Promise<Look>; // throws only when it is not the last chance

// look-worktree.ts
export type LookWorktree = { path: string; refuseUnsafe(): void; writeNote(file: string, text: string): void; read(file: string): string | null; remove(): void };
export function makeLookWorktree(ctx: Ctx, sessionId: string, tip: string): LookWorktree; // .claude/worktrees/look-<session id>
export function deleteLookWorktrees(home: string): Promise<{ deleted: number; problems: { dir: string; err: Error }[] }>;

// build.ts, in Changing
look: Look;
// core/session-output.ts, in OutputReader
openCall(): string | null; // the newest tool call of the main session without a result: a Bash command, else the tool's name
// role-session.ts, in SessionPoll 'running'
runningNow: string | null;
// card-types.ts, in RoleOrder
looksAt?: string; // the worktree of the role that this session looks at, and only reads
// session-accounts.ts
export function addSessionBeside(o: Options, card: Card, sessionId: string): void; // before the last one
// core/ticket/story-changes.ts
export function lookEnded(story: CardStory, look: LookOnCard): Pick<CardStory, 'steps' | 'notes' | 'reports'>;
// core/types.ts, in the note 'quiet-session'
worktree: string;
// watch/types.ts, in Limits
quietMs: number; // replaces stallMs
// guard Context
readOnlyDir?: string;
```

**The look, step by step:**
1. `start` in `role-phases.ts` gives `look: NO_LOOK`. `lookAtRole` goes in this order: the role has ended → `await stopLook(build.look)`, then `endRole`, whose changes hold `look: lookOfEndedRole(…)`. Else the key swap (for the look's key too), `showRole` and `tryToWrite` as today. Then, with something in `look.unsaved`: `saveLooks`, and back. Else `lookBeside`, as the last thing.
2. `lookBeside` does one step. No look and `isTimeToLook` and `mayStartRole(m)`: start one. A look over 15 minutes: `stopLook`, then settle. An ended one: settle. Else nothing. Every error is redacted and becomes a `failed` verdict, after the worktree is removed.
3. Start: `tip = worktree.tip()`; `makeLookWorktree` with `safeGit(clone, ['worktree', 'add', '-q', '--detach', folder, tip])`; the note through `writeInside`, not committed; `addSessionBeside`; `startRole` with model `Sonnet`. The invocation has the task and the round of the role that is looked at, `role: 'investigator'`, and the note `{ from: 'watcher', to: 'investigator', about: { role, task, round }, reason: 'quiet-session', … }`. `log` comes from `findTranscript`, or is `none`.
4. Settle, without Kaneo: `refuseUnsafe`; `readSessionResult` with `{ startCommit: tip, main: { atStart: tip, now: tip }, byOthers: [], reviewed: null, earlierSessionIds: [], criteria: [], designFiles: null, testFiles: [] }`; read the report; `keepLog`; `accountFor`; remove the worktree. Never `removeCardComposeProject`, `settleEndedRole` or `saveRole`.
5. The verdict: `look: working` with `progress: yes` → `working`; with `no` → `no progress`; `look: stuck` → `stuck`. All else is `failed`, with the cause: `its report was refused: <why>`, `it ended without writing a report`, `it crashed: <error>`, `it had not finished after 15 minutes, and temper stopped it`, `it asked a question: <question>`, `it could not finish: <error>`, `Claude could not be used: <error>`, `it could not be started: <error>`, `the role ended first, and temper stopped it`.
6. `notBefore` is `until` of `troubleWith` when that says to wait, else null.
7. `saveLooks` attaches the start message and the history of every unsaved look, then makes one `ticket.write` with `lookEnded`, then `logTime` and `deleteLocalCopies`. In `save`, before `saveRole`: with something unsaved it gives `{ phase: { ...phase }, changes: { look } }`, so the loop goes on at once and a later failure does not save it twice. At the last chance a failure is a note in the log.
8. `card-build.ts`: `stopWhoeverIsAtWork(build)` stops the role and the look with `Promise.all`; `isRunning` is also true while the look runs; `finishDeletedCard` settles the look too, and saves nothing.
9. In this task `stopBecause` is only said in the log: `<ticket> watch: note — the Investigator finds <worker> stuck: <cause>`.

`isTimeToLook` is true when `now` is at least `lastActivityAt + quietMs`, at least `lastLookAt + LOOK_AGAIN_MS` when the last look ended after `lastActivityAt`, and at least `notBefore`. In `afterLook`, a `lastActivityAt` later than `looks.lastLookAt` first sets `withoutProgress` to 0 and `lastLook` to null; later than `startedAt`, `stopBecause` is null and `withoutProgress` is 0.

**The note:**

```
Quiet session:
from: watcher
to: investigator
about: engineer, task 2, round 1
quiet for: 15 minutes
running now: node --test test/import.test.ts, for 15 minutes
log: /home/temper/.claude/projects/<folder>/<session>.jsonl
worktree: /home/temper/.local/share/temper-watch/repos/o/app/.claude/worktrees/kan-1-export-csv
last look: no progress, the test had 6 minutes of processor time
```

`running now` is on one line, redacted, then cut to 300 characters. `none` when no call is open.

**The guard and the session:** for an order with `looksAt`, `roleCommand` adds `GIT_OPTIONAL_LOCKS: '0'` to the environment and `readOnlyDir` to the guard's context. `protectedWriteReason` then says `<path> is in the worktree of the role that you look at: read it, and change nothing there`. `checkGit` allows only `status`, `diff`, `log`, `show`, `blame`, `ls-files`, `ls-tree`, `cat-file`, `rev-parse` and `merge-base` when the git command works in that folder. The Docker project stays the card's.

**`briefs/investigator.md`, under "When a session is quiet", added at the end:** "The note names the role's worktree. You are in another one, which has the branch without the role's uncommitted files. Read the role's worktree there, and change nothing in it. Stop no process and no container that you did not start, and start no container."

**The card (`lookEnded`):** the step is `The Investigator looked at <worker>, quiet for <n> minutes: <result>, <cause>`, with the look's cost. The entry in REPORTS is from `the Investigator, about <worker>`, with the report, `sessionEnding` and the links. `now` and `next` stay.

**After a kill:** `startUp` calls `deleteLookWorktrees(o.home)` after `reapLeftovers`. It deletes real folders `look-<session id>` in `.claude/worktrees/` and in `.git/worktrees/` of each clone with `rm`, follows no link and runs no git. It says `watch: deleted <n> worktrees of the Investigator that a killed watcher left`. `foldersIn` of `scratch.ts` is exported for it.

**Step 2, in place of its text:**

```ts
quiet 14 min → no look; 15 → look; stall 60: 59 → no, 60 → look, the next one 15 min after that look ended
quietMsFrom: null → 15 min, 5 → 15 min, 60 → 60 min
working + progress → withoutProgress 0, stopBecause null
no progress ×3 → 1, 2, 3, null; the 4th → 'it made no progress in 4 looks in a row: <cause>'
no progress ×3, the role speaks, quiet again, no progress → 1, null; lastLook was null for that look
stuck → <cause>; stuck, but the role spoke after the look started → null, withoutProgress 0
failed → only lastLookAt and notBefore change
notBefore in 4 hours → no look before it, one after it
```

**Step 3, in place of its text.** First the test seam: the fake `claude` gets `{ running: command }`, which prints the tool call and then waits. Tests move the clock file, and give the look its session under `'KAN-1 investigator 1'`.
- "a quiet role gets a look, and is left alone while it works": as in the brief; also `running now` has the command and the minutes, a secret in the command is redacted, `now` and `next` in STATUS stay the role's, and the Engineer's report is accepted afterwards.
- "the look changes nothing on the branch": tip, index file and `git status` of the role's worktree, and the branch on GitHub, are the same; the look's worktree and its entry in `git worktree list` are gone.
- "the look removes no container of the role": a fake `docker` sees no `rm` before the role ends.
- "a role that speaks between looks starts the count again", and "a role that speaks during a look that says stuck goes on".
- "a role that ends during a look": the look is stopped before the next role starts, is on the card once, and the role's report counts.
- "the card is moved, or deleted, during a look": both sessions are gone, the cost of both is counted once, and no worktree of a look is left.
- "a look that is refused, crashes, can't start or never ends": four rows, the last over 15 minutes. The card stays In Progress, the role goes on, and the next look comes 15 minutes later.
- "Kaneo fails while the look's log is uploaded": one look, one cost, one entry in REPORTS once Kaneo answers.
- "a look that hits the usage limit": `failed`; none before the reset, one after it.
- "`temper stop` ends both sessions", and the card says what the look came to.
- "temper is killed during a look": the next start leaves no session, no key and no worktree of it, and the role's worktree is there.
- "`temper tree` shows the role as running after a look".
- In the guard's tests: "a look reads the role's worktree and can't change it": Read, `git status` and `git diff` pass; Write, `touch`, `echo >`, `git commit`, `git stash` and `git checkout` are refused, with `git -C` and after a `cd`; its own worktree stays writable, and a role without `readOnlyDir` is as before.

**Step 5, in place of its text:** `said('stall', …)` gives the time in use, so `temper limits`, `temper status` and `temper tree` show `15 min` for off, for none and for less than 15. `temper limits stall 5` answers `Stall set to 15 min: temper looks at a quiet role after 15 minutes at the earliest.` and writes 15. `temper limits stall off` answers `Stall set to 15 min, the shortest time.` The help: `stall <minutes>  How long a role is quiet before temper looks at it: at least 15. Off means 15.` and `off  Removes the cost limit, or sets the stall time back to 15.` Its last line says that a running watcher uses new limits from its next card. README: lines 630-635, 1141-1143 and 1592, and what a look is.

**Evals:** each `invocation.json` has the `quiet-session` note with `worktree`. `scaffold-case.sh` writes the role's log and a second folder as its worktree. Run `node scripts/eval-prompts.ts` for all six Investigator evals.

**For task 4:** it takes `LookEnded` as above. `roleMeanwhile` picks the `temper did` line, `stopBecause` stops the role in the same tick, before anything is written.

**Heartbeats are not a sign of life (found in a real session on 2026-12-27, Claude Code 2.1.358).** While a tool call runs, Claude Code prints a `tool_progress` line every 30 seconds, with `heartbeat: true`. temper counts each line as activity today, so a role with a hung command would never be quiet. In `core/session-output.ts`, a `tool_progress` line with `heartbeat: true` gives `isActivity: false`. An `api_retry` line stays activity, as Claude Code is then trying. Tests: "a heartbeat of a long command is no activity" in `test/team-session-output.test.ts`, with the line `{"type":"tool_progress","tool_use_id":"t1","tool_name":"Bash","parent_tool_use_id":null,"elapsed_time_seconds":30,"heartbeat":true,...}`; and in "a quiet role gets a look", the fake prints a heartbeat every 30 seconds while its command runs, and the look still comes after 15 minutes.

# For task 4, from the build of task 3


```ts
// lib/team/quiet-look.ts
export type LookEnded = { at: number; quietMinutes: number; running: string | null; verdict: Verdict; stopBecause: string | null; roleMeanwhile: 'silent' | 'spoke' | 'ended' };
export type SettledLook = LookEnded & { worker: string; session: { order: RoleOrder; startMessage: string; ended: SessionEnded; report: string | null; log: string | null } | null };
export type Look = { soFar: Looks; running: RunningLook | null; unsaved: readonly SettledLook[] };
export const NO_LOOK: Look;
export function lookBeside(build: Build, ctx: Ctx, phase: PhaseOf<'running'>): Promise<{ look: Look; ended: LookEnded | null }>;
export function stopLook(look: Look): Promise<void>;
export function lookOfEndedRole(build: Build, ctx: Ctx, phase: PhaseOf<'running'>): Look;
// lib/team/saved-looks.ts
export function saveOldestLook(build: Build, ctx: Ctx, chance: { isLastChance: boolean }): Promise<Look>; // one look; the rest stay in unsaved
export function deleteFilesOfLooks(build: Build, looks: readonly SettledLook[]): void;
```

- `lookAtRole` in `role-phases.ts` uses only `.look` of what `lookBeside` gives. `ended` is there for task 4 to stop the role in the same tick.
- The changes of `lookAtRole` reach the build only when it returns. If task 4 stops the role in it, `endRole` must see the new look: put it on the build first, or a settled look is lost.
- A look that ends with its role comes from `lookOfEndedRole`, not from `lookBeside`. INVESTIGATIONS needs both: `look.unsaved` has every one.
- `running` is redacted, on one line, and ends with `, for <n> minutes`. `verdict.cause` and `evidence` are redacted and on one line, but not cut.
- The log line `the Investigator finds <worker> stuck: <cause>` is in `endLook`.
- The README says in two places that TEMPER-126 still has to stop a stuck role: the list of cards, and "Stall" under Budgets.
- Tests: `quietArchitect`, `nextLook`, `SAYS_STUCK` and `SAYS_NO_PROGRESS` in `test/helpers/quiet-role.mjs`.
- The attack on the design of task 4 has not been done: it comes before its code.

# Task 4, after the attack on its design (2026-12-28)

This wins over the plan and over the section above.


### Signatures

```ts
// new lib/team/core/ticket/investigations.ts (pure)
export type TemperDid = 'left-alone' | 'role-went-on' | 'role-had-ended' | 'stopped-card' | 'tries-again' | 'gives-up';
export type Investigation = {
  at: number; // when it started
  about: Pick<HandoffName, 'role' | 'task'>;
  quietMinutes: number;
  running: string | null;
  verdict: Verdict; // of core/decisions/quiet-role.ts
  stopBecause: string | null;
  temperDid: TemperDid;
};
// The texts must be redacted already.
export function withInvestigation(ticket: string, before: readonly string[], newest: Investigation): string[];

// new lib/team/cited-lines.ts
// The first `<file>:<line>` in the evidence that is in none of the folders. Null when all are there.
export function lineNotThere(evidence: readonly string[], folders: readonly string[]): string | null;

// core/ticket/story.ts, in CardStory; newStory gives []
investigations: string[]; // `card: <ticket>`, then one text for each look; empty until the first look

// core/ticket/story-changes.ts
export type LookOnCard = Investigation & { ticket: string; worker: string; session: … as now … };
export function lookEnded(story: CardStory, look: LookOnCard): Pick<CardStory, 'steps' | 'notes' | 'reports' | 'investigations'>;

// quiet-look.ts
export type LookEnded = { at; about; quietMinutes; running; verdict; stopBecause; temperDid: TemperDid }; // roleMeanwhile goes
export function withWhatTemperDid(look: Look, temperDid: TemperDid): Look; // of the newest unsaved look

// role-phases.ts
export function endRole(build: Build, ctx: Ctx, phase: PhaseOf<'running'>, stuckBecause: string | null = null): Advance;

// role-steps.ts: OnTeam gets `stuckBecause: string | null`; EndedRole gets `wasStuck: boolean`
// failed-tries.ts
export function verdictOn(
  round: Round,
  result: ResultOfRole,
  ended: { errorText: string; stuckBecause: string | null },
  branch: string,
): Verdict;

// card-ticket.ts, in CardTicket
dropUnwritten(): void; // for a write that Kaneo refused for good: no later one makes its changes
// card-types.ts, in CardWorktree
removeIndexLock(): void; // left by a git command that was killed; only once the role has ended
```

### The text

```
🔎 **INVESTIGATIONS** — build started <time> UTC
What the Investigator found at each look at a quiet role, and what temper did next. Times are UTC.

card: TEMPER-200
```

Then, for each look, a blank line and a fenced block with exactly the lines of decision 15.

- `role`: `<role>, <taskText(task)>`, so `engineer, task 2` or `architect, the whole card`.
- `time`: `dateAndTime(at)` and ` UTC`.
- `running`: the text, or `nothing that temper can see`.
- `cause`: `stopBecause ?? verdict.cause`.
- `evidence:` with one `- ` line each, or `evidence: none`.
- Each value goes through `oneLine`.
- The number is how many looks the story has, plus one.

| `TemperDid` | `temper did:` |
|---|---|
| `left-alone` | `left it alone` |
| `role-went-on` | `nothing, as the role went on by itself` |
| `role-had-ended` | `nothing, as the role had ended` |
| `stopped-card` | `stopped it, as temper stopped work on this card` |
| `tries-again` | `stopped it, to try once more in a new session that goes on from its work` |
| `gives-up` | `stopped it, to move the card to Blocked, as this was its second try` |

`comments.ts`: `investigationsSection` comes last, and only when the story has investigations. The `card:` line is a plain entry. Each block is an entry with `lead: null`, `continued: 'Investigation <n>, continued:'` and one fenced passage.

### The steps

1. **`lookAtRole`**, in this order:
   1. The role ended by temper's stop: `{ phase }`, as today. Ended by itself: `stopLook`, then `endRole`, as today.
   2. `const { look, ended } = await lookBeside(build, ctx, phase)`.
   3. `ended?.stopBecause` is set and `o.signal?.aborted` is not true: `return endStuckRole(build, ctx, phase, look, ended.stopBecause)`.
   4. `look !== build.look`: `return { phase, changes: { look } }`.
   5. The key swap, `showRole`, `tryToWrite`, and `saveOldestLook` when something is unsaved, as today. Else `{ phase }`.
2. **`endStuckRole`** (private, in `role-phases.ts`): `build.look = look`, then `await phase.session.stop()`, then `return endRole(build, ctx, phase, stuckBecause)`. The look goes on the build first: if the stop throws, the look would else be settled and counted twice.
3. **`endRole`** gives `stuckBecause` to `settleEndedRole` in `team`. Its look is `lookOfEndedRole(…)`, and with `stuckBecause` set `withWhatTemperDid(thatLook, …)`:
   - `!role.ended.stoppedByWatcher` → `role-had-ended`. The role was faster, and its report counts.
   - `role.tryAgain !== null` → `tries-again`.
   - `round.failedTries.length > 0` → `gives-up`.
   - else → `stopped-card`.
4. **`settleEndedRole`**: `const stuckBecause = ended.stoppedByWatcher ? team.stuckBecause : null`, to `verdictOn`; `wasStuck: stuckBecause !== null`. `saveRole` then says `<Worker>: was stopped by temper, as it was stuck`.
5. **`verdictOn`**: after the refused report, `stuckBecause !== null && result.kind === 'died'` gives `afterFailure(round, { how: 'stuck', why: cutTo(LONGEST_ERROR, stuckBecause) }, branch)`.
6. **`quiet-look.ts`**:
   - `AtStart` gets `about`, from `watched.phase.round.step`.
   - `follow` awaits `setImmediate()` between `settle` and `endLook`, with the comment `// What the role printed while this look was settled is read first.`
   - `endLook`: ended → `role-had-ended`; spoke → `role-went-on`; silent → `left-alone`, or `stopped-card` when `stopBecause` is set, until `endRole` knows better.
   - `lookOfEndedRole`: stopped too → `stopped-card`, else `role-had-ended`.
   - `verdictOf` also gets the look's order. With `lineNotThere(evidence, [order.looksAt, order.worktree])` it gives `failed`, with the cause `its report names <file>:<line>, which temper can't find`. This runs before the worktree is removed, as now.
7. **`cited-lines.ts`**: only items for which `isLocationItem` is true. `fileOfLocation` and `lineOfLocation` exist in `line-format.ts`. A relative file is read with `readInside(folder, file)`. An absolute one is resolved with `realpathSync` first, then read with `readInside` from its own folder. Any error, or line 0, counts as not there.
8. **`saved-looks.ts`**: `lookOnCard` adds `ticket`, `about`, `running`, `stopBecause` and `temperDid`. For `left out`: `attempt(build, 'its text is still in the story file', () => ticket.dropUnwritten())`.
9. **`card-ticket.ts`**: `dropUnwritten` sets `lastTried = storyToChange()` and saves that story.
10. **`removeIndexLock`** in `unfinishedWork` of `card-worktree.ts`: `refuseUnsafeCommit()`, then `rmSync` with `force` on `git rev-parse --path-format=absolute --git-path index.lock`. `saveUnfinishedWork` in `round.ts` calls it first, before `undoConflict`.
11. **README**: 767 loses "stopping a role that is stuck"; 859 says five comments, with INVESTIGATIONS from the first look on; 921 adds a stuck role to the two tries; 1159-1161 say that a stuck role is stopped and tried once more, and that the second time Blocks the card.

### Rulings

- Ruling: "temper did" says what temper did and what for, not what comes later, as the new session or the move can still fail. STATUS and NEEDS YOU say how it went on.
- Ruling: a sixth line for a role that is stopped together with its look.
- Ruling: each block is shown in a code fence, with exactly the lines of decision 15.
- Ruling: the fourth look without progress keeps `result: no progress`, and its cause says that it was the fourth.
- Ruling: a look that names a line in a file that temper can't find is `failed`, and does not count against the role.
- Ruling: when Kaneo's board can't be read at all, a stuck role is stopped at the first poll after that.
- Ruling: a stuck role that left the branch goes to Blocked at once, as after a crash.
- Ruling: story files from before this version are not read, as the rules forbid compatibility. The pull request says so.

### Tests

Each is seen failing first. `quietArchitect` gets `then`: the sessions of the Architect after the first. In `looks` of `test/helpers/quiet-role.mjs`, the evidence `test/import.test.ts:8` becomes a line of a file that is in the test repo.

`test/team-investigations.test.ts` (new, pure):
1. The exact text of decision 15, with the title, the explanation and the `card:` line.
2. All six `temper did` lines; `nothing that temper can see`; `evidence: none`; `architect, the whole card`.
3. Line breaks in `running`, `cause` and `evidence` stay on one line.
4. The fourth look without progress shows `stopBecause` as its cause.
5. A long record goes on in part 2. With one more look, part 1 is the same text.
6. A story without a look has no INVESTIGATIONS comment.

`test/team-cited-lines.test.ts` (new):
7. A line that is there, in either folder and at an absolute path, passes. A missing file, a line after the end, line 0 and a symlink out of the folder do not. A command is left alone.

`test/team-stuck-role.test.mjs` (new, with a real build):
8. Stuck once: the session is gone; the unfinished file is committed; the second session's note starts with `Stuck:` and has the cause; PROGRESS says `because: its last session was stuck`; the block says `tries-again`; the card is In Progress.
9. Stuck twice: Blocked, NEEDS YOU has both causes, and the second block says `gives-up`.
10. A crash and then stuck: Blocked, with both reasons.
11. Four looks without progress stop the role. Three do not.
12. The cost limit is reached at the first stuck: Blocked for the cost, and the record does not say that a session started.
13. A secret in the cause is in neither the committed note nor the comment. A cause of 9,000 characters is cut in the note.
14. Comments fail: look 1 (no progress) can't be saved, look 2 says stuck, and the role is stopped all the same. Once Kaneo answers, both blocks are there once, in order, and the second session starts. Fails with today's order of `lookAtRole`.
15. The role prints a line while its look is settled: it goes on, and the block says `role-went-on`. Do it with a `refuseUnsafe` in a hand-made build that blocks for a moment while a real child process prints. Fails without `setImmediate`.
16. The role ends by itself just before the stop: its report counts, and the block says `role-had-ended`.
17. An `index.lock` in the worktree at the stop: the second session starts.
18. A first stuck session whose worktree can't be read: Blocked, and the block says `stopped-card`.

`test/team-saved-looks.test.mjs`:
19. Kaneo refuses a block for good, then `stop` with one 503 on the label: the role's report is on the card, PROGRESS says stopped, and the story file has no trace of the look (finding 28). The hand-made ticket there needs `dropUnwritten`.
20. The first INVESTIGATIONS comment is stored and its answer is lost: one comment with one block.

`test/watch-quiet-role.test.mjs`:
21. temper is killed after look 1, the card goes on from Ready, and the next look is `investigation: 2` in the same comment.

Changed: the two tests of minor 13; the four of `roleMeanwhile`, now `temperDid`; `LOOK` in `team-story-changes.test.ts`; the list of methods in `team-card-worktree.test.mjs:1033`, with a test that `removeIndexLock` removes the lock.

Three new test files move the slow files between CI's jobs (finding 27), so check the slowest job after the push.

