# Corrections of the design, task by task

Each wins over `plan.md`. The reason for each is in the attack on that task.

## Task 1: corrections after the attack on its design

**Order of steps:** tests and helpers, `memory-limit.ts`, `watch/settings.ts`, `watch/types.ts` and `options.ts`, `lib/settings.ts` and `session-environment.ts`, `limits-command.ts`, README. `lib/team/role-command.ts` is **not** changed.

**`lib/team/core/memory-limit.ts`** (new, pure)
```ts
export const DEFAULT_LIMIT = 200_000;
export const LOWEST_LIMIT = 100_000;
export function limitInUse(setting: number | null): number; // setting ?? DEFAULT_LIMIT
export function warnsAt(limit: number): number; // 60%, a whole number: Math.round(limit * 0.6)
```

**`lib/watch/settings.ts`**
- `WatchSettings.contextTokens: number | null`, default `null`, placed directly after `stallMinutes` in the type and in `DEFAULT_SETTINGS`.
- A rule after the one for `stallMinutes`: `null`, or a safe whole number of at least `LOWEST_LIMIT`. Text: `must be a whole number of tokens, 100,000 or more`.

**`lib/watch/types.ts`**: `Limits.contextTokens: number`.

**`lib/watch/options.ts`**, in `limitsFrom`: `limits.contextTokens ??= limitInUse(settings.contextTokens);`

**`lib/settings.ts`**
- `buildSettings` and `writeSessionSettings` take a required `contextTokens: number`; the second passes it to the first.
- `env: { NODE_USE_ENV_PROXY: '1', CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(contextTokens) }`.

**`lib/watch/session-environment.ts`**, in `writeSettings`: `contextTokens: o.limits.contextTokens`.

**`lib/vm/limits-command.ts`**
- `Which = 'stall' | 'cost' | 'context'`; `Settings` gets `contextTokens: number | null`; `KEYS.context = 'contextTokens'`; `SHAPE.context = /^\d+$/`.
- `BAD.context`: `context must be a whole number of tokens, or off. The lowest is 100,000, as Claude Code accepts no less`. The number comes from `LOWEST_LIMIT`.
- `parseValue`: for context the value fits when it is a safe whole number of at least `LOWEST_LIMIT`, so 0 and 99999 are refused with `BAD.context`. `ZERO` keeps its two keys, and its check must be typed so that context never reaches it, for example by moving it to `zeroProblem(which, value): string | null`.
- `said('context', value)`: `${limitInUse(value).toLocaleString('en-US')} tokens`.
- `saidInAnswer` adds `, the default` for stall and for context when the value is `null`.
- Answer: `Context limit set to 150,000 tokens. A running watcher uses it from its next card.`; for off: `Context limit set to 200,000 tokens, the default. A running watcher uses it from its next card.` Unchanged: `The context limit is already 150,000 tokens.`
- Event: `limits: context 150,000 tokens — set by temper limits context 150000`.
- `temper limits`: `Stall: 15 min. Cost per card: off. Context: 200,000 tokens.`
- `USAGE`: `say which: temper limits stall <minutes>|off, temper limits cost <dollars>|off or temper limits context <tokens>|off`.
- Summary: `Show or set the stall time, the cost limit per card and the context limit.`
- Help: the usage line gets `| context <tokens>|off`; the sentence under it names all three; a new entry `context <tokens>  How full a role's memory may get: a whole number from 100000, the lowest that Claude Code accepts. Off means 200000.`; `off` says `Removes the cost limit, or sets the stall time back to 15 and the context limit to 200000.`

**`README.md`**, three places: the `temper limits` entry (line 630), Budgets (line 1190), and the row of `watch.json` (line 1663). Say only the setting, its default, its lowest value, and that Claude Code can compact somewhat later than the limit. What temper does at a full memory comes in Task 10.

**Helpers**
- `role-rig.mjs`: `limits: { killGraceMs: 300, contextTokens: 200_000 }`.
- `build-rig.mjs`: `contextTokens: 200_000` beside `quietMs`.
- `watch-setup.mjs`: `contextTokens` after `stallMinutes` in `SETTINGS_LIST`.

**Tests, each seen failing**
1. `vm-limits-command.test.ts`: `context 150000` is stored, other keys are kept, with the exact answer and event.
2. Same file: `context off` removes the key and says the default; off when it is off says `already`.
3. Same file: `99999`, `0`, `1.5`, `200k`, `abc`, `-5` and `99999999999999999999` exit 1, name 100,000, and leave the file as it was; `100000` is accepted.
4. Same file: `temper limits` shows all three, with and without a file; the help states the default and the lowest value; the usage text; the test of known keys also sets context.
5. `watch-settings.test.mjs`: `contextTokens` is read; `null` is allowed; `5`, `99999`, `150000.5` and `"150000"` are refused by name; the two whole-object tests are brought up to date.
6. `watch-settings.test.mjs`, join: with one `opts` and one memo, `resolveOptions` gives 200,000 without the key. After `watch.json` is rewritten with 150000, the next call gives 150,000 and the first object still has 200,000. This proves story 6, and that a build which holds the first object keeps its limit.
7. `team-role-session.test.mjs`, contract: `t.options.limits.contextTokens = 150_000` and `t.options.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = '400000'`. For an Engineer and for an Investigator with `looksAt`, the settings file that `--settings` names has `env.CLAUDE_CODE_AUTO_COMPACT_WINDOW` `'150000'`. Use `HANG` and stop them after it, as the file is deleted at the end of the session.
8. `settings.test.mjs`: the exact `env` block, with the new variable.
9. New `test/team-memory-limit.test.ts`: `limitInUse(null)` and `limitInUse(150_000)`; `warnsAt(200_000)` is 120,000 and `warnsAt(100_000)` is 60,000.

Files to run in full before the commit: `vm-limits-command.test.ts`, `watch-settings.test.mjs`, `team-role-session.test.mjs`, `settings.test.mjs`, `team-memory-limit.test.ts`, and `vm-prune.test.ts` as its call changes.

**Rulings**
- `Ruling:` the value goes in the generated settings file, not in the process environment. The spec's words "passes it to each role's session as `CLAUDE_CODE_AUTO_COMPACT_WINDOW`" still hold. If wrong: one line moves.
- `Ruling:` a card that is taken up again uses the limit of that moment, as with the other limits.
- `Ruling:` `temper status` and `temper tree` stay as they are.
- `Ruling:` no highest value.
- `Ruling:` `200k` is refused, as the plan says, although newer versions of Claude Code accept it.

**For later tasks:** the limit in use for a card is `build.o.limits.contextTokens`. Task 4 must take the percentage from there and not read `watch.json` again.

## Task 2: corrections after the attack on its design

### 4.1 `core/decisions/history.ts`

