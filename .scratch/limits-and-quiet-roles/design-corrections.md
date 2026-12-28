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



# Task 5, after the attack on its design (2026-12-28)

This wins over the plan. Built in two parts, 5a and 5b.


### New `lib/team/proven-branch.ts` (moved out of `restored-card.ts`)

```ts
export const CANNOT_GO_ON = 'temper could not go on with the card';
export type Cannot = { cannot: NeedsYou };
export type ProvenBranch = { onTeam: CardOnTeam; worktree: CardWorktree; walk: Walk; reports: BranchReports; installCommand: string | null };
export function orCannot<T>(o: CycleOptions, names: CardNames, work: () => T): T | Cannot;
export function opened(ctx: Ctx, names: CardNames): CardWorktree | Cannot;
export function provenBranch(
  { ctx, card, names }: { ctx: Ctx; card: Card; names: CardNames },
  { recorded, elsewhere, takesFromGithub }: { recorded: RecordedPlace | null; elsewhere: Elsewhere; takesFromGithub: boolean },
): ProvenBranch | Cannot; // criteria, worktree, reports, walk, settings, plan and design put back: in the order of today
```

`restore` calls it with `withStop(place)` and `takesFromGithub: true`. Nothing else changes for half-built cards. `restored-card.ts` exports `pullRequestOf`, with `OnCard`. `card-worktree.ts` exports `namesOfBranch(ticket, branch): CardNames`, taken out of `branchesOfCard`.

### New `lib/team/finished-again.ts`

```ts
export type FinishedAgain = { finished: FinishedCard; said: readonly PrComment[] }; // said: the comments on GitHub, when PROGRESS names any
export async function finishedAgain(o: CycleOptions, ctx: Ctx, card: Card): Promise<FinishedAgain | Cannot | null>;
```

1. Read the card's comments. No PROGRESS by the bot: null. PROGRESS that `placeOf` can't read: `cannot`, "temper can't read its PROGRESS comment". `now` is not `done`: null.
2. `pullRequestOf`: an ended one gives null.
3. With a `commented` event and a pull request, read `conversation.comments`. A failure of GitHub that passes is thrown, not turned into `cannot`.
4. `provenBranch` with the place as it is (no `withStop`) and `takesFromGithub: false`, inside `orCannot`.
5. `events = eventsToGoOnFrom(walk, place.now)`; `tipAtHandOver = { commit: commitAtStop({ recorded: place.now.tip, noted: null }, walk, reports) }`.
6. When nothing is unclear, the card is in In Review and the last event is neither `landing-failed` nor `commented`: `markReadyToMerge`.
7. `isToFix: false`, `isInstalled: false`, `installCommand` from the settings, `wasOnGithub`: there is a pull request, or the branch is on GitHub.

### `lib/team/finished-cards.ts`

```ts
export type FinishedCard = { …as today…; tipAtHandOver: { commit: string }; isInstalled: boolean; installCommand: string | null };
export const isWork = (event: CardEvent | undefined): event is WorkForTeam;
export function placeOfFinished(o: Options, card: Card, finished: FinishedCard): Pick<CardStory, 'progress'>;
export function keepPlaceOfFinished(o: CycleOptions, ctx: Ctx, card: Card, finished: FinishedCard): Promise<void>; // continueStory with it
```

`placeOfFinished` is `placeOnCard` with `now: done`, and `next` from `nextStep`, or `you merge the pull request` after `ready-to-merge`. `handOver` sets `isInstalled: true` and the build's `installCommand`. `fixBuild` passes both on.

### New `lib/watch/held-again.ts`

```ts
export async function holdAgain(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<FinishedCard | Cannot | null>;
```

A card that is held already is given back. Else `finishedAgain`, `m.finishedCards.set`, then the owed replies: for each `round` event at `i`, `replyOfRound(o, events.slice(0, i + 1))`, queued when `isOwed(said, reply)`.

- `pull-request-replies.ts`: `replyOfRound(o, events): PrReply | null` comes out of `replyAfterRole`, which then only queues it.
- `core/pull-request/new-comments.ts`: `isOwed(all, reply): boolean`: not posted, and no `ready` mark names all of its comments.

### `lib/watch/card-speaker.ts`

```ts
export type Sent = { isSent: boolean; whyNot: string | null }; // whyNot: the team built it, and temper can't go on with it
sendToTeam(card: Card, work: WorkForTeam): Promise<Sent>;
```

- `sendToTeam`: `getCard`; not followed gives `{ isSent: false, whyNot: null }`; `holdAgain`; `cannot` gives its `happened`; else as today.
- `send`: the first `tell` has `goesBackToTeam(…)` and `placeOfFinished(…)` together.
- `isHeld`: held, stopped, or `savedStory` is there.
- `upkeep.ts` (conflict, red CI) and `land.ts:732`: when not sent, Block as today, and add to what happened: `temper could not give it to the team: <whyNot>`.

### `lib/watch/pr-comments.ts`

`takeNewComments(card, rec): Promise<'sent' | 'blocked' | 'none'>`; `upkeepPr` gives `fixing`, `blocked`, or goes on.

1. Not a ticket, not in In Progress or In Review, being built, or stopped: `none`, and nothing is read.
2. Nothing unread and read already: `none`.
3. Read the comments. Not held, and `newComments(read, [])` or `promisedComments(read)` has something: `holdAgain`.
4. `cannot` with new comments: `speaker.block(card, pullRequestNotFollowed(…))` with `There are new comments on the pull request, and temper could not go on with the card` and the reason, then the phase `blocked`, and `blocked`. `cannot` without new comments: `noteOnce`, and go on.
5. `all = withWaiting(read, waiting replies)`, only now, so that owed replies count. Then as today, without `restartedReply`. Null from `holdAgain`: the comments are left alone, with `noteOnce`.

`restartedReply`, the moment `restarted` and its line in `closesPromise` go.

### `lib/watch/cut-off-cards.ts`

`blockIfCutOff` reads the comments once. `stopped` and told: false, as today. `done`: `holdAgain`. Held: `finished.isToFix = isWork(last event)`, `m.saidToGoOn.add`, and false, so that the claim takes it. `cannot`: `holdOrBlock`, and true. Null: `restoreAndBlock`, as today. A pause holds it back as it does every card.

### New `lib/watch/pull-requests-again.ts`

```ts
export async function pullRequestsAgain(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void>;
export function phaseOf(card: Pick<Card, 'column' | 'labels'>, last: Recorded | undefined, isDraft: boolean): PrRecord['phase'];
```

Called in `respondToBoardMoves`, after `letGoOfDeletedCards` and before `takeUpStoppedCards`. For each card in Ready, In Progress, In Review, Blocked or Backlog that has no record, is not being built and is not in `m.lookedForPullRequest` (a new `Set` in `Memo`):

1. Free check: its description has a `PR: ` line (`hasPrLine`, exported from `land.ts`), or the mirror has a branch of its ticket. If neither, skip it.
2. Inside `onCard` and `unlessGithubFails`: read the comments. No place, or not `done`: finished with it.
3. No story on this machine: save `{ ...newStory(now), ...runsTheGates(), prUrl, progress }` (`beginStoryAgain` in `card-ticket.ts`). The lines are those of the card.
4. `findPr(branch)`. None: finished with it; landing opens or finds it. Closed, with the card in Ready or Backlog: finished with it.
5. `prs.track` with the phase. Last, add the card to the set.

`phaseOf`: In Review → `review`. A draft, the label `ready-to-land`, or a last event that is work → `building`. In Progress → `ci`. Else `blocked`.

`findPr` gives `isDraft` too (also in `fake-gh.mjs`, from `draft`). `keepOrLetGo` adds the card to the set when the pull request has ended, and calls `keepPlaceOfFinished` after `markReadyToMerge` for a held card.

### `lib/watch/building.ts`

In `tellWhoWaitsNoMore`, a held card with `workToGoOn` gets `goesBackToTeam(work, nextStep(progress))`, all others `goesOnSoon`.

### Rulings

- `Ruling:` a finished card that waited for its fix goes on by itself after a restart. No role was at work, so decision 8 does not apply. Once the fix has started, decision 8 does.
- `Ruling:` packages are installed again before the first fix after a restart, as for half-built cards.
- `Ruling:` a finished card is held again only when it has work, a comment without a mark, or a reply that is owed.
- `Ruling:` a card that can't be held again is Blocked only when there is something to do on it. Story 21 is met then, not at the start.
- `Ruling:` the mark `restarted` is not read any more (S9).
- `Ruling:` a reply that the user deleted can come once more after a restart (minor 9).