```ts
export type Worker = Pick<HandoffName, 'role' | 'task' | 'round'>; // moves here from questions.ts
export type MemoryFull = {
  kind: 'memory-full';
  worker: Worker;
  soFar: RoundSoFar;
  tip: string; // once its unfinished files were saved
  tokens: number | null;
  next: 'split' | 'fresh';
};
export function pausedRound(event: CardEvent): RoundSoFar | null; // asked, stopped, memory-full
```
`CardEvent` gets `MemoryFull`. `hasEngineerAsked` becomes `hasEngineerPaused` and also takes a `memory-full` whose worker is the Engineer on that task. `leavesNotes`, `endsRound`, `isChangeByRole` and `lastExpertChange` stay.

### 4.2 New `core/decisions/when-full.ts`

```ts
export type WhenFull = 'split' | 'fresh' | 'carry-on' | 'ask-user';
export type Filled = { worker: Worker; hasNewCommit: boolean; hasNewFiles: boolean; timesInSession: number };
export function whenFull(events: readonly CardEvent[], filled: Filled): WhenFull;
export function lastFull(events: readonly CardEvent[], worker: Worker): MemoryFull | null; // in that round
export function tasksFromSplits(events: readonly CardEvent[]): ReadonlySet<number>;
export function isFromSplit(events: readonly CardEvent[], task: TaskRef): boolean; // false for 'card'
```
- `whenFull`: the Engineer on a numbered task: `ask-user` when `isFromSplit` and no new commit, else `split`. Anyone else: `fresh` when `lastFull` is null; then `carry-on` when `timesInSession` is 1, or there is a new commit or new files; else `ask-user`.
- `tasksFromSplits` goes through the events once. A `memory-full` with `split` sets the open task `t`. The next `answered` of the Tech lead with `split-into: n` closes it: each number above `t` goes up by `n - 1`, and `t` to `t + n - 1` are added. An `answered` without that key, such as the Architect's to the Tech lead, leaves `t` open.

### 4.3 `core/decisions/questions.ts`

```ts
export type TaskToSplit = { full: MemoryFull; task: number; askedOf: 'tech-lead' }; // no `handoff` key
export type Open = OpenQuestion | PlaceQuestion | TaskToSplit;
type Reply = Pick<Answered, 'from' | 'questions' | 'answer' | 'notes'> | Pick<MemoryFullNote, 'reason' | 'tokens' | 'commits'>;
export function answersFor(next: Worker, talk: Talk): (Answered | MemoryFullNote)[];
```
- `stateAfter` gets one case, `memory-full`, which calls `afterFullMemory`. `WorkEvent` leaves the kind out.
- `afterFullMemory`, first the check that `afterQuestion` has (the role is the one temper waits for), shared by both. Then:
  - `split`: throw when the worker isn't on a numbered task. Push `{ question: { full, task, askedOf: 'tech-lead' }, asking: { asker: worker, replies: goingOn.replies, soFar, isCutOff: false } }`, and `goingOn: NEW_ROUND`. `askedAbout` stays: it is no question of a role, and must not use up one of its three.
  - `fresh`: `goingOn: { ...goingOn, soFar, isCutOff: false, replies: [...replies, the memory reply] }`. `waiting` stays, so an expert that fills up still has its question.
- One private `askerOf(open): Role | null` (the role of the question, the worker's role, or null for temper's own) serves `rolesThatWait` and `whyNoExpert`. `withoutOpenLook` tests `'handoff' in question && question.handoff === null`.
- `questionNote` gives, for a `TaskToSplit`: `{ from: 'watcher', to: 'tech-lead', about: full.worker, reason: 'memory-full', task, tokens, commits }`.
- `closeNewest`: `questions` is null for a `TaskToSplit`. The Engineer then gets `Answered:` with the Tech lead's answer, and is not "cut off", as there is an answer.
- `commits` is `` `${soFar.startCommit}..${tip}` ``, or null when both are the same commit.

### 4.4 `core/decisions/next-step.ts` (about +5 lines)

`RoleStep` gets `isFromSplit: boolean`; `FIRST_SESSION` has it as false; the last line of `nextStep` sets it with `isFromSplit(events, step.task)`. `answers` is `readonly (Answered | MemoryFullNote)[]`. `passed` uses `endsAsAnswer(note)`. Nothing else goes in this file.

Ruling: the field stays named `answers`, because PROGRESS counts it as `answersBefore`.

### 4.5 `core/ticket/progress.ts`, `read-progress.ts`

Line, as in the plan:
`temper: memory full, engineer, task 2, round 1, at 210000 tokens, <from>..<tip>, on Sonnet, sessions <ids>[, failed <json>], then split`

- Written with `aboutText(worker)`, `range`, `sessionsSoFar`. `unknown` stands for no size.
- `eventLine` keeps `round`, `answered`, `gate-in-doubt`, `asked`, `user-answered`, `commented`, `others-committed`. Its default is `` `temper: ${ownEventInWords(event)}` ``, a new function with `stopped`, `memory-full`, `place-unclear`, `landing-failed`.
- Read with `` `temper: memory full, ${WORKER}, at (?<tokens>\\d+|unknown) tokens, ${RANGE}, ${SESSIONS}, then (?<next>split|fresh)` `` (probed). `Recorded` takes the kind in its `Extract`, as `stopped`.

### 4.6 `core/decisions/walk-the-chain.ts` (about +18 lines), `restored-place.ts`

- `provenEvent`: a case for `memory-full` calls `provenMemoryFull(recorded, reports): CardEvent | Refusal`. Both commits must be in the branch, else `aboutStep(worker, { refused: goneCommit(...) })`; it gives the full commits. `aboutStep` takes a `Worker`. The case `others-committed` moves to `commitsByOthers(recorded, before, reports)`.
- `commitsOf`: `[event.soFar.startCommit, event.tip]`. `foundEvent` uses `endsAsAnswer`.
- `restored-place.ts:68`: `pausedRound(event) !== null`.

### 4.7 Notes, keys and the plan rule

```ts
// types.ts
| { reason: 'memory-full'; task: number; tokens: number | null; commits: ReviewRange | null }          // Note
export type MemoryFullNote = { reason: 'memory-full'; to: Role; about: About; tokens: number | null; commits: ReviewRange | null };
export type TaskSplitNote = { reason: 'task-split'; to: Role; about: About };
export type RetryNote = FailedTryNote | Decision | Answered | MemoryFullNote | TaskSplitNote;

// roles/answer.ts
export function endsAsAnswer(note: Note | null): boolean;  // question, memory-full
export function isAnswered(note: Note | null): boolean;    // endsAsAnswer, or decision-needed

// retry-note.ts, beside movedWorkToNewCard
export function isOnSplitTask(retryNotes: readonly RetryNote[]): boolean;
// note.ts, beside isFixRound
export function mayHaveOldTests(context: Pick<RoleContext, 'note' | 'retryNotes'>): boolean; // a fix round, or a split task

// roles/tech-lead.ts
export const SPLIT_INTO: KeyRule; // 'split-into', value, required, a whole number above 1: /^(?:[2-9]|[1-9]\d+)$/
export function splitOf(note: Note | null, fields: Fields): { task: number; into: number } | null;

// plan.ts
export function splitTaskProblem(before: readonly PlanTask[], after: readonly PlanTask[], split: { task: number; into: number }): string | null;
```
- Text of the Tech lead's note: `Memory full:`, the three header lines, `size: 210000 tokens` (or `size: unknown`), `commits: <a>..<b>` (or `commits: none`).
- Text of the role's own note: the same, from `watcher`, with `why: the memory of the last session in this round was full` and `what to do: go on from its work in the worktree and on the branch, and read only what you need. Run again each command that your report gives as proof.`
- Text of `task-split`: `Split task:`, header, and `what to know: this task was split because a session's memory was full. Its test or its code can be on the branch from before, so a reason under no-failing-test for the whole round is enough.` It fits both the Engineer and the Reviewer.
- Tech lead's keys for this note: `answer`, `plan`, `tasks`, `split-into`, all required, without `withAnswer`. `split` and `points` are unknown keys there, and `split-into` is unknown everywhere else, so no report can have both. One new example with this note.
- `splitTaskProblem`: the plan has `before.length + into - 1` tasks, and each task after the split one stands `into - 1` higher under the same name. The three checks in `round.ts` do the rest: finished tasks unchanged, the split task's number kept, its name not given to another number.
- `engineer.ts`: `keys` and `reasonsProblem` use `mayHaveOldTests`. A split task that is no fix round has `commit`, the two optional test keys and `test-passed-after-code`, as for `changes-requested`. `designProblem` and what can be sent up keep `isFixRound`.
- `check-proof.ts`: `Evidence.isFixRound` becomes `mayHaveOldTests`, set in `session-result.ts:181` from the invocation.

Ruling: `points` is left out of a report on a full task; splitting a task doesn't change the card's size.
Ruling: the notes name a range of commits, not one commit. FULL MEMORY keeps `saved: commit …` as the user decided.
Ruling: `task-split` is a third small note beside the two in the plan.

### 4.8 `core/rules-beyond-keys.ts`

`answeringRule` and `planKept` say nothing for this note. The Tech lead gets `splitTaskRule` instead: the task was too big for one session; split it into two or more, each small enough for one; it keeps its number, the new tasks come straight after it, later tasks keep their names and move up, finished tasks stay as they are; everything in the commits of the note belongs to the split task, so describe it as finishing that work; ask the user when it can't be split. `testOrderRules` uses `mayHaveOldTests` where it uses `isFixRound`.

### 4.9 Outside the core

- `round.ts` (about +12): `retryNotesFor` puts the `task-split` note after the decision and before everything else, when `step.isFromSplit`. `readCardPlan` gets `splitOf(step.note, fields)` and adds `splitTaskProblem` as the last check.
- `role-phases.ts:198`: `endsAsAnswer(round.step.note)`.
- `stopped-cards.ts:96`: `for (const sessionId of pausedRound(event)?.sessions ?? [])`, in place of the test on two kinds.
- `story-changes.ts`: `WHY_AFTER['memory-full']` is `the memory of a role was full`.
- `parties.ts`: `memory-full` in `REASONS_ANSWERED_ABOUT_THE_NOTE`.

### 4.10 Order of steps

1. `history.ts`, `progress.ts`, `read-progress.ts`, `story-changes.ts`, with the helper `going-on.ts`.
2. `types.ts`, `answer.ts`, `note.ts`, `retry-note.ts`, `parties.ts`, `tech-lead.ts`, `plan.ts`.
3. `when-full.ts`, `questions.ts`, `next-step.ts`.
4. `walk-the-chain.ts`, `restored-place.ts`, `stopped-cards.ts`, `role-phases.ts`.
5. `engineer.ts`, `check-proof.ts`, `session-result.ts`, `rules-beyond-keys.ts`, `round.ts`.

### 4.11 Tests, each seen failing

`team-when-full` (new)
- each answer of `whenFull`: Engineer on a task; the same on a split task with a commit, without one, and with changed files only; Engineer on the whole card; Reviewer on a numbered task; the first, second and third time, with and without new work; a `memory-full` of an earlier round doesn't count.
- `tasksFromSplits`: one split; split again; a later split before earlier numbers; the Architect's answer in between; a split that is not answered yet.

`team-questions`
- a full Engineer: the Tech lead is next with the note, then the Engineer in the same round with its start commit, model and failed tries, and the answer.
- the Tech lead asks the Architect, or the user, on the way; the Engineer counts as waiting; none of its three questions is used up.
- a fresh role: same role, round and model, the memory note on top of an earlier failed try and answer; an expert that fills up still has its question.
- a full Check goes on as the Check, not with `clear-scratch` (S6).
- a card that stops after either event has the same next step.
- commits of others made after a `memory-full` belong to that round.
- a full memory between two failed fixes leaves `whatNow` as it was.
- the random histories make this event for any role.

`team-next-step`: the Reviewer's range of a split task starts at the first commit of the round; `isFromSplit` for each task of a split, and not for the one after.
`team-progress`: both kinds read back, with an unknown size, for the whole card, and with a failed try whose text holds `, then fresh`; a line with another ending is refused.
`team-walk-the-chain`: each history above walks to the same next step through `assertGoesOnTheSame`; a start commit or a tip that is gone stops the walk there, and names the role.
`team-restored-place`: a new card that was made is not made again after a full memory (S2).
`team-stopped-cards`: the files of a full session are deleted when the card is let go.
`team-note`: the exact text of the three notes, with unknown size and no commits.
`team-plan`: a right split; too few tasks; too many; a later task renamed, or left at its number.
`team-roles-planning`: `split-into` missing, 1, or beside `split`; `points` beside it; `split-into` without this note.
`team-roles-build`: an Engineer on a split task is accepted with a reason, refused without one, and accepted with a failing test.
`team-check-proof`: a test that was red already counts on a split task.
`team-start-message`: the Tech lead gets the split rule and neither "give answer alone" nor "at the end"; Engineer and Reviewer of a split task get the `Split task:` note.
`team-round`: a report whose plan doesn't match `split-into` is refused, and the `task-split` note stays on a second try.
`team-story-changes`: the new reason in PROGRESS.

## Task 3: what tasks 1 and 2 leave for it

To be taken into the attack on task 3's design and its brief. Each wins over `plan.md`.

- **The event:** `{ kind: 'memory-full', worker: { role, task, round }, soFar: soFarOf(round), tip, tokens, next }`, with full commits. `tip` is HEAD after the unfinished files were saved. `whenFull` gets the events from before it is added. `carry-on` and `ask-user` make no event.
- **New work:** measured from `lastFull(events, worker)?.tip`, else from the start of the round. A session that carries on adds no event, so task 3 has to keep its commit and files of the time before.
- **After it:** `nextStep` gives the same role, task and round after `fresh`, also for the Check. After `split` it gives the Tech lead, then the Engineer in the same round. `split` for a worker on the whole card throws. Never filter `step.answers`.
- **A test that task 2 could not have:** in a whole build, the Tech lead's split ends as `answered` (`eventOf` in `role-phases.ts`).
- **The limit in use** is `build.o.limits.contextTokens`, also for task 4.
- **Wording, from review 2, to settle first:**
  - The `task-split` note says that code from an earlier session of the round counts as changed, so a reason under `no-failing-test` takes the place of a new failing test.
  - `SPLIT_TASK_RULE` says that in a fix round everything the Reviewer found stays with the split task, and that no new task gets its old name.
  - Settle what the Tech lead can report when the user answers "go on as it is".