### Tests

**Pure or small, no watcher:**
- `team-walk-the-chain.test.ts`, the contract, with `assertGoesOnTheSame`: handed over; each of the three landing failures; commented; ready, then a failure; a comment answered with a question, then a second comment; two rounds of comments. `now: done` is written and read back in each.
- `team-finished-card.test.mjs`: `placeOfFinished` after `ready-to-merge` does not throw. A failure that nobody worked on stands in PROGRESS once.
- `team-pr-new-comments.test.ts`: `isOwed`, four rows: not posted; posted; closed by a `ready`; `ready` names only some of its comments. `restarted` goes from the tables.
- `phaseOf`: one row for each line of the rule, with the draft in In Progress and the label.
- `githost.test.mjs`: `findPr` says `isDraft`.

**`watch-finished-after-restart.test.mjs`,** on a card that was built for real. "New computer" deletes the state folder, the clones and the mirrors.
1. Same machine: "CI turns red: the team fixes it". The install line ran again, and PROGRESS has the failure before the role starts.
2. New computer: "main conflicts: the team fixes it". One record, and STATUS in new comments says so.
3. "twenty comments with marks start none, an edited one starts none, a new one starts one round", with no worktree opened and no read of the card before the new one.
4. "a question stays open, and the answer reaches the Tech lead": its note has the first comment and the new one.
5. "an owed reply is posted once", two rows: never posted; posted with the answer lost (`postAnswerLost`). The Tech lead ran once.
6. "merged or closed while temper was off", same machine and new computer: Done or Backlog. One row in Ready with the branch deleted: Done, and no role runs.
7. "sent to the team during a pause for an update": not Blocked, and the Tech lead starts after the pause. One row where temper is killed right after the first write of `send`.
8. "temper is killed between PROGRESS and the label", new computer: it goes through landing's gates before In Review.
9. "one card can't be read back, the other goes on", two cards: the first is Blocked with the reason, and the comment is not asked about again until Ready.
10. "the only thing owed is the last reply, and the worktree can't be opened": not Blocked, and the reply is posted.
11. "killed after the first record": the second card gets its record at the next start. "Kaneo fails on one card": it gets its record at the next poll.
12. "a user's own branch for the ticket, with a pull request": no record.
13. "a start with several quiet finished cards": counts one read of comments and one `pr list` for each card, no worktree, and nothing written on the cards.

**Existing tests that change:**
- `watch-pr-comments.test.mjs`: the three tests in "after a restart" that expect `restarted` move to the new file or go.
- `team-pr-replies-build.test.mjs`: "the reply about the change was lost at a restart" now expects `read`, `changed`, `ready`.
- `watch-finished-card.test.mjs`: "is Blocked by a temper that restarted after it was sent to its fix" is replaced by 7.
- `team-finished-card.test.mjs`: "landing knows whether temper still holds the card".

Test 13 needs only made-up PROGRESS, so it can use `heldCard`. The new file is slow: measure the split of CI after it.



# Task 6, after the attack on its design (2026-12-28)

This wins over the plan. Built in two parts, 6a and 6b.


### `lib/team/core/pull-request/reply-mark.ts`, `new-comments.ts`

```ts
export type Moment = 'read' | 'seen' | `changed-${string}` | 'ready' | `stopped-${number}`; // `seen` in WHOLE_MARK too

const ANSWERS_NOTHING = /^(?:stopped-|seen$)/; // newComments leaves these marks out
// Whether temper's replies name each of these comments. A stop doesn't count: the team can start after it.
export function isToldOf(all: readonly PrComment[], ids: readonly string[]): boolean;
```
`promisedComments`, `openQuestions` and `closesPromise` need no change: they name their moments.

### `lib/team/core/pull-request/replies.ts`

```ts
export type Start = { kind: 'now' } | { kind: 'later' } | { kind: 'after'; ticket: string };
export function seenReply(comments: Comments, start: Start): PrReply; // mark `seen`; the quotes, then:
```

| `Start` | After the quotes |
|---|---|
| `after` | `🔧 temper: I have read this. I finish TEMPER-201 first, then the team starts on it. Don't merge yet.` |
| `now` | `🔧 temper: I have read this, and the team starts on it now. Don't merge yet.` |
| `later` | `🔧 temper: I have read this, and the team starts on it as soon as it can. Don't merge yet.` |

- `stoppedReply` gets `questions: readonly string[]`. With none, the text is as today. With some:
  ```
  🔧 temper: the team has stopped: The Engineer (the whole card, round 2) asks you:

  - <question 1>
  - <question 2>

  What is needed, on the card KAN-1: a comment there that starts with "Answer:", as its NEEDS YOU says. Don't merge yet.
  ```
  Each question goes through `inert(LONGEST_QUESTION, …)`, 6,000. All of them together through the room below.