### Corrections after the attack on its design

Built in two parts: 3a is steps 1 and 2 of 4.9, 3b is steps 3 and 4. Section numbers are those of the attack on task 3.

#### The questions, each with its course of events

**The role ends in the same moment**

| What happened | What temper does |
|---|---|
| It ended, and the exit was handled | `stop()` changes nothing. Settled as any end: report, crash with its try, limit with its wait |
| It ended with code 0, exit not handled yet | Counted as stopped. The report is read; accepted: it counts |
| It had committed its report and was still printing | The same |
| It committed the report during the stop | The same, as the report is read after the process has ended |
| Its report is refused or can't be checked | A full memory: `split` or `fresh`. No try is used |
| It asks a question or is stuck in an accepted report | The existing paths: `asked` with the files saved, or the stop `stuck` |
| It crashed, exit not handled yet | A full memory. No try is used, its work is saved |

**temper is killed or stopped**

| When | On the card | After Ready |
|---|---|---|
| After the stop, before the save | PROGRESS says that the role is at work. The restore saves the files and Blocks: "stopped while ... was at work" | The same role in the same round, with the note "Cut off" |
| After the save, before the event | The same. The files are already in temper's commit | The same. That commit doesn't count as the role's |
| After the event, before it is on the card | The same, as the event was only in memory | The same |
| After it is on the card | "stopped between two steps", next: the Tech lead, or the fresh role | `split`: the Tech lead, once. `fresh`: the same role with the memory note |
| `temper stop` in between | The build goes on through `ended`, `saving` and `closing`, so the event is on the card | As the row above |

A full memory that never reached the card is forgotten, and that does no harm: the next session has an empty memory. If the task is too big, it fills again and is split then. It is never there twice, as the event and PROGRESS are written in one write. It is never a failure: no try is added, and `failedTries` stays as it was.
With `fresh` and a stray file, a restart asks the user to commit or move it first (`takeFromGithub`), as after any other stop today.

**The memory of a session that carries on** is `build.seenMemory`: how many compactions were handled, and the commit and files of the last time. It is set back in `start`, beside `look: NO_LOOK`. It is not on the card: when temper restarts, the session has ended too.

**In the same poll**
- *Limit, outage, crash:* the session has ended, so that path wins and the compaction is only in the session's report.
- *Cost limit:* checked in `orderRole`, after the event. The card is Blocked for the cost, and after Ready the Tech lead or the fresh role starts.
- *Quiet-role look:* the memory goes first. For `split`, `fresh` and `ask-user` the look is stopped with the role and written down, also when it had just said "stuck": no try is used. For `carry-on` the look goes on at the next poll.
- *The user's move:* `tick` reads the column first and stops the role as moved, so the memory is not looked at. A move during the stop is seen at the next tick, with the event already in the progress.
- *Kaneo is down:* the stop, the save and the event need no Kaneo. `saving` is repeated until Kaneo answers.

**Who may leave files that are not theirs:** everyone but the Engineer, and of the Tech writer only files that are no docs. `saveUnfinishedWork` then saves nothing and leaves them. `mayHaveFiles` brings `fresh` past them, and the sentence of S9 gets them put back. If they are still there after the fresh role's report, the card stops and names them, as today. The Engineer's files are always saved, so `split` goes through `between` as any step.

#### 4. The corrected design

#### 4.1 Wording and `split-into` (settles review 2, minors 1 to 4)

`core/retry-note.ts`
- `MAY_BE_THERE_FROM_BEFORE`: `what to know: a session's memory was full on this task before, so its test or its code can be on the branch already. Code from an earlier session of this round counts as changed before your first edit. A reason under no-failing-test for the whole round then takes the place of a new failing test.`
- `GO_ON_AND_READ_LITTLE`: `what to do: go on from its work in the worktree and on the branch, and read only what you need. Put back each changed file that your role may not change. Run again each command that your report gives as proof.`
- New: `export function hasWordOfUser(retryNotes: readonly RetryNote[]): boolean`, true for an `answered` note from `user` that is not `isCutOff`.

`core/rules-beyond-keys.ts`, `SPLIT_TASK_RULE`:
1. `The task in your note was too big for one session. Split it into two or more, each small enough for one session.`
2. `It keeps its number, and the new tasks come straight after it. No new task gets its old name. Later tasks keep their names and move up, and finished tasks stay as they are.`
3. `Everything in the commits of your note belongs to the task that you split, so describe that task as finishing that work. In a fix round, all that the Reviewer found stays with it too.`
4. `When it cannot be split, ask the user. If they say that it goes on as it is, leave the plan as it is and give split-into: 1.`

`core/roles/tech-lead.ts`
- `SPLIT_INTO`: `meaning: 'how many tasks the full task became, itself included; 1 only when the user lets it go on as it is'`, `valueFormat: COUNT`.
- `validate: (handoff, facts) => commentAnswersProblem(handoff, facts.note) ?? leftWholeProblem(handoff, facts)`.
- `leftWholeProblem`: null unless `split-into` is `1` and `hasWordOfUser(facts.retryNotes)` is false. Then: `split-into: 1 leaves the task as it is, which only the user can decide: split it, or ask them`.

`Ruling:` a move to Ready without an answer to that question also counts as the user's word, as the Tech lead is then told to decide itself.
`Ruling:` the first line `Split task:` stays, also after `split-into: 1`.

#### 4.2 `core/decisions/when-full.ts`

```ts
export function whenFull(events: readonly CardEvent[], filled: Filled): WhenFull {
  const { worker, hasNewCommit, hasNewFiles, timesInSession } = filled;
  const isOnTask = worker.role === 'engineer' && worker.task !== 'card';
  if (isOnTask && (hasNewCommit || !isFromSplit(events, worker.task))) return 'split';
  if (isOnTask && !hasUserSpokenLast(events)) return 'ask-user';
  if (!isOnTask && lastFull(events, worker) === null) return 'fresh';
  return timesInSession === 1 || hasNewCommit || hasNewFiles ? 'carry-on' : 'ask-user';
}
```
`hasUserSpokenLast`: the last `user-answered` or `retried` is later than the last event that has a `handoff` or is a `memory-full`.
Complexity is 12, the most allowed. If lint counts 13, move the last line to a function `mayCarryOn(filled)`.

`Ruling:` an Engineer on a split task may pass the limit after the user's word. Without this there is no way on for a task that can't be split.
`Ruling:` any word of the user counts, also a plain move to Ready after another stop. The cost is one compaction that is not judged.

#### 4.3 `core/decisions/ways-on.ts`, `stops.ts`

- `WAY_ON.memoryFull: 'answer'`.
```ts
export function memoryFullAgain(step: RoleStep, tokens: number | null, branch: string): NeedsYou;
```
- Happened, for an Engineer on a split task: `The Engineer (task 2, round 1) filled its memory again, at 210000 tokens. A session's memory was full on this task before, and the Engineer has made no new commit since.`
- For any other role: `The Reviewer (task 1, round 1) filled its memory again, at 210000 tokens. Since the time before it has made no new commit and changed no file.`
- Unknown size: `at an unknown size`. Both end with a new line: `Your answer can say how to do it with less, or that it goes on as it is.`
- Options through `goesOn('memoryFull', happened, partyInWords(step.role), branch)`: `Answer:`, Ready without an answer (`tries again`), Backlog, finish it yourself.
- After an answer or Ready: the same role, task and round from the same start commit, in a new session, with fresh tries (`afterUser`) and the answer in its note. Then 4.2 applies.

#### 4.4 New `lib/team/work-so-far.ts` (reads git and files only)

```ts
export type WorkSoFar = { commit: string; files: string };
export function workSoFar(worktree: CardWorktree, slug: string): WorkSoFar;
export function hasCodeOfRoleSince(worktree: CardWorktree, from: string): boolean;
```
- `workSoFar`: `worktree.head()` first, as it refuses an unsafe worktree. `files` is a sha256 over the lines of two `git --no-optional-locks status --porcelain -z --no-renames --untracked-files=all --ignore-submodules=dirty` calls and the content of each file: one for `. :(exclude).scratch`, one with `--ignored` for `scratchDir(slug)`. Content through `readInside`; what can't be read counts as empty.
- `hasCodeOfRoleSince`: the `git log` of the first probe, true when it prints anything but blank lines. Through `runGit`, after `worktree.refuseUnsafe()`.

#### 4.5 New `lib/team/full-memory.ts`

```ts
export type SeenMemory = { compactions: number; work: WorkSoFar | null }; // of the session that runs now
export type FullSession = { at: number; tokens: number | null; did: WhenFull | 'role-had-ended' };
export type MemoryStep = { full: FullSession; seen: SeenMemory };
export const NOTHING_SEEN: SeenMemory = { compactions: 0, work: null };

export function lookAtMemory(build: Build, phase: PhaseOf<'running'>): MemoryStep | null; // never throws
export function asItEnded(o: CycleOptions, team: OnTeam, round: Round, ended: SessionEnded): SessionEnded;
export function nextAfter(full: FullSession | null): 'split' | 'fresh' | null;
```
- `lookAtMemory`: null when temper is stopping, the role has ended, or `context.compactions.length <= seenMemory.compactions`. Else it reads `workSoFar`, asks `whenFull(progress.events, …)` with `timesInSession: seenMemory.compactions + 1`, and posts one line through `say`: `note — the memory of the Engineer (task 2) was full, at 210000 tokens: split`. `tokens` is that of the newest compaction.
  - First time in the session: `hasNewCommit = hasCodeOfRoleSince(worktree, lastFull(events, round.step)?.tip ?? round.startCommit)`, `hasNewFiles = false`.
  - Later: `commit` or `files` differs from `seenMemory.work`. Null on either side counts as new work.
  - An error: both true, `work: null`, and a line in the event log.
- `asItEnded`: gives `ended` back when `stoppedByWatcher` is false. Else `removeIndexLock()`, `deleteHalfWritten()`, then `resultOfRound` with `{ ...ended, stoppedByWatcher: false, cause: null }`. Gives that end when the result is `accepted`, else `ended`. An error gives `ended`: the settling meets it again and has its own stop.

`Ruling:` an accepted report counts also when files are left uncommitted. `between` then stops the card for them, as after a role that ended by itself.
`Ruling:` a refused report of a stopped role is a full memory and uses no try, as the plan says.

#### 4.6 `role-steps.ts`

- `OnTeam` is exported and gets `full: FullSession | null`. `EndedRole` gets `full: FullSession | null` and `filled: MemoryFull | null`, the event to add.
- `settleEndedRole`:
  - `full`: null when `team.full` is null; `team.full` when `ended.stoppedByWatcher`; else `{ ...team.full, did: 'role-had-ended' }`.
  - The verdict moves to `verdictAfter(...)`. With a `full` that was stopped: `problem` is `memoryFullAgain(round.step, full.tokens, branch)` for `ask-user`, else null; `tryAgain` and `trouble` are null. In every other case as now.
  - In the existing `try`: `const next = nextAfter(full)`; `saveUnfinishedWork` runs for a question or when `next` is not null; after reading the report, with `next`: `{ ...role, report, accepted: null, asked: null, filled: { kind: 'memory-full', worker: { role, task, round }, soFar: soFarOf(round), tip: team.worktree.head(), tokens: full.tokens, next } }`. Every other return has `filled: null`, also in the `catch`: a save that fails stops the card with the round still open.
- `saveRole`: the end text is `was stopped by temper, as its memory was full` for a stopped `full`, beside `as it was stuck`, through a small `whyItWasStopped(role)`.

#### 4.7 `role-phases.ts`, `build.ts`, `build-phases.ts`, `card-build.ts`, `investigations.ts`

- `build.ts`: `Changing.seenMemory: SeenMemory`; `{ kind: 'between'; lastAtWork: string; mayHaveFiles?: true }` with the comment that a fresh session of the same role goes on with them.
- `card-build.ts`: `seenMemory: NOTHING_SEEN` in `newBuild`. `start` sets it back beside `look: NO_LOOK`.
- `lookAtRole`, right after the two checks for an ended role:
```ts
const memory = lookAtMemory(build, phase);
if (memory !== null) return actOnFullMemory(build, ctx, phase, memory);
```
- `actOnFullMemory`: for `carry-on` `{ phase, changes: { seenMemory: memory.seen } }`. Else `await Promise.all([phase.session.stop(), stopLook(build.look)])` and `endRole(build, ctx, phase, { stuckBecause: null, full: memory.full })`.
- `endRole`'s last parameter becomes `why: WhyStopped = { stuckBecause: null, full: null }`. With `full`, `ended` is `asItEnded(...)` before `settleEndedRole`.
- `eventOf`: `if (filled !== null) return filled;` first.
- The look: `withWhatTemperDid(lookAtEnd, whatTemperDid(role))` when it was stuck, or when there was a `full` and `build.look.running !== null`. `whatTemperDid` gives the new `TemperDid` `'memory-was-full'` for `split` and `fresh`: `stopped it, as its memory was full`. `ask-user` keeps `stopped-card`.
- `phaseAfter`: `if (filled?.next === 'fresh') return { kind: 'between', lastAtWork, mayHaveFiles: true };` first. `split` goes the usual way.
- `takeNextStep`: `mayHaveFiles ? branchProblem(worktree, lastAtWork) : worktreeProblem(worktree, lastAtWork)`.