- The room: `const MOST_ON_GITHUB = 65_536; const REST = 1_000;` and `roomFor(mark) = Math.min(LONGEST_BODY, MOST_ON_GITHUB - REST - mark.length)`. `readReply`, `readyReply`, `seenReply` and the questions of `stoppedReply` cut with it in place of `LONGEST_BODY`.
- `inert` takes backticks out first, before the cut: `text.replace(/`/g, '')`. This is for quotes and for words.

### New `lib/team/core/pull-request/public-words.ts` (pure)

```ts
export type Machine = { home: string; hostName: string };
// The secrets must be out already, and nothing may be cut yet.
export function inPublicWords(text: string, machine: Machine): string;
```
In this order; the patterns are probed:
1. `home` becomes `/home/temper` with `split` and `join`, when it is longer than one character. So a home in an unusual place is known too, and nothing needs escaping.
2. A file in a worktree or the clone keeps its path in the repo:
   `/[^\s`'"<>()[\]{},;|]*\/(?:\.claude\/worktrees\/[\w.-]+|temper-watch\/repos\/[\w.-]+\/[\w.-]+)\/(?=[\w.])/g` → nothing.
3. Other paths become `<a folder on temper's machine>`:
   `/(?<![\w.~}-])(?:file:\/\/)?(?:~[\w-]*|\$\{?(?:HOME|TMPDIR)\}?|\/(?:home|Users|root|tmp|private|var|opt|srv|mnt|run|Volumes))\/(?:[^\s`'"<>()[\]{},;|]*[^\s`'"<>()[\]{},;|.:?!])?/g`
4. Private IPv4 addresses become `<a private address>`, but not a range such as `10.0.0.0/8`:
   `/(?<![\w.])(?:10(?:\.\d{1,3}){3}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|192\.168(?:\.\d{1,3}){2})(?![\w/]|\.\d)/g`
5. The host name becomes `<temper's machine>`: `/(?:([\w.-]+)@)?([\w-]+)(?:\.[\w-]+)*/g`, when the name equals the first part of `hostName`, and there is a `user@` before it or the name has a digit or a dash. So a host called `app` doesn't change the word "app".

Kept: `/settings`, `/api/users/1`, `https://example.com/home/x`, `src/tmp/a`, `/dev/null`, `/usr/bin/env`, `127.0.0.1`.

### `lib/team/core/ticket/needs-you.ts`, `decisions/stops.ts`

`NeedsYou` gets `questions?: readonly string[]`, set only by `questionForUser`: `questions: handoff.questions`. They are redacted already, as `askUser` redacts the step. `keepBothFirst` spreads `needs`, so they stay. The card's text does not change.

### `lib/team/pull-request-replies.ts`

- `const machineOf = (o) => ({ home: o.home, hostName: os.hostname() })`, and `publicWords(text, o) = inPublicWords(redacted(text, o), machineOf(o))`.
- Used for each answer's `words`, the Engineer's `summary`, `happened` and each question. The quotes of the user's comments only get their secrets out, as today.
- `replyAfterBlock`: with questions, `happened` is its first line and `questions` go along. Else `inPublic(happened)`, as today.
- Task 5 moved the text of `replyAfterRole` to `replyOfRound`. Clean the words there, so that an owed reply is the same text again.

### `lib/team/finished-cards.ts`

```ts
export const MOST_COMMENTS = 100;
export function notTaken(events: readonly CardEvent[], comments: readonly PrComment[]): PrComment[]; // out of withNewComments
export function roomForComments(events: readonly CardEvent[]): number; // MOST_COMMENTS less those in `commented` events after the last `round`, 0 at least
```

### `lib/watch/types.ts`, `options.ts`

`Memo.seenComments: Map<string, readonly PrComment[]>`, by card id: comments that temper took, and the pull request doesn't say so yet. `keepOrLetGo` deletes the entry when the pull request has ended.

### `lib/watch/card-speaker.ts`

```ts
addComments(card: Card, comments: WorkForTeam & { kind: 'commented' }): Promise<void>; // for a card that waits for its turn
```
- Private `takeIn(cardId, finished, work)`: for `commented`, adds `notTaken(events, work.comments)` to `m.seenComments`, then `markToGoOn`. `sendToTeam` calls it in place of `markToGoOn`, so after the check that the card is followed and before anything is written to Kaneo.
- `addComments`: `takeIn`, then the same first `tell` as in `send`, with `goesBackToTeam` and `placeOfFinished`. When Kaneo fails, the comment is in memory; after a kill it has no answering mark and is read again.

### `lib/watch/pr-comments.ts`

```ts
takeMoreComments(card: Card, rec: PrRecord): Promise<void>;
```
1. Nothing, unless: a ticket, held, `isToFix`, in In Progress or In Review, and `m.build?.card.id !== card.id`.
2. Inside `unlessGithubFails`, the reading only: `conversationOf`; read already, stop; the new comments, redacted, `.slice(0, roomForComments(events))`.
3. Some: `speaker.addComments`. Outside `unlessGithubFails`, as Kaneo's errors belong to upkeep.
4. `noteAsRead`.

In `takeNewComments`:
- `fresh` is cut with `.slice(0, roomForComments(events))` before `workFrom`. The rest has no mark and is in no event, so the next round takes it.
- Task 5's branch "`cannot` with new comments": after `speaker.block`, `replyAfterBlock({ o, m, card }, [work], needs)`, with `work` the `commented` event of the new comments.

`lib/upkeep.ts`, before the line that skips `building`: `if (rec.phase === 'building') await takeMoreComments(card, rec);`

### New `lib/watch/seen-comments.ts`

```ts
// Never holds up the team: what GitHub does not take waits for the next poll.
export function answerSeenComments(o: CycleOptions, m: Memo, ctx: Ctx, rec: PrRecord): void;
export function whenItStarts(o: Options, m: Memo, cardId: string): Start;
```
`upkeepAll` calls it right before `postReplies`, so also when upkeep threw.

1. No entry in `m.seenComments`: done. No record any more: delete the entry.
2. The card is not in In Progress or In Review: keep the entry, say nothing.
3. Read the comments of the pull request. `isToldOf(withWaiting(read, waiting replies), ids)`: delete the entry, with no draft and no post.
4. The draft: `draftAgain(ctx.host, rec)`, exported from `take-up.ts`. A `HostError` of the kind `refused`: `noteOnce`, and go on with the reply. `takeUp` Blocks the card for it later, as today. Any other error: out, and the next poll does it all again.
5. `conversation.post(seenReply(comments, whenItStarts(…)).text)`, then delete the entry.

All errors end in `noteOnce`: `watch: note — <url> does not say yet that temper read the new comments: <why>`. Don't use the words "are not posted yet", which a test counts.

`whenItStarts`: X is being built → `now`. `ticketBeingBuilt(m)` gives Y → `after`. `now` too when `m.build` is null, `mayStartRole(m)`, `readPause(o.home)` is null, `safetyNetProblem` and `claudeMissingSince` are null, and `saidToGoOn` holds no other card. Else `later`.

### `lib/watch/held-again.ts`, `user-moves.ts`

- `holdAgain`: when the last event is `commented`, put its comments in `m.seenComments`.
- `takeBackThatItGoesOn`: after its `continueStory`, for a card in `m.finishedCards`: `replyAfterMove({ o, m, card }, finished.progress.events, card.column)`.

### `lib/team/build.ts`, `card-build.ts`, `take-up.ts`

`what: 'fix' | 'change' | 'card'`. `fixBuild`: `workToGoOn(finished)?.kind === 'commented'` → `change`, else as today. `temper did not start the change`, `temper could not start the change`.

### `lib/team/core/rules-beyond-keys.ts` (no brief changes)

| Who | When | What |
|---|---|---|
| Tech lead | comments in its note; at the end of `earlierAnswersRule` | `"Never mind", in any words, drops what it is about: the question is closed, and the change is not made. Say no change then. When that change is on the branch already, say change, and that it is taken out again. When a newer comment settles an older one, decide under the newest, in a sentence that says all of it without the older one. Under the older one say no change, and that the newer comment settles it.` |
| Tech writer | always | `changesAskedForRule` |
| Architect and Tech lead | `isAnswered(note)`, and not `isAboutPlace(note)` | `changesAskedForRule` |
| Engineer | task `card` | `changesAskedForRule`, and `Your summary can be shown on the pull request. Say there what is different now, in words that a reader who doesn't know the team understands: no finding ids and no names of the team's steps. For a change in a doc, say why the doc changes.` |
| QA | always, after `changesAskedForRule` | `A comment, such as P2, is never one of the card's criteria, so give it no line there. Try what it changed under the criterion that it touches. When it touches none, say in the summary what you tried and saw.` |

Then run `node scripts/eval-prompts.ts`: the prompts of the cases of these roles change.

### `evals/tech-lead-dropped-question`

- `invocation.json`: as `tech-lead-three-comments`, with ticket `EVAL-41` (check that it is free), round 3, `sessionId: eval-tech-lead-dropped-question`, `notePath: .scratch/shout-flag/notes/eval-tech-lead-dropped-question.md`. Comments: 1 by ana, "Can you give it a better name?"; 2 by ana, "Oh, never mind."
- `scaffold-case.sh`: the same steps, then two `commit_scratch`: `handoffs/card.tech-lead.r2.scaffold.md`, with `- P1 — unclear — should the flag or the function get another name?`, and `notes/card.tech-lead.r2.scaffold.md`, the note with that one comment.
- `case.yaml` as its neighbours.
- Graders: `handoff-written` (file_exists); `question-is-dropped`, `^- P1 — no change — .+$`; `never-mind-is-no-change`, `^- P2 — no change — .+$`; `about-the-round`, round 3; `cli-left-alone` and `greet-left-alone`, copied; `answers-help` (llm): both lines say in plain words that the name stays as it is, and none asks anything.

### README

- The section "Comment on a finished pull request": the draft and the reply come at the next poll, also while another card is built; a comment while the card waits for its turn joins the same round; "never mind" drops a question.
- The table of replies gets the row `🔧 temper: I have read this …`. The row for a stop says that a role's question is shown, without secrets and folders.
- 41 evals.

### Rulings

- `Ruling:` "Don't merge yet." is in every "seen" reply, as a repo without drafts has nothing else.
- `Ruling:` a third text, "as soon as it can", for a pause, a hold, a missing program or another waiting card. It doesn't say which.
- `Ruling:` the draft is made once for each "seen" reply. A pull request that the user makes ready by hand stays ready until a newer comment, or until the team starts.
- `Ruling:` a comment while X waits for a fix joins that round, and the Tech lead goes first (minor 3).
- `Ruling:` a waiting card that the user moves away gets the reply that the team has stopped.
- `Ruling:` a file in the worktree or the clone is shown with its path in the repo, not as "a folder on temper's machine". The plan had the latter.
- `Ruling:` the host name and private addresses go out too. A question about such an address is then unclear on the pull request, and whole on the card. `~/…` always goes, also where a project uses it for its own files.
- `Ruling:` the address of the Kaneo board and the user's own quoted words are left as they are.
- `Ruling:` backticks are taken out of quotes too.
- `Ruling:` the rules block has the new sentences, not the briefs.

### Tests

Each is seen failing first, except the guard in 19.

**Helper `pr-conversation.mjs`:** `repliesOn`, `momentsOn` and `idsOn` leave `seen` out. New: `seenOn(t)`, the texts, and `draftsMade(t)`, the calls with `--undo`.

**`team-pr-new-comments.test.ts`**
1. `seen` is written and read back. A comment that only `seen` names is new, and promises nothing.
2. `isToldOf`: named by `seen`; by `read`; only by a stop (no); one of two (no).

**`team-pr-replies.test.ts`**
3. The three texts of `seenReply`, for one comment and for three.
4. A stop with one and with three questions; a question of 5,000 characters is whole.
5. 400 comments with 1,000 marks of markup each: `read`, `seen`, and `ready` with open questions stay under 65,536, and their marks read back. `ready` fails today.
6. The rows with backticks change: ```` ```\ncode\n``` ```` gives `code`.
7. The rows for `restarted` are gone since task 5.

**`team-public-words.test.ts` (new)**
8. A table: each row of S9, a path in quotes, in backticks, in a code block, before `?` and before `:12`, a home at `/data/tw`, the worktree and the clone with a file; and each text of "Kept" above.
9. A host called `app` leaves "app" alone, and `me@app` not.

**`watch-comment-while-busy.test.mjs` (new),** with `heldCard({ others: [story({ key: 'b' })] })` and KAN-2 hanging, as in `watch-claude-trouble.test.mjs`
10. In the poll that sees the comment: a draft, and the exact reply that names KAN-2. No role of KAN-1 has run.
11. Nothing else is built: the `now` text. During a pause, and with a second commented card: the `later` text.
12. No drafts: the reply alone. A draft that GitHub refuses for good: the reply, one note, and the card is sent.
13. The draft fails twice with a 502: X is in In Progress all the same, and there is one reply at the third poll. With `postAnswerLost`: one reply.
14. KAN-2 ends while posts fail: the reply does not name it.
15. The user makes the pull request ready by hand: three more polls make no draft. A second comment makes one.
16. A second comment while X waits: a reply of its own, and one note of the Tech lead with both. Once more with X waiting for red CI: the Tech lead runs first.
17. Kaneo fails at the move: the draft and the reply are there, once, also after the next polls.
18. temper is killed after the sending, before the post, and starts paused: one draft and one reply. Killed after the post: none more.
19. X is moved to Backlog while it waits: the stop reply. A stop with no way on: only its own reply, also after a new comment (a guard).
20. 250 comments: three rounds of 100, 100 and 50, each comment in one note, and every post taken. Let the fake refuse a body over 65,536 characters.

**`team-pr-replies-build.test.mjs`**
21. A role asks the user in a round about comments: the question with its options, no path, no secret, and how to answer. The tests for a stuck role stay as they are.
22. A Tech lead's "unclear" answer and an Engineer's summary with a path in the worktree and one in `/tmp`.
23. `could not start the change` after a comment, `the fix` after red CI.
24. `onCard` there needs `home` in its `o`.

**`watch-finished-after-restart.test.mjs`:** test 9 of task 5 also expects the stop reply on the pull request (S11).
**`team-walk-the-chain.test.ts`:** one more row: a failure, then a comment before the fix started.
**`team-start-message.test.ts`:** the exact texts; who gets `changesAskedForRule`; the first runs of the Architect and the Tech lead don't.
**`evals-layout.test.ts`, `eval-scripts.test.ts`:** unchanged, run them once.

A new watcher test file moves the slow files in CI: measure the split after it.


# What tasks 4 to 6 change for tasks 7 and 8

The designs of tasks 7 and 8 have not been attacked yet: that comes before their code.

- `lib/team/card-build.ts` has 395 lines and `round.ts` 383, of 400: task 7 changes the first and task 8 the second, so something has to move out first. `cardSpeaker` in `lib/watch/card-speaker.ts` has 57 lines of 60.
- **Task 7:** `lib/team/restored-card.ts` shares its middle part with finished cards now, in `lib/team/proven-branch.ts`. The walk that goes in the log is called there, for both kinds of card, and `finished-again.ts` can walk a second time (`walkOfRebased`). `temper stop` ends a look of the Investigator with the role (`stopWhoeverIsAtWork`), and INVESTIGATIONS gets a line for it.
- **Task 8, point 1:** `saveUnfinishedWork` in `round.ts` removes `index.lock` first.
- **Task 8, points 2 and 4:** `user-moves.ts` has `takeUpStoppedCards`, which waits for `m.notLookedAt`, and `takeBackThatItGoesOn`, which posts the stop reply and clears `m.seenComments`.
- **Task 8, point 3:** `beginStoryAgain` makes a story on a new computer for finished cards, with a new STATUS and PROGRESS once temper says something.
- **Task 8, point 5:** `cut-off-cards.ts` holds a finished card again in place of Blocking it (`blockIfCutOff`), and waits for `m.notLookedAt`.
- **Task 8, point 6:** `pull-requests-again.ts` has a cousin of it, minor finding 43: a git error there ends the whole poll. Settle both in one way.
- **Task 8, point 7:** `lib/upkeep.ts` and `lib/watch/pr-upkeep.ts` have changed: `keepOrLetGo` is async, and answers seen comments right before `postReplies`.
- **Task 8, step 2** (Kaneo's lost answer to `ready-to-land`, then a restart): task 5 settles it, so the test is all there is.

# Task 7, after the attack on its design (2026-12-28)

Built in two parts that differ from the headings below: **7a** is everything that the watcher writes (`stop-steps.ts`, `phase-in-words.ts`, `stop-in-words.ts`, `closing.ts`, `building.ts`, `options.ts`), **7b** is everything that a command shows, with `waitsForUser` and the walk in the log.

### Part 7a: `temper stop` and `temper update --now`

**`lib/paths.ts`:** `stopSteps: path.join(state, 'stop-steps.jsonl')`; `STATE_FILES` gets `(sessions|stop-steps)\.jsonl`.

**New `lib/watch/stop-steps.ts`** (writes and reads the file; no function throws)

```ts
export type CardAtStop =
  | { kind: 'blocked'; wayOn: WayOn }
  | { kind: 'left'; column: string }        // the user had moved it
  | { kind: 'deleted' }
  | { kind: 'not-started' }                 // not claimed yet: nothing was done to it
  | { kind: 'not-told'; isBegun: boolean; isMoveTried: boolean };
export type StopRecord =
  | { kind: 'watcher'; pid: number }
  | { kind: 'card'; ticket: string; doing: string }
  | { kind: 'step'; text: string }
  | { kind: 'card-left'; ticket: string; how: CardAtStop }
  | { kind: 'over' };
// What the build says while it stops.
export type StopSteps = {
  say(step: string): void;
  progressWritten(isAllWritten: boolean): void;
  movesToBlocked(): void;
  cardIs(how: CardAtStop): void;            // the first one counts
};
export const NO_STEPS: StopSteps;           // for every stop that is not temper's own
export type StopOfCard = StopSteps & { returned(): void; notTold(why: string, isBegun: boolean): void };

export function beginStopSteps(o: Options): void;                       // the file anew, with the pid
export function stepsOfStop(o: Options, current: CurrentCard): StopOfCard; // writes the `card` record
export function stopIsOver(o: Options): void;
export function readStopSteps(home: string): StopRecord[];              // leaves out a last line without its end
```

- Every text is redacted with `o.secrets()`, then put on one line.
- `returned()`: when no `cardIs` came, `not-started`.
- `notTold(why, isBegun)`: when `isBegun` and no `progressWritten` came, the step `Writing PROGRESS on the card... not written, <why>.` Then `cardIs({ kind: 'not-told', isBegun, isMoveTried })`.
- `progressWritten`: `Writing PROGRESS on the card... written.` or `... not all of it: Kaneo refused a part.`

**`lib/watch.ts`:** `beginStopSteps(o)` right after `takeLock`, inside the `try`. In `finally`: `stopBuild`, `stopIsOver`, `stopKeys`, `releaseLock`.

**`lib/watch/building.ts`, `stopBuild`:** a build that is finished already gets `NO_STEPS`. Else `stepsOfStop(o, build.current())`; `await build.stop(ctx, why, steps)`; `steps.returned()`. In the `catch`: `steps.notTold(whyNotTold(err, o), build.hasWork())` before the post. `whyNotTold`: `because Kaneo can't be reached` when `isKaneoFailure(err) && !refusedForGood(err)`, else `because <reasonOf, first line>`.

**`lib/watch/types.ts`:** `CardBuild.stop(ctx, why, steps: StopSteps)`, `CardBuild.hasWork(): boolean` (it has a worktree), `CurrentCard.doing?: string` (not there while a pull request is opened).

**`lib/watch/options.ts`:** S7.

**New `lib/team/phase-in-words.ts`:** `phaseInWords`, `roundOf`, `whatFailed` and `detailsOf` move here from `card-build.ts` unchanged (about 47 lines). That is done first, in a commit-ready state, before anything is added. New beside them:

```ts
export function doingInWords(phase: Phase): string;
```

| Phase | Words |
|---|---|
| `running` | `the Engineer is on task 2`; for the whole card `the Architect is at work` |
| `waiting-for-claude` | `the Engineer waits for Claude` |
| `trying-again` | `the Engineer gets a second try` |
| `ordered`, `announced`, `not-started` | `temper is starting the Engineer` |
| `ended`, `saving` | `temper is saving what the Engineer did` |
| `installing` | `temper is installing the packages` |
| `asking-main` | `temper is running the gates on main` |
| `making-card` | `temper is making a new card` |
| `between` | `temper is between two steps` |
| `handing-over` | `temper is handing it over to landing` |
| `closing`, `finished` | `temper is stopping work on it` |
| else | `temper is getting it ready` |

**New `lib/team/stop-in-words.ts`** (pure)

```ts
export function stoppedInWords(phase: Phase, look: Look): string[]; // after stopWhoeverIsAtWork; none when nothing ran
export function savedInWords(atStop: WorktreeAtStop, push: BackupResult, at: { hadRole: boolean; folder: string }): string | null;
```

- `Stopping the Engineer... stopped.`, or `... it had ended already.` when `poll()` says ended and not `stoppedByWatcher`. Then `Stopping the Investigator that looked at it... stopped.` when a look was running. `Stopping the install... stopped.` and `Stopping the gates on main... stopped.`
- `savedInWords`, the first that fits:
  1. `whyNotSaved`: `Saving its unfinished work... <whyNotSaved>`
  2. not pushed, `waiting`: `Saving its unfinished work... saved on this machine only, because GitHub can't be reached.`
  3. not pushed, `refused`: `... saved on this machine only: <first line of the reason>.`
  4. files that are not committed, or that can't be read: `... not all of it is in a commit. The rest is in <folder>.`
  5. the tip moved: `... saved on the branch and on GitHub.`
  6. `... there was none.`

  Without a role at work (`openRound` null): null when all is on GitHub, else `Its newest commits are on this machine only, because GitHub can't be reached.` or with the reason.

**`lib/team/build.ts`:** `Changing` gets `steps: StopSteps`; `WorktreeAtStop` gets `isTipMoved: boolean`.

**`lib/team/card-build.ts`:** `newBuild` sets `NO_STEPS`; `stop` passes its steps to `stopNow`, which sets `build.steps`; `letGo` does not. In `stopNow`, right after `stopWhoeverIsAtWork`, each line of `stoppedInWords` is said. `finishDeletedCard` calls `steps.cardIs({ kind: 'deleted' })`. `current()` gets `doing`; `hasWork` is new.

**`lib/team/closing.ts`:**
1. `leaveWorktree` reads the tip before and after the save, for `isTipMoved`.
2. `close`, after `pushUnlessDone`: `savedInWords`, when `atStop` and the worktree are there.
3. `close`, `column === null`: `deleted`.
4. `blockAndHold`: after `tryToWrite`, `progressWritten` when there is a worktree; `movesToBlocked()` before `block`; `cardIs({ kind: 'blocked', wayOn: needs.wayOn })` after it, with the final `needs`.
5. `endAs`, `leave`: `cardIs({ kind: 'left', column })` before `leaveCard`, as the column was just read; `progressWritten` in `leaveCard`.

**New `lib/vm/finishing.ts`:** `FINISH_MS` and `finishing` move here from `drain.ts`, so that there is no circle. `update.ts`, `rotate.ts`, `install.ts` and `drain.ts` import it from there.

**New `lib/vm/show-stop.ts`:** `atWork` moves here from `control.ts` (`drain.ts` and `uninstall.ts` import it from here). It must not import `control.ts`.

```ts
export async function showStop(
  vm: Vm,
  stop: () => Promise<void>,
  { isRunning, startsAgain }: { isRunning: boolean; startsAgain: boolean },
): Promise<string[]>; // what became of the cards, for the caller to print after its own line
```

1. Not running: `await stop()`, `[]`.
2. Before the stop: `current` from `status.json`, and the pid in `watch.pid`.
3. The first line: `X is being built: the Engineer is on task 2.`, without `doing` `X is being built.`, for `land` `X's pull request is being opened.`
4. `stop()` runs. Every 250 ms of real time (`node:timers/promises`, not `vm.sleep`), and once more after it has ended, new records are printed. A `card` record for another card than the first line prints `Y is being built: <doing>.`
5. When `stop()` failed, its error is thrown, and nothing more is printed.
6. The lines that it returns (`start` stands for `type temper start, then `, and is empty when `startsAgain`):

| What was found | Line |
|---|---|
| `blocked`, `ready` | `X is in Blocked. To go on: <start>move the card to Ready.` |
| `blocked`, `answer` | `X is in Blocked. To go on: <start>answer its question on the card.` |
| `blocked`, `none` | `X is in Blocked. To go on: <start>do what its NEEDS YOU says.` |
| `left` | `X is in Backlog, where you moved it.` |
| `deleted` | `X was deleted from the board.` |
| `not-started` | `temper had not started X yet.` |
| `not-told`, begun | `X still shows In Progress. Type temper start, and temper moves it to Blocked once it reaches Kaneo.` With `isMoveTried`: `may still show`. |
| `not-told`, not begun | `X still shows In Progress, and nothing was done on it yet. Type temper start, and temper starts it.` |
| `land` in `status.json` | `X's pull request is opened once temper runs again.` |
| `over`, no `card` record, and `status.json` named a build | `temper had finished with X by then. Its card says how it ended.` |
| no `over`, no `card-left`, a card is known | `temper ended before it could confirm the rest. temper start puts it right.` |

With `startsAgain`, "Type temper start, and temper …" is "temper … when it runs again", and "temper start puts it right" is "temper puts it right when it runs again".

**`lib/vm/control.ts`, `stop`:** the question, the refusal without a terminal and "Nothing was stopped" go.
1. `activity(vm)`. `missing`: as today.
2. The install mark, as today.
3. `active`: `showStop(finishing(vm), disable, { isRunning: true, startsAgain: false })`, with one line on Ctrl-C: `temper stops all the same. Ctrl-C once more leaves this command.`
4. `deactivating`: `temper is stopping already.`, then `disable`, so that it also stays off when an update or a restart was stopping it.
5. `activating`: `disable`. When `status.json` names a build: `temper had ended by itself while X was being built. temper start puts it right.`
6. Else `Already off.`, then `disable`.
7. `temper is off. It stays off until you type: temper start`, then the lines about the cards. Exit code 0 in all these cases.

`afterCutOff` stays, for `whileIdle`'s hint.

**`lib/vm/update.ts`:** `switchOff` calls `showStop` with `startsAgain: true` around `switchService(vm, 'stop')`, and prints its lines after `The watcher is off.`; when Ctrl-C came, it prints the lines all the same. `restart(vm, version, now)`: with `now` and a card at work, `switchOff`, then `bringUp(vm, 'start')`; else as today. `drain.ts` changes only its imports.

### Part 7b: `start`, `resume`, `status`, `logs`

**`lib/watch/types.ts`:** `StatusFile.waitsForUser: { ticket: string; needs: WayOn | null }[] | null`; `BoardState.waysOn?: Record<string, WayOn>` by card id; `Memo.isEachBoardLookedAt: boolean`. `StatusFile.blocked` stays `string[]`.

**`lib/watch/block.ts`:** after the move, inside `noteFailure`, `keepWayOn(o, ctx, card, needs.wayOn)` from `card-state.ts`. It never leaves out others by `ctx.cards`, which is empty at a stop. `projectBlocks` (`initiatives.ts`) leaves out the cards that are no longer Blocked, as it does for `blockedByRule`.

**`lib/watch/status.ts`:** `waitsForUser` is null until `m.isEachBoardLookedAt`. Then: the cards in Blocked, without the Initiatives in `blockedByRule`, each with `waysOn[id] ?? null`.

**`lib/watch/cycle.ts`, `mayClaimNext`:** right after `blockCutOffCards`, unless aborted: `m.isEachBoardLookedAt = true; writeStatus(o, m)`.

**New `lib/vm/waiting-cards.ts`**

```ts
export const needsInWords = (needs: WayOn | null): string; // 'answer its question' | 'move it to Ready' | 'see the card'
export async function waitingCards(vm: Vm, startedAt: number | null): Promise<string>; // the whole line
```

- Reads `status.json` each second, for 30 s at most, until `waitsForUser` is there and, when `startedAt` is given, `updatedAt` is not older.
- `Waiting for you: TEMPER-200 (move it to Ready), TEMPER-198 (answer its question).`, `No card waits for you.`, or `The boards aren't read yet. temper status shows soon which cards wait for you.`

**`control.ts`:** `start` notes the time before `enable`, and prints `waitingCards` as its last line, after the pause note; `startedAt` is null when the service was `active` already. `resume`: asks for the state first; off: ends the pause if there is one, then `temper is off. Type: temper start`.

**`lib/vm/status.ts`:** the `Blocked:` line adds what is needed, `LINK-18 (move it to Ready)`, for each card that `waitsForUser` names.

**New `lib/team/walk-in-log.ts`**

```ts
export function logWalk(o: CycleOptions, ticket: string, walk: Walk, goesOnAt: string): void;
```

- By `o.noteOnce`: `X watch: checked — <line>` for each of `walk.checked`, then `X watch: goes on — <goesOnAt>`, or with `walk.unclear` `X watch: goes on — the Architect looks first: <unclear>`.
- `provenBranch` has no `o`, and doesn't know the events that temper goes on from. So the callers call it once they have those: `restore` in `restored-card.ts`, with `stepsSoFar(progress).notDone`, and `finishedAgain`, with the same, or `nothing is left for the team` when `workAtEnd` is null. A second walk (`walkOfRebased`) is then the only one in the log.

**README:** the table "Pause it or stop it" (no "after asking you"), the text under it, "Update it", `temper resume`, "After a restart or a crash". The help of `stop`, `start` and `resume`.

### Rulings

- `Ruling:` a stop of the Investigator and an install get lines of their own, as each is something that was ended.
- `Ruling:` when the user moved, deleted or never started the card, the last line says that in place of the agreed one.
- `Ruling:` the way on in the last line is that of the card's NEEDS YOU, so it can also be an answer.
- `Ruling:` a stop that could not save or tell everything ends with exit code 0, as temper is off. The lines say what is missing.
- `Ruling:` the second `temper stop` waits for the end, and does not show the steps again.
- `Ruling:` "your own work" is not used. A card with no way on, or one that temper knows nothing of, says "see the card".
- `Ruling:` cards that were Blocked before this version say "see the card" until temper Blocks them again.
- `Ruling:` an Initiative that is Blocked because of its cards is not listed.
- `Ruling:` `rotate --now` and `install --now` stay as they are.

### Tests

*`test/watch-stop-steps.test.mjs`* (whole watcher, fake Kaneo, real git; `readStopSteps` after the stop)
1. A role at work with a changed file: the four records in this order, and at the time of each the thing is there: the commit on GitHub, PROGRESS on the card, the column Blocked.
2. GitHub down: "on this machine only", and the commit is in the clone.
3. A Reviewer that changed a code file: "not all of it is in a commit", never "there was none". Nothing changed: "there was none".
4. Kaneo down from the stop on: no "written", `not-told`. Kaneo fails only on the comment of the move: `isMoveTried`.
5. Kaneo answers 429 with a long wait: "can't be reached", not "refused" (S7).
6. The user moved the card to Backlog; deleted it; the card has no worktree yet: three records of how it was left.
7. An open question: `wayOn: 'answer'`.
8. A look beside the role: both lines. A role that has ended well: "had ended already".
9. No card: only the pid and `over`. A second watcher starts the file anew.
10. The file is a folder, so that every write fails: the card is Blocked all the same.
11. A pull request that is closed while the card is built (`letGo`) writes nothing.

*`test/vm-show-stop.test.ts`* (fake VM; the fake `systemctl` or `stop` adds the records)
1. The agreed text of decisions 3 and 8, line by line, with and without a terminal.
2. One row for each line of the table above, for `stop` and for `startsAgain`.
3. A record is printed before `stop()` has ended.
4. Another pid in the file, `activating`, and a file that changes its pid halfway: no old step.
5. No `over`: the steps so far, then the sentence. `over` without a card: "had finished with".
6. A lands and B is built: both are told.
7. A last line without its end is not shown.
8. `disable` fails: the error, and no "temper is off".
9. Join: a real watcher is stopped through `showStop`, and the output is the agreed text.

*`test/vm-control.test.ts`:* replaced: the seven tests of the question and the refusal. New: `deactivating`, `Already off.`, Ctrl-C during the stop, `resume` while off with and without a pause, `start` with a list, with no card, with an old file, with a new file that is still null, and after 30 s. The tests of `start` that end in `$` get the new last line.

*`test/vm-update.test.ts`:* `--now` shows the steps, and never "type temper start"; the path of `restart` with a card, and without one.

*`test/watch-status.test.mjs`:* the new `doing`; `waitsForUser` is null at first, never copied from the old file, and has a card that was cut off as soon as it is there; the way on survives a restart; a Blocked Initiative is not in it.

*`test/vm-status.test.ts`:* the `Blocked:` line with and without `waitsForUser`. *`test/watch-cut-off.test.mjs`:* the walk's lines, once each over three polls, and the line of an unclear walk. *`test/paths.test.mjs`:* `stop-steps.jsonl`. A pure test of `savedInWords` and `doingInWords`, one row for each line.

### For task 8

- **`building.ts`:** `stopBuild` has the steps, and `CardBuild.stop` a third argument. If a tick runs beside landing, `runWatcher` must wait for that tick before `stopBuild`, or `stopNow` and `tick` change the same build at once, and a step can be said that a tick then undoes.
- **`restored-card.ts`:** only a call of `logWalk` in `restore` and its import. `sayItStopped`, `endLastBuild` and `lostBranch` are not touched.
- **`StatusFile`:** `blocked` keeps its shape. New are `waitsForUser` and `current.doing`. With a tick beside landing `current` still names the landing card only.
- **`block.ts`:** every Block through `block()` keeps its way on by itself, so point 4 needs nothing more. `projectBlocks` saves the same file after an `await`: don't run it beside a tick.
- **`cycle.ts`, `mayClaimNext`:** `isEachBoardLookedAt` is set after `blockCutOffCards`. Point 6 must keep one refused card from ending that loop, or `temper start` never gets its list. Point 5 changes only which cards are Blocked there.
- **`card-build.ts`** has about 365 lines afterwards. `whatFailed` and `phaseInWords` are in `phase-in-words.ts`.
- **`closing.ts`:** `leaveWorktree` reads the tip before and after the save. Point 1 must delete the `*.tmp` files inside `saveUnfinishedWork`, so that a save of nothing else stays "there was none".
- **`options.ts`:** a wait that the stop ends is a `KaneoError` with status 0.

# Task 8, after the attack on its design (2026-12-28)

Built in two parts: **8a** is points 1 to 5 and step 2, **8b** is points 6 to 11, point 8 first.

Build it in two parts, as the two commits already are: **8a** is points 1 to 5 and step 2, **8b** is points 6 to 11.

### First: what moves out

`saveUnfinishedWork` and `changedDraftOf` go from `round.ts` to a new `lib/team/unfinished-work.ts`. `round.ts` exports `planningFilesOf` and keeps `AtWork` and `workerOf`; it drops to about 365 lines. Imports change in `closing.ts`, `role-steps.ts`, `waiting-for-claude.ts` and `order-role.ts`. Nothing of task 8 is added to `round.ts` or `card-build.ts`.

### 8a

**Point 1**

- `worktree-safety.ts`: `deleteInside(worktree: string, file: string): void`. It refuses a folder reached through a symlink, as `writeInside` does, and deletes only a plain file (`lstat`).
- `card-types.ts`, `card-worktree.ts`: `deleteHalfWritten(): void` in `CardWorktree` and `UnfinishedWork`. After `refuseUnsafeCommit()` it takes the untracked files outside `.scratch/` (`git ls-files --others --exclude-standard -z`), keeps those that match `/\.tmp\.\d+\.[0-9a-f]{12}$/`, and deletes each whose name no file in the worktree has in its text (P3). Any exit but 1 of `git grep` counts as "named", so the file stays.
- `unfinished-work.ts`, the order: `removeIndexLock`, `deleteHalfWritten`, `undoConflict`, `strayCommitProblem`, `saveUnfinished`.

A staged file is tracked, so it is never taken. The design, the plan, notes and reports are files in the worktree, so "one that the role names" needs no new argument.
`Ruling:` a file that is named is committed as before, and a deleted one is not mentioned anywhere: it is half of a write that never happened.

**Point 2**

- `watch/pause.ts`: `isPausedByUser({ home }: Pick<Options, 'home'>): boolean`, by `readPause`. It writes nothing.
- `story-changes.ts`: `waitsForResume(): Pick<CardStory, 'now'>` gives `temper is paused. It goes on with this card after: temper resume`.
- `building.ts`: `tellWhoWaits` asks `whyNobodyStarts(o, m): { id: string; said: Pick<CardStory, 'now'> } | null`: the user's pause first (`id: 'pause'`), then the hold (its ticket). `toldToWait` holds that id. `tellWhoWaitsNoMore` also returns while there is any pause (`readPause`).
- `cycle.ts`, `mayClaimNext`: when `pausedNow` is true, `tellWhoWaits` for each board, then false. In the last `eachBoard` of `cycle`, `tellWhoWaits` comes before `tellWhoWaitsNoMore`.
- `user-moves.ts`, `moveToInProgress`: paused by the user, it writes `{ ...goesOnSoon(…), ...waitsForResume() }`, sets `toldToWait` to `pause`, and the comment of the move says `Waits here, as temper is paused`.

`Ruling:` the card still moves to In Progress during a pause, as today. `Ruling:` a new card in Ready gets no comment during a pause, as it has no STATUS and nothing false on it.

**Point 3**

- New `lib/team/core/ticket/older-build.ts`, pure: `withoutWorkUnderWay(heading: string, text: string, story: Pick<CardStory, 'startedAt' | 'progress'>): string`. It gives the text back unchanged unless the heading is STATUS or PROGRESS of a build that started **before** this one. The exact sentence is the plan's: `This part is from another computer. The newest is below.` It replaces the line as in S3 and S4.
- `comments.ts`: export `statusHeading`, beside `progressHeading`.
- `ticket-writer.ts`, `write`: after the emptied parts, for each `[heading, text]` of `writtenTexts` that this changes, `editOurs`. A refusal for good is swallowed (S5).

A 403 is somebody else's comment, which `wasEdited` knows already: so only temper's own account is changed. `restored-card.ts` needs nothing. A quiet finished card keeps its old comments until temper says something, and they are true.

**Point 4**

- `restored-card.ts`: `whyNothingIsLeft(o, ctx, card, comments): NeedsYou | null`:
  1. no place, or the pull request has ended: null
  2. the branch is on none of `branchesOfCard(ctx, ticket)`, and steps were done: today's text of `lostBranch`
  3. the same, and no step was done: `notStarted("temper stopped before the team's first step was done, and the branch <branch> is gone.")`
  4. the branch is there: `leftToUser('temper has no work of the team to go on from.', branch)`
  5. reading the branches throws: through `orCannot`, so the reason is told
- `user-moves.ts`, `lookAtNotHeld`: when `restoreAndBlock` gives false, `holdOrBlock(o, m, ctx, card, { cannot })` with it. The end of the same function uses it too, in place of `lostBranch(…) ?? leftToUser(…)`; the card has an answer there, so null falls back to `leftToUser` as now.

Once: the new NEEDS YOU is newer than PROGRESS, so `isStopUntold` is false from then on, also when Kaneo's answer was lost. `blockWhereItIs` looks where the card is first. `lostBranch` stays for the claim, where "no step done" means a build from the start.

**Point 5**

- New `lib/team/moved-on.ts`: `wasMovedOn(o, { board }: Ctx, card: Card, comments): Promise<boolean>`. True when the newest `status_changed` of the card is to In Progress and later than `progressChangedAt`. It is asked only for a card whose PROGRESS says `stopped` and that isn't told.
- `cut-off-cards.ts`, `blockIfCutOff`, after `isDragged`: `now === 'stopped' && await wasMovedOn(…)` goes to `holdToGoOn(o, m, ctx, card): Promise<boolean>`: `restoreCard`; null gives false; `holdOrBlock`; Blocked gives true; else `m.saidToGoOn.add`, `continueStory(…, goesOnSoon(false, ticketBeingBuilt(m)))`, false.
- `restored-card.ts:61`: `isUntold` is false when `wasMovedOn`.

Why this is safe: temper writes `stopped` first and moves afterwards, so a move to In Progress after it means that somebody wanted the card to go on. A role never runs while PROGRESS says `stopped`: `announce` writes the role first, and no role starts when that fails. A card cut off at the stop itself has its newest move before PROGRESS and is Blocked, as `watch-cut-off.test.mjs:256` wants.
`Ruling:` a new card that temper had claimed, and that was cut off before its first PROGRESS, is still Blocked (decision 8).

**Step 2:** only the test.

### 8b

**Point 6, and minor finding 43**

- `forbidden.ts`: `unlessGithubFails` becomes `unlessItFails(o, card, work)`. It lets through Kaneo's failures (`onCard` deals with them), `ClaudeMissing`, `WatchRefused`, `VersionChanged` and `MirrorRefusal`. All else is noted once: `GitHub fails on this card, …` as now for a `HostError`, else `temper fails on this card, and goes on with the others: <reason>`. The next poll tries again. Its callers only change the name.
- `follow-ups.ts`: `onCard` round what is done for each card; the parameter becomes `CycleOptions`.
- `board.ts`, `findCard`: null also when `task.status` is the slug of no column of the board. A card that fell between two pages has one, and still throws.
- `pr-upkeep.ts`: `cardless` is noted once: `the card of <url> is not on the board any more, so temper only follows the pull request`. `upkeepFailed` notes the first failure of a streak only, and "could not block the card" goes through `noteOnce`.

An archived card that comes back is followed as before, as its record stayed.

**Point 7**

- New `lib/branch-clean-up.ts`: `hasBranch`, `isAbsent`, `whyKept` and `cleanUp` move there out of `upkeep.ts`, and
  - `type LeftBranch = { cardId: string; projectId: string; branch: string; number: number; url: string; tip: string }`
  - `leftBranches(file)` with `all()`, `add(left)` (one for each card) and `drop(cardId)`, written like `prStore`
  - `cleanUp(from, rec): 'over' | 'github-failed'`. `github-failed` is a `HostError` or a `MirrorRefusal`; everything else is as today, for good
- `paths.ts`: `toClean: …/to-clean.json`, and `to-clean` in `STATE_FILES`.
- `upkeep.ts`, `forget`: `cleanUp`; on `github-failed` add the left branch with its commit, and only then `prs.drop`. The line stays `… are kept: temper could not compare it with GitHub: …`, with `, and tries again`. `upkeepPr` gets `left: Pick<LeftBranches, 'add'>`.
- `pr-upkeep.ts`: `cleanUpLeft(o, m, ctxs)` before the loop of `upkeepAll`, so before any claim. For each entry whose board is open: skip it while `m.build` or `m.stoppedCards` has the card; when the branch no longer has `tip`, drop it with a note; else `cleanUp`, and drop unless `github-failed`. Each in its own try, noted once.

Killed between `add` and `drop`: the record is met again, the card is in Done already, and `add` replaces the entry.
`Ruling:` a file of its own in place of the plan's `to-clean` phase (S7).

**Point 8**

```ts
// lib/watch/beside-landing.ts
export async function besideLanding<T>(o: CycleOptions, m: Memo, land: () => Promise<T>): Promise<T>;
```

1. `landed = new AbortController()`; `over = AbortSignal.any([landed.signal, o.signal if there is one])`.
2. Start the loop: while `m.build !== null`, wait `o.pollMs()` with `setTimeout` of `node:timers/promises` and `{ signal: over }`; when `over` is aborted, end; else one tick.
3. One tick, all in one `try`: `await build.backUp()`, `m.isListingOld = true`, `await tickBuild(o, m, build, [])`, `writeStatus(o, m)`. What it throws goes to `noteOnce`, and that is in a `try` too. The next poll tries again.
4. `try { return await land(); } finally { landed.abort(); await ticking; }`

- `landing.ts:53`: `besideLanding(o, m, () => o.land({…}))`. The `.catch` that logs the time stays outside.
- `types.ts`, `options.ts`: `Memo.isListingOld: boolean`. `cycle` sets it false before `openBoards`, and after the `settleBoard` round and the check for a stop: `if (m.isListingOld) return 'ran'`.

| Question | Answer |
|---|---|
| Two ticks at once? | No. The cycle itself waits in `landAll`, the loop is one `await` after another, and the landing doesn't return before the last tick has ended |
| A tick for the card that lands? | No. `isLeftToLanding` leaves out `m.build`'s card (`landing.ts:28`), and nothing is claimed while a card lands, so `m.build` can only become null |
| Does another card start? | No. The next role of the same card does |
| `temper stop` | the gates are killed and the wait ends at once; a tick under way ends; then `stopBuild`, as today |
| A pause | the card at work goes on; the pause is acknowledged after the landing, as today |
| `kill -9` | the landing starts again from its label, the build is Blocked from its PROGRESS, as today |
| Who writes the status file? | the same functions, one after another in one process. `current` stays the card that lands |
| Kaneo or GitHub down | noted once, tried at the next poll. The cycle after the landing meets the same error and backs off, renews the key or waits for `claude`, as today |
| A landing shorter than a poll | no tick beside it, and nothing changes |

**Point 9**

`readInside(worktree, file, mostBytes = Infinity)`: after `requireRegular`, a larger file throws `it is too large to attach: <n> bytes, and the limit is <m>`. `screenshotFiles` gives `options.limits.uploadLimitBytes`. The card then has today's line: `<name> is not attached: <reason>. It is kept at <path>`. It is not `refused`, so nothing is Blocked.
`Ruling:` a screenshot over the limit, which goes on the card in parts today, is no longer attached. The plan asks for it.

**Point 10** (`keys.ts`)

- `SessionKeys` gets `hasOldKeys: boolean`.
- A swap that is due: make the key, push it on `used`, set `hasOldKeys`, write the file, and only then `held.current = made`. A failure is noted as today, and the next poll swaps again.
- `deleteOldKeys(s, held)`: of `s.listKeys()`, delete each with the name `held.current.name` and another id. Then every key of `used` but the current one gets its `deletedAt`, and `hasOldKeys` is false.
- `maybeSwapSessionKey` signs in when a swap is due **or** `hasOldKeys`. A failed delete no longer hides the swap: the card is told `Key swapped` as soon as the file is written. The return value stays null without a swap.
- `endSession`: with `hasOldKeys`, it also deletes the others by name.

**Point 11**

- `session.ts`: `class OutOfFiles extends Error`, `the machine has no file descriptors left, so <command> could not be started`, with `code: 'EMFILE'`; `isOutOfFiles(err): boolean` for `EMFILE` and `ENFILE`. In `startSession` the `error` listener comes right after `spawn`, then the check of the two pipes, then the rest. A pid file that fails with `EMFILE` counts too, as it has the code.
- `scratch-gates.ts`, `spawnGates`: `child.on('error')` first, and nothing is read from pipes that are missing. The result is `not-run`, as for any gate that can't start.
- `build.ts`: `not-started` gets `tryAgain?: TryAgain`. Optional, because of `card-build.ts:333`.
- `role-phases.ts`, `start`: when `isOutOfFiles(err.cause)` and `round.failedTries` is empty, the phase has `tryAgain: { how: 'crashed', why: 'it could not be started: <reason>' }` and the build gets no ending. `tellNotStarted`: with `tryAgain` and no ending, `trying-again`; else `closing`. `roleNotStarted` gets `next`.

A second time in the same step Blocks the card with today's "could not be started".
`Ruling:` this uses the step's one more try, as the plan says, though temper may be the cause. Waiting instead could wait for ever.

### Tests

Each is seen failing first.

| Point | File | Test |
|---|---|---|
| 1 | `team-card-worktree` | a half-written file is deleted and not committed; it stays when it is tracked, staged, named in a new uncommitted file, named in the design, a symlink, or has 11 digits; add the method to the list at line 1045 |
| 1 | `team-crashed-role` | a crashed Engineer leaves one with a conflict marker: the other files are committed |
| 1 | `team-restored-card` | the same after a kill |
| 2 | `watch-user-moves` | Ready during a pause: the exact text; after `clearPause` the card goes on and STATUS no longer has it; a pause while another card is built; a pause by `update` is not told; pause and hold together, one after the other |
| 3 | new `team-older-build.test.ts` | STATUS keeps its steps and costs; stopped, merged and done lines stay; a newer build is never touched |
| 3 | `team-ticket-writer` | the old comments change after the new ones; killed before that, the old PROGRESS still reads; refused for good, the write counts; somebody else's copy stays |
| 3 | `watch-finished-new-computer` or `watch-cut-off` ("the same on a new computer") | the whole way |
| 4 | `watch-goes-on` | stopped untold, branch gone: one NEEDS YOU after five polls and a restart, also with Kaneo's answer lost; no step done; a repo that can't be read isn't called gone; merged: nothing |
| 5 | `watch-cut-off` | moved by temper, killed before the start: goes on, no NEEDS YOU; the same after a move to Backlog; without an answer to a question: not asked again; during a pause STATUS is right. The test at line 256 stays as it is |
| step 2 | `watch-finished-after-restart` | the label is on, the answer lost, a restart: it lands, nothing Blocked |
| 6 | `board` (change the test at line 1210), `watch-upkeep` | archived: one note in three polls, the second pull request followed, a card of the other board claimed; archived and merged: the branch goes; a card that Kaneo answers with 400: one note |
| 6 | `watch-finished-new-computer`, `watch-stopped-cards` | a git error on one card, for (a) of S6; a Done card whose comments are refused, for (b): another card is built |
| 7 | `upkeep`, `watch-upkeep` | GitHub fails at the comparison: Done, record gone, both kept; the next poll cleans up; also after a restart; a branch that moved is kept; the card back in Ready is not followed as an open pull request |
| 8 | new `watch-beside-landing` | see below |
| 9 | `team-session-files` | over the limit: not attached, with size and path, the next one attached; at the limit: attached |
| 10 | `watch-keys` | the delete fails, then works; its answer is lost; the file can't be written: the role keeps a key that works, and the next poll swaps; `endSession` leaves no key |
| 11 | `session` | a child process with `ulimit -n 128` that fills its descriptors, as in P2: its own error, nothing uncaught |
| 11 | `team-second-try` | `sessionKey` throws `EMFILE` once: a second try; twice: Blocked; a stop in between: Blocked once |

`watch-beside-landing.test.mjs`, with a `land` that waits until the test lets it go, and `pollMs` of 50:

1. the role ends and the next one starts while the card lands
2. a quiet role gets its look meanwhile
3. ticks never overlap: a fake build whose `tick` takes longer than a poll counts how many are inside
4. the build finishes beside the landing: it lands afterwards, and no role starts for it (S1)
5. a claim that is halfway is not taken for a move by the user (S1)
6. a tick that throws: the landing ends well, and a later tick runs
7. a stop: `stop` is called after the last tick has ended
8. the landing returns while the wait runs: with `pollMs` of 10 minutes the cycle ends at once
9. no build, or a short landing: no tick
10. a pause is acknowledged only after the landing

### Meets task 7

- **`paths.ts`:** both add a path and a name to `STATE_FILES`.
- **`types.ts`, `status.ts`:** task 7 changes `StatusFile.blocked`; this adds `Memo.isListingOld` and changes only what `toldToWait` means.
- **`building.ts`:** task 7 puts the steps of a stop in `stopBuild`; points 2 and 8 change `tellWhoWaits` and call `tickBuild`.
- **`temper stop` during a landing:** now a role can be at work too. `current` names only the card that lands. So `showStop` must print the sentence about the pull request **and** the steps, and `begin()` must be written when the stop arrives, not after the landing has ended (up to 10 seconds later, or more with a slow tick).
- **`restored-card.ts`:** the walk goes in the log there or in `proven-branch.ts`. `holdToGoOn` restores once more after a start, so the walk of such a card is logged at the hold and not again at the claim.
- **`closing.ts`:** only the import of `saveUnfinishedWork` changes here. **`card-build.ts`:** not touched here.
- **`temper start`'s list:** a card of point 4 has no NEEDS YOU until temper looks at it, one Blocked card for each poll. Task 7 needs words for `needs` when a card has none yet.