#### 4.8 What task 4 gets

- `EndedRole.full` (`at`, `tokens`, `did`, with `role-had-ended`) and `EndedRole.filled?.tip` for `saved`, both there in `saveRole`, which writes to the card in one write.
- For `carry-on`: `memory.full` in `actOnFullMemory`, once each time, as `seenMemory` changes with the same advance.
- The rest of `FullMemory` is there already: role and task in `round.step`, the limit in `o.limits.contextTokens`.
- For `ask-user`, the closing makes the save, so the commit is `build.atStop.tip`.

#### 4.9 Order of steps

1. Wording, `split-into: 1`, `whenFull`, the stop (4.1 to 4.3), with their tests.
2. `work-so-far.ts` with its test.
3. `build.ts`, `card-build.ts`, `full-memory.ts`, `role-steps.ts`, `role-phases.ts`, `build-phases.ts`, `investigations.ts`.
4. The watcher tests.

#### 4.10 Tests, each seen failing

`team-when-full`: an Engineer on a split task after `user-answered` and after `retried`: first time `carry-on`, later without new work `ask-user`, with files `carry-on`, with a commit `split`; a report after the user's word ends that; `split-into: 1` puts the task itself in the set and moves no other.
`team-stops`: both texts, an unknown size, the options with `Answer:`. `team-note`, `team-start-message`: the new texts.
`team-roles-planning`: `split-into: 1` refused without the user's word, accepted with an answer and with a move to Ready; the shape in the refusals changes to `a whole number above 0`. `team-round`: with 1, the same plan is accepted, one more task is refused.
New `team-work-so-far.test.mjs`, real git: a note, temper's saved work, a Tech lead's plan and a person's commit don't count, a role's commit does; other content of a changed file, a new draft in `.scratch/`; the same content gives the same value; it works while `index.lock` is there, and takes no lock.

New `watch-full-memory.test.mjs`, whole watcher:
1. The Engineer of task 2 fills up with uncommitted code. The Tech lead gets `Memory full:` with that commit, splits, and the card ends in a pull request with each task reviewed. PROGRESS has the Tech lead's report as `answered` (task 2's open concern).
2. A Reviewer fills up. A fresh one starts in the same round with the memory note and finishes. No try is counted.
3. The fresh one fills up twice with a change in between, and finishes in that session. Use the Tech writer or the Architect, as a Reviewer writes nothing.
4. The fresh Reviewer fills up twice with nothing new: Blocked, with the text of `memoryFull`.
5. A split task fills up without a commit: Blocked. `Answer:` starts the Engineer in the same round with the answer, its first full memory lets it go on, and the card goes on.
6. The Tech lead asks the user, the answer is "go on as it is", and `split-into: 1` brings the Engineer back.
7. Script `report, compact, HANG`: the report counts, the Tech lead isn't asked, STATUS has the summary. Again with `index.lock` left behind.
8. The role ends with code 0 on SIGTERM after its report: the same.
9. The role crashes after its compaction and before the poll: its one more try, and no `memory-full` in PROGRESS.
10. A full Reviewer that changed a test file: the fresh one starts. When it puts the file back, the card goes on. When it doesn't, the card stops and names the file.
11. Killed before the event is on the card, and after it: the next role of the table above, with one `memory full` line at most.
12. Kaneo refuses each write once, from the stop on: one event, one note commit for the next role.
13. The user moves the card to Backlog during the stop, then to Ready: the Tech lead is next.
14. A look runs at the role that fills up: both are stopped, and INVESTIGATIONS says why.

`fake-claude.mjs`: `onTerm` gets an optional `code`, 143 without it, for test 8. `build-rig.mjs`: export `planOf`. Test 9 polls only once the session has ended, so no poll sees the compaction first.
Files to run in full before the commit: the ones above, and `team-build-phases`, `team-quiet-look`, `team-investigations`, `watch-quiet-role`.


### Correction to 4.6, 4.7 and 4.8 (from the attack on task 4). It wins over all text above and below.

- `settleEndedRole` runs `saveUnfinishedWork` for a question and for **every** role that was stopped for a full memory, also with `ask-user`, and not only when `next` is not null. The closing then finds nothing left to save.
- `EndedRole` gets `savedAt: string | null`: `team.worktree.head()` after that save, for a full memory only; null everywhere else, also in the `catch`. When this save fails, the closing tries again and NEEDS YOU says why, as today.
- `afterReport`, when there is no event: `role.savedAt === null ? {} : { isWorkSaved: true }`, so a later `temper stop` says "saved already" and not "there was none". The round stays open for `ask-user`, so the closing still adds `stopped` with the round.
- `memoryFullAgain` stays the stop for `ask-user`. Add a test: after `ask-user` with uncommitted files of an Engineer, the files are in temper's commit, and `Answer:` brings the same round on.
- Wherever `saveRole` or `role-phases.ts` asks whether a role was stopped for its memory, the test is `full !== null && full.did !== 'role-had-ended'`, and not `ended.stoppedByWatcher` alone.


## Task 4: corrections after the attack on its design

#### The questions, each with its course of events

**How each block is written**

| `did` | Written | In the same write |
|---|---|---|
| `split`, `fresh` | in `saveRole`, once the role was stopped and its files saved | the event in PROGRESS, the report and the STATUS line |
| `ask-user` | in `saveRole`; the closing Blocks after that | the report and the STATUS line; it has no event |
| `role-had-ended` | in `saveRole`, with its result | the role's own event, if it has one |
| `carry-on` | in `actOnFullMemory`, while the role works | a STATUS line; it has no event |

**Kaneo fails, or temper is killed**

| When | What happens |
|---|---|
| Kaneo is down in `saveRole` | `saving` is repeated from the same `story()`: one block. If a kill follows, the saved story has block and event, and the restart writes both |
| Kaneo takes the write and loses the reply | The next write reads the card and finds the comment by its first line: one block |
| Kaneo refuses for good in `saveRole` | As today: the card is Blocked, and the story keeps the block |
| Kaneo is down at a `carry-on` | The story keeps it, the role goes on, and the next poll's write brings it |
| Killed after the stop, before `saveRole` | No block and no event. The card says that the role was cut off, as in task 3 |
| Killed between the block and its result | The block is in the saved story, and is closed when that role finishes after the restart |
| The user deletes the comment | It is made again with all blocks |
| The user moves the card during the stop | The block is written, and its result stays open until the card goes on |

**How a result is found**

| The open block | Closed by | Result |
|---|---|---|
| `split` | the accepted report of the Tech lead with `split-into` for that task | `task 3 became tasks 3 and 4`; with 1: `task 3 stays as it is, as you decided` |
| `fresh` | the accepted, finished report of that role on that task | `the fresh Reviewer finished` |
| `carry-on`, `ask-user`, and a `split` whose event was lost | the same | `the Reviewer finished` |
| any of these | a newer block of the same role and task | `its memory was full again: see full: 3` |
| `role-had-ended` | at once | `the Reviewer finished`, `the Reviewer asked a question`, `the Reviewer got stuck`, or `the Reviewer ended without an accepted report` |

A crash, a refused report, a limit, a question, a stop or a restart leaves a block open. A second try or a session after the answer closes it.

**The estimate**

| A path in the plan | Counts as |
|---|---|
| A file in the commit that the Tech lead's report ended with | its size there |
| Missing, new, deleted, or the new name of a moved file | nothing |
| A folder, a symlink, a nested repo, a path outside the worktree | nothing |
| Binary or very large | its size, so the estimate is too high |

Nothing is read from disk, so no link is followed and no large file is loaded. A split task is estimated again with the new plan, as its files changed on the branch too.

#### 4. The corrected design

#### 4.1 `lib/team/core/memory-limit.ts`

```ts
export function percentOf(limit: number, tokens: number): number; // Math.round((tokens / limit) * 100)
```

#### 4.2 New `lib/team/core/ticket/full-memory.ts` (pure, no import from `comments.ts`)

```ts
export type FullMemory = {
  at: number;
  role: Role;
  task: TaskRef;
  tokens: number | null; // null: not known
  limit: number;
  saved: string | null; // the commit; null when temper saved nothing
  did: WhenFull | 'role-had-ended';
  result: string | null; // null: not known yet
};
export type Finished = Pick<FullMemory, 'role' | 'task'> & { split: { task: number; into: number } | null };

export function withFullMemory(before: readonly FullMemory[], newest: FullMemory): FullMemory[];
export function withResults(before: readonly FullMemory[], finished: Finished): FullMemory[];
export function resultAtEnd(role: Role, result: SessionResult): string;
export function fullMemoryText(one: FullMemory, number: number, time: string): string;
export function wasFullInWords(worker: string, did: 'carry-on' | 'role-had-ended'): string;
```
- `withFullMemory` closes the open blocks of the same role and task with `its memory was full again: see full: <n>`, and adds the newest. `n` is the newest one's number.
- `withResults` changes only blocks with `result: null`. First the split: `did` is `split`, `role` is `engineer` and `task` is `split.task`. Else the same role and task.
- `fullMemoryText`, always these seven lines:
```
full: 1
time: 2026-12-28 14:32 UTC
role: reviewer, task 2
size: 210000 tokens, limit 200000
saved: commit 4f1c2ab
temper did: started a fresh Reviewer that goes on from the saved work
result: the fresh Reviewer finished
```
- `role` is `${role}, ${taskText(task)}`. An unknown size is `size: unknown, limit 200000`. `saved` shows the first 7 characters, or `nothing`. An open result is `not known yet`.
- `temper did`:
  - `split`: `asked the Tech lead to split task 3`
  - `fresh`: `started a fresh Reviewer that goes on from the saved work`
  - `carry-on`: `let the Reviewer go on past the limit`
  - `ask-user`: `stopped the Reviewer, as only you can say how to go on`
  - `role-had-ended`: `nothing, as the role had ended`
- Names through `ROLE_NAMES` after "fresh", else through `partyInWords`. Three tasks: `task 3 became tasks 3, 4 and 5`.
- `wasFullInWords`: `The Reviewer (task 1) filled its memory, and goes on past the limit`, and `The Reviewer (task 1) had filled its memory when it ended`.

`Ruling:` a stop of the card is no result. The block says `not known yet` until the role has finished, also on a Blocked card. NEEDS YOU says why the card waits.
`Ruling:` the explanation is the user's text, without "Times are UTC."

#### 4.3 `ticket/story.ts`, `ticket/comments.ts`, `card-ticket.ts`

- `CardStory.fullMemory: FullMemory[]`, `[]` in `newStory`. A step gets `nearlyFull?: string`, with the comment that it is the session whose memory it warns of.
- `comments.ts`: `fullMemorySection`, last in `ticketComments`, only when there is a block. Title `🧠 **FULL MEMORY**`, explanation `What happened each time a role's memory filled up, and what temper did next.` One fenced passage for each block, `continued: continuedLine('Full memory <n>')`, and the time is `` `${dateAndTime(at)} UTC` ``.
- `card-ticket.ts`:
```ts
// A story from before temper had one of its parts has nothing in that part.
export function savedStory(options: Options, ticket: string): CardStory | null {
  const saved = readJson<Partial<CardStory> | null>(options, storyFile(options, ticket), null);
  return saved === null ? null : { ...newStory(options.now()), ...saved };
}
```
`Ruling:` this one default is allowed although the project keeps no compatibility with old data, as Review Focus 5 asks for this case. PROGRESS stays strict.

#### 4.4 New `lib/team/core/task-estimate.ts`

```ts
export function estimatedTokens(bytesOfFiles: number): number; // 45_000 + bytes / 4
export function estimateInWords(task: number, tokens: number, limit: number): string;
export function estimatesInWords(tasks: readonly PlanTask[], sizes: ReadonlyMap<string, number>, limit: number): string | null;
```
- One task: `Task 2: ~48k, 24%`. Over 100%: `Task 2: ~260k, 130%, more than one session holds`.
- All: one STATUS step, joined with `\n  - ` as in `take-up.ts`. First line: `Estimated size of each task, in percent of the limit of 200000 tokens`. Null without a task.

`Ruling:` binary and very large files count by their size. The estimate stops no work, and telling them apart costs a second git command.
`Ruling:` every unfinished task is listed, not only those that have not started.

#### 4.5 `card-types.ts`, `card-worktree.ts`

```ts
fileSizesAt(commit: string): Map<string, number>; // plain files only
```
`refuseUnsafe()`, then `git('ls-tree', '-r', '-l', '-z', commit)`, read with `/^100\d{3} blob \S+ +(\d+)\t(.+)$/s`. No path is given to git.

#### 4.6 New `lib/team/memory-on-card.ts`

```ts
type InSession = { at: number; worker: string; sessionId: string; context: ContextSize; limit: number };

export function nearlyFull({ steps }: CardStory, session: InSession): Pick<CardStory, 'steps'>;
export async function tellGoesOn(build: Build, round: Round, full: FullSession): Promise<void>;
export function memoryAtEnd(o: CycleOptions, role: EndedRole, story: CardStory): Pick<CardStory, 'steps' | 'fullMemory'>;
export function estimatesFor(work: RoleWork, team: OnTeam, plan: readonly PlanTask[] | undefined): string | null; // never throws
```
- `nearlyFull` gives the steps back unchanged when the peak is under `warnsAt(limit)`, when the session has compacted, or when a step has `nearlyFull: sessionId`. Else it adds: `The Engineer (task 2) has filled 62% of its memory: 124000 of 200000 tokens`.
- `tellGoesOn`: the block with `saved: null` and `result: null`, and the STATUS line at `full.at`, through `tryToWrite`. On a throw: `ticket.keepUnwritten()`.
- `memoryAtEnd`, in this order: `withResults` when `role.accepted !== null`, with `split: splitOf(step.note, handoff.fields)`; then `withFullMemory` when `role.full !== null`; the step `wasFullInWords` for `role-had-ended`; the step with `role.estimates`.
  - `did` is `ask-user` for `split` or `fresh` with `role.filled === null` (S4). `saved` is `role.savedAt`. `result` is `resultAtEnd(...)` for `role-had-ended`, else null.
- `estimatesFor`: null without a plan. The tasks of the new plan that are not in `finishedTasks({ plan, events })`, with the sizes at `HEAD`. An error is a note through `o.post`, and null.

#### 4.7 `role-steps.ts`, `role-phases.ts`

- `OnTeam.compactionsSeen: number`, from `build.seenMemory.compactions` in `endRole`.
- `EndedRole` gets `savedAt: string | null` and `estimates: string | null`.
- `settleEndedRole`:
  - What stops the role and what it leads to is decided as in 4.6 of task 3, from `team.full`. Only the `full` that is put in the returned role becomes `fullAtEnd(team, ended)`: as in task 3 when `team.full` is there; else, when `ended.context.compactions.length > team.compactionsSeen`, `{ at: ended.endedAt, tokens: <of the newest>, did: 'role-had-ended' }`; else null.
  - `saveUnfinishedWork` runs for a question and for every role that was stopped for a full memory, also with `ask-user`. `savedAt` is `head()` after it, for a full memory only. It is null in the `catch`.
  - `estimates: estimatesFor(...)` where the report is accepted. Null elsewhere.
- Wherever `saveRole` or `role-phases.ts` asks whether the role was stopped for its memory, the test is `full !== null && full.did !== 'role-had-ended'`, and not `ended.stoppedByWatcher` alone (S3).
- `saveRole`:
```ts
const before = ticket.story();
const warned = { ...before, ...nearlyFull(before, { at: ended.endedAt, ... }) };
const changes = roleEnded(warned, { ... });
await ticket.write({ ...changes, ...memoryAtEnd(o, role, { ...warned, ...changes }), ...place });
```
- `lookAtRole`: its last `tryToWrite` also gets `...nearlyFull(ticket.story(), { at: o.now(), worker, sessionId, context: now.context, limit })`. There is no write of its own, and no state in the build.
- `actOnFullMemory`, for `carry-on`: `await tellGoesOn(build, round, memory.full)` before it returns `seenMemory`.
- `afterReport`: without an event, `role.savedAt === null ? {} : { isWorkSaved: true }`.

`Ruling:` the time of a warning is when temper could write it. While Kaneo is down it moves on.

#### 4.8 Order of steps

1. `memory-limit.ts`, `core/ticket/full-memory.ts`, `core/task-estimate.ts`, with their tests.
2. `story.ts`, `comments.ts`, `card-ticket.ts`.
3. `card-types.ts`, `card-worktree.ts`.
4. `memory-on-card.ts`, `role-steps.ts`, `role-phases.ts`, then the watcher tests.

#### 4.9 Tests, each seen failing

New `team-full-memory-part.test.ts`
1. The two blocks of grill decision 3, exactly, built through `withFullMemory` and `withResults`, in one comment with heading and explanation.
2. An unknown size, nothing saved, the whole card, an open result, and all five texts of `temper did`.
3. `withResults`: each row of the table of results; another role or another task changes nothing; a closed block stays; into 1 and into 3.
4. A newer block of the same role and task closes the older one and names its number; one of another role doesn't.
5. `resultAtEnd` for each kind of end.
6. 60 blocks go on in part 2, and a new block changes no older part. A result that is filled in changes the number of no block.
7. A secret in a result is redacted before the text is cut: through `redactedStory`, with room that cuts inside it.

New `team-task-estimate.test.ts`: no file is 45,000; `~48k, 24%`; a file that isn't there; over 100%; a limit of 100,000; no task gives null.
`team-memory-limit.test.ts`: `percentOf`.
`team-ticket-comments.test.ts`: no FULL MEMORY without a block, and it is the last part.
`team-card-worktree.test.mjs`: `fileSizesAt` with a plain file, a name with a space, a symlink out of the worktree, a folder, a deleted file and a file changed only on disk.

`watch-upkeep.test.mjs`, Review Focus 5, with a saved story that lacks `fullMemory` and `investigations`:
8. The pull request is merged: STATUS says so.
9. CI fails: the card goes back to the team, and STATUS says so. One more with `heldCard`: the fix starts and isn't Blocked.

`watch-full-memory.test.mjs`, whole watcher, added to the cases of task 3:
10. The split: one block, `saved` is temper's commit, and the result comes with the Tech lead's report.
11. A fresh Reviewer that crashes once and then finishes: open after the crash, closed after the second try.
12. `carry-on` with Kaneo down for three polls: one block and one STATUS line once it is back. The quiet look still works meanwhile.
13. `ask-user`: the block names the commit with the unfinished files. After `Answer:` and a finished role, it is closed.
14. temper is killed after the block of `fresh` is on the card: after the restart and the finished role, the same block has its result, and there is one block.
15. Kaneo takes the write of the block and loses the reply: one block.
16. A role compacts and ends before the next poll: a block with `role-had-ended`. The same with a crash: it still gets its second try.
17. Saving the files fails at a `split`: the block doesn't say that the Tech lead was asked.
18. A session passes 60% and is polled five times: one warning. The number of Kaneo writes at the later polls is zero.
19. 60% while Kaneo is down until the role has ended: one warning, before the line about its end.
20. From 50% to full in one step: no warning.
21. An accepted plan lists each task. After the split, the list has the split task and the new ones, and no finished one.
22. Reading the sizes fails: the card goes on, without a list.

For 18 to 20 the fake's `{prompt: tokens}` is there already.
Files to run in full before the commit: the ones above, and `team-saved-looks.test.mjs`, as it shares `saveRole` and the story.

#### 4.10 Later tasks

Nothing stands in the way of tasks 5 to 9. For task 9: numbers and `see full: <n>` are those of one ticket's story, and each change is a pure function of that story. The Tech lead's own step is on the whole card, so its split must close the block on the ticket of the task that was split, and not on the parent.


## Task 5: what task 2 leaves for it

- A report on a full task has no `points` and no `split`, so it can't split the card.
- The Tech lead's brief needs a short section on the note about a full memory.
- `split-into: 1` leaves the task whole and is only accepted with a word of the user. The brief's section on a full memory must say so, and that the user is asked first.

## Task 9: what task 4 leaves for it

- All blocks are `CardStory.fullMemory`. `withFullMemory` and `withResults` are pure, and the numbers in `see full: <n>` are those of one ticket's story.
- `memoryAtEnd` closes the block of a split from the Tech lead's own step, which is on the whole card. The block is on the ticket of the task that was split: call `withResults` with that ticket's story.
- `tellGoesOn` and `nearlyFull` write to `build.ticket`, and `estimatesFor` lists every unfinished task of the newest plan.
