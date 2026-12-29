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

## Task 5: corrections after the attack on its design

They win over the text of task 5 in plan.md.

#### 2. Serious findings

**S1. A split can be lost at a restart, and half of the card is then never built.** `withNewestCodeReviewed` (`walk-the-chain.ts`) drops all events after the newest round of an Engineer that built something. The plan on the branch is kept on purpose (test "a plan and a design that a dropped answer changed are kept").
Course: the Reviewer of task 2 asks the Tech lead, who answers with a split. temper is restarted, the Reviewer's report can't be read, and there is code since then. The split is dropped, its plan stays, and that plan has only the first piece. **Proven in the copy:** the order is then `reviewer 2 r1, tech-writer card r1, merge-base, qa card r1 ...`, and the second piece is never planned.
Correction: reports that plan a piece are kept, as `round` events after the last build. With it the same script gives `reviewer 2 r1, tech-lead card r3, engineer 3 r1 ...`.

**S2. An edit of the parent's criteria Blocks a split card for nothing** (Review Focus 4). `provenBranch` reads the criteria before the walk, and gives up when they can't be read. The user takes C2 out and does not number the rest again; temper restarts; "temper cannot read what to build". An edit that can be read is wrong too: QA would be asked for the new list.
Correction: read them after the walk, and only for a card that is not split. A split card takes `criteriaThatCount(progress)`.

**S3. The only right plan would be refused after a half-way split.** Task 1 is finished and covers C1 and C2. Task 3, not started, covers C2 as well. So C2 is not finished and goes in the second piece. Task 1 must stay as it is, so the plan of the first piece names C2, which is in no piece planned so far. If names are checked against the pieces so far, that plan is refused twice and the card is Blocked. If only coverage by any task is checked, the opposite happens later: the plan of the second piece passes without a task for C2.
Correction: names are checked against every criterion that counts. Coverage is checked for each piece, by tasks that were not finished before the split.

**S4. A piece that is done would go back to being built, and a fix would move a piece.** With pieces told apart by criteria alone, a task that a decision adds after the Check, for C1, belongs to the first piece. That piece is then unfinished again, and task 7 would take its sub-ticket out of Done.
Correction: a piece ends at the event where the next piece was planned or the docs began. A task that starts after that is the parent's, whatever its criteria.

**S5. The split's numbers of `split-into` go to other tasks.** `tasksFromSplits` keeps numbers. After a full memory on task 2 (tasks 2, 3 and 4 come from it), a card split gives a new plan where task 3 is something else. That Engineer reads "a session's memory was full before on this task", may leave out its failing test, and at its first full memory the user is asked in place of a split. This was minor 6, rare; with card splits it is the normal case.
Correction: at the card's split, the numbers of tasks that have not started are dropped. In the other order nothing is needed, as pieces hold no task numbers.

**S6. Refusing a second split by `splitProblem` alone tells the Tech lead the wrong thing first.** After a split the start message would still say "split, required when points is 8 or 13". The Tech lead that sizes a piece at 8 must then give a split, which is refused, and with the second try the card is Blocked for a refused report, not with `tooManyPoints` as story 37 asks.
Correction: `keys()` has no `split` on a card that is split already, and `points: 8` stands alone there. It knows this from the `card-split` note, or from the note `plan-piece`.

**S7. After "build it as it is", the card would be Blocked for ever.** Once a piece is over 5 points the user is asked. If they say that it goes on as it is, the Tech lead can only give 8 again, which stops again. Task 3 had the same with `split-into: 1`.
Correction: one sentence in the rules: then plan it and give 5 points.

**S8. The brief has no room.** It has 499 of 500 words, and needs the split, the next piece and the full memory. As written in the plan, `team-briefs` goes red.
Correction: the rules of a split move to the rules block, where story 27 wants them. The new brief in 4B has exactly 500 words and no prose problem, by the repo's own functions.

**S9. `ticket: string` in the note can't be made in task 5.** There is no sub-ticket before task 6, and `turnAfter` works out steps ahead of `split-made` later too.
Correction: `ticket: string | null`. The line shows the ticket only when there is one.

#### 4. The corrected design

**The seam.** 5a has the pure half: which pieces, which is next, the checks, the notes, the walk. Nothing in production can reach it, because a report with `split:` still Blocks the card. 5b changes what the Tech lead may report and calls 5a. Each part passes by itself: 5a changes no key, rule, brief or prompt.

**Rulings that the user could overrule**
- `Ruling:` a piece is "being built" from the moment its plan is accepted. The plan says from its first task, which starts seconds later.
- `Ruling:` a card that is split already gets a standing note `Split card:` for the Tech lead, the Tech writer, QA and the Check. It lists the pieces and the criteria that count. The start message lists the criteria too.
- `Ruling:` over 5 points after the split, the user may let the piece go on as it is. The Tech lead then writes 5.
- `Ruling:` a task whose criteria are all from finished work, added while a piece is built, is allowed and belongs to the parent.
- `Ruling:` tasks added once the docs have begun are not checked for their piece.

#### 4A. Part 5a: work out the pieces

Files: new `core/decisions/pieces.ts`, `core/decisions/split-checks.ts`; changed `core/split.ts`, `core/types.ts`, `core/note.ts`, `core/retry-note.ts`, `core/roles/tech-lead.ts` (one export), `core/decisions/history.ts`, `step-notes.ts`, `next-step.ts`, `when-full.ts`, `walk-the-chain.ts`, `stops.ts` (one import), `scripts/eval-shapes.ts`. Paths are in `lib/team/`.

##### 4A.1 `core/decisions/pieces.ts`

```ts
import { itemsOf } from '../handoff-lines.ts';
import type { PlanTask } from '../plan.ts';
import { ANSWER } from '../roles/answer.ts';
import { SPLIT } from '../roles/tech-lead.ts';
import { readSplit, type SplitPiece } from '../split.ts';
import type { CardSplitNote, DoneHandoff, Role, TaskRef } from '../types.ts';
import { finishedTasks, startedTasks, type CardEvent, type Progress } from './history.ts';

// `at` is the place of the report that split the card in its events.
export type CardSplit = { at: number; pieces: readonly SplitPiece[] };
export type Piece = SplitPiece & { ticket: string | null; state: 'waiting' | 'being-built' | 'done' };
export type ToldOfSplit = Pick<CardSplitNote, 'pieces' | 'criteria'>;

type Events = readonly CardEvent[];

export function splitIn(events: Events): CardSplit | null {
  for (const [at, event] of events.entries()) {
    if (event.kind !== 'round' && event.kind !== 'answered') continue;
    const pieces = piecesIn(event.handoff);
    if (pieces !== null) return { at, pieces };
  }
  return null;
}

export function piecesIn({ role, fields }: DoneHandoff): SplitPiece[] | null {
  if (role !== 'tech-lead' || fields[SPLIT.key] === undefined) return null;
  const pieces = readSplit(itemsOf(fields[SPLIT.key]));
  return 'refused' in pieces ? null : pieces;
}

// Splits the card, or plans its next piece.
export function plansPiece(handoff: DoneHandoff): boolean {
  return piecesIn(handoff) !== null || isPlanOfItsOwn(handoff);
}

export function piecesOf(progress: Progress): readonly Piece[] | null {
  const split = splitIn(progress.events);
  if (split === null) return null;
  return split.pieces.map((piece, index) => ({ ...piece, ticket: null, state: stateOf(progress, split, index) }));
}

export function pieceOfTask(progress: Progress, task: TaskRef): Piece | null {
  const split = splitIn(progress.events);
  if (split === null) return null;
  const index = split.pieces.findIndex((_, one) => tasksOf(progress, split, one).some(({ n }) => n === task));
  return piecesOf(progress)?.[index] ?? null;
}

export function pieceToPlan(progress: Progress): Piece | null {
  const pieces = piecesOf(progress) ?? [];
  if (pieces.some(({ state }) => state === 'being-built')) return null;
  return pieces.find(({ state }) => state === 'waiting') ?? null;
}

// The split's own report plans the first.
export function plannedPieces(events: Events, { at }: CardSplit): number {
  return 1 + laterPlans(events, at).length;
}

// Those of the split and of the work before it, or those on the card when it is not split.
export function criteriaThatCount({ plan, events }: Progress, onCard: readonly string[]): string[] {
  const split = splitIn(events);
  if (split === null) return [...onCard];
  const before = startedTasks({ plan, events: events.slice(0, split.at) });
  const all = [...before, ...split.pieces].flatMap(({ criteria }) => criteria);
  return [...new Set(all)].sort((one, other) => numberOf(one) - numberOf(other));
}

export function cardSplitIn(progress: Progress): ToldOfSplit | null {
  const pieces = piecesOf(progress);
  if (pieces === null) return null;
  return {
    pieces: pieces.map(({ name, criteria, ticket }) => ({ name, criteria, ticket })),
    criteria: criteriaThatCount(progress, []),
  };
}

export function hasDocsStarted(events: Events): boolean {
  return docsAt(events) !== null;
}

const numberOf = (criterion: string): number => Number(criterion.slice(1));

function stateOf(progress: Progress, split: CardSplit, index: number): Piece['state'] {
  const { events } = progress;
  if (index >= plannedPieces(events, split)) return 'waiting';
  if (endOf(events, split, index) !== null) return 'done';
  const finished = new Set(finishedTasks(progress).map(({ n }) => n));
  return tasksOf(progress, split, index).every(({ n }) => finished.has(n)) ? 'done' : 'being-built';
}

// A task that starts after the piece was done is the card's own, whatever its criteria are.
function tasksOf({ plan, events }: Progress, split: CardSplit, index: number): PlanTask[] {
  if (index >= plannedPieces(events, split)) return [];
  const end = endOf(events, split, index);
  const tasks = end === null ? (plan ?? []) : startedTasks({ plan, events: events.slice(0, end) });
  const before = new Set(finishedTasks({ plan, events: events.slice(0, split.at) }).map(({ n }) => n));
  return tasks.filter(({ n, criteria }) => !before.has(n) && isWithin(criteria, split.pieces[index]));
}

export function isWithin(criteria: readonly string[], piece: SplitPiece): boolean {
  return criteria.every((id) => piece.criteria.includes(id));
}

// Where the next piece was planned, or the docs began, as temper does both only once every task is finished.
function endOf(events: Events, { at }: CardSplit, index: number): number | null {
  return laterPlans(events, at)[index] ?? docsAt(events);
}

function laterPlans(events: Events, splitAt: number): number[] {
  return events.flatMap((event, at) =>
    at > splitAt && event.kind === 'round' && isPlanOfItsOwn(event.handoff) ? [at] : [],
  );
}

// Never a decision or an answer that changes the plan.
function isPlanOfItsOwn({ role, fields }: DoneHandoff): boolean {
  return role === 'tech-lead' && fields.plan !== undefined && fields[ANSWER.key] === undefined;
}

function docsAt(events: Events): number | null {
  const at = events.findIndex((event) => roleOf(event) === 'tech-writer');
  return at === -1 ? null : at;
}

function roleOf(event: CardEvent): Role | null {
  if ('handoff' in event) return event.handoff.role;
  return event.kind === 'memory-full' ? event.worker.role : null;
}
```

##### 4A.2 `core/decisions/split-checks.ts`

```ts
import type { PlanTask } from '../plan.ts';
import { MOST_POINTS, type SplitPiece } from '../split.ts';
import { finishedTasks, startedTasks, type Progress } from './history.ts';
import { hasDocsStarted, isWithin, type CardSplit } from './pieces.ts';

type Before = { criteria: readonly string[]; progress: Progress };
type PlannedPieces = { split: CardSplit; planned: number; progress: Progress };

// `criteria` are those on the card, and `progress` is from before the split.
export function splitProblem(pieces: readonly SplitPiece[], before: Before): string | null {
  return sizeProblem(pieces) ?? criteriaProblem(pieces, before) ?? startedTaskProblem(pieces, before);
}

function sizeProblem(pieces: readonly SplitPiece[]): string | null {
  if (pieces.length < 2) return 'split: a card is split into two pieces or more';
  const big = pieces.find(({ points }) => points > MOST_POINTS);
  return big === undefined
    ? null
    : `split: the piece ${big.name} has ${big.points} points, and a piece has ${MOST_POINTS} at most`;
}

function criteriaProblem(pieces: readonly SplitPiece[], { criteria, progress }: Before): string | null {
  const inPieces = pieces.flatMap((piece) => piece.criteria);
  const twice = inPieces.find((id, index) => inPieces.indexOf(id) !== index);
  if (twice !== undefined) return `split: ${twice} is there twice, and each criterion is in one piece`;
  const unknown = inPieces.find((id) => !criteria.includes(id));
  if (unknown !== undefined) return `split: ${unknown} is not a criterion on the card`;
  const finished = finishedCriteria(progress);
  const again = inPieces.find((id) => finished.has(id));
  if (again !== undefined) return `split: ${again} is finished already, so it goes in no piece`;
  const left = criteria.filter((id) => !finished.has(id) && !inPieces.includes(id));
  return left.length === 0 ? null : `split: ${left.join(', ')} is not finished and in no piece`;
}

// Finished once every task that covers it is.
function finishedCriteria(progress: Progress): Set<string> {
  const finished = finishedTasks(progress);
  const open = new Set((progress.plan ?? []).filter((task) => !finished.includes(task)).flatMap(criteriaOfTask));
  return new Set(finished.flatMap(criteriaOfTask).filter((id) => !open.has(id)));
}

const criteriaOfTask = ({ criteria }: PlanTask): string[] => criteria;

function startedTaskProblem([first]: readonly SplitPiece[], { criteria, progress }: Before): string | null {
  const finished = finishedTasks(progress);
  for (const task of startedTasks(progress).filter((one) => !finished.includes(one))) {
    const outside = task.criteria.filter((id) => criteria.includes(id) && !first.criteria.includes(id));
    if (outside.length > 0) {
      return `split: task ${task.n} has been started, so the first piece must have ${outside.join(', ')} too`;
    }
  }
  return null;
}

export function pieceTasksProblem(after: readonly PlanTask[], { split, planned, progress }: PlannedPieces): string | null {
  const { plan, events } = progress;
  const soFar = split.pieces.slice(0, planned);
  const numbersOf = (tasks: readonly PlanTask[]) => new Set(tasks.map(({ n }) => n));
  const finished = numbersOf(finishedTasks(progress));
  const before = numbersOf(finishedTasks({ plan, events: events.slice(0, split.at) }));
  const isInOnePiece = ({ criteria }: PlanTask) =>
    soFar.some((piece) => isWithin(criteria, piece)) || !criteria.some((id) => isInPiece(id, split));
  const mixed = hasDocsStarted(events) ? undefined : after.find((task) => !finished.has(task.n) && !isInOnePiece(task));
  if (mixed !== undefined) {
    return `task ${mixed.n}: its criteria ${mixed.criteria.join(', ')} must all be of one piece that is planned by now`;
  }
  for (const piece of soFar) {
    const covered = after.filter((task) => !before.has(task.n) && isWithin(task.criteria, piece)).flatMap(criteriaOfTask);
    const left = piece.criteria.filter((id) => !covered.includes(id));
    if (left.length > 0) return `no task of the piece ${piece.name} covers ${left.join(', ')}`;
  }
  return null;
}

function isInPiece(id: string, { pieces }: CardSplit): boolean {
  return pieces.some(({ criteria }) => criteria.includes(id));
}
```

Also in this file, for 5b (not in the copy):

```ts
// Null when the card is not split. A report with a split plans the first piece.
export function piecesPlannedBy(handoff: DoneHandoff, note: Note | null, progress: Progress): PlannedPieces | null {
  const made = piecesIn(handoff);
  if (made !== null) return { split: { at: progress.events.length, pieces: made }, planned: 1, progress };
  const split = splitIn(progress.events);
  if (split === null) return null;
  const planned = plannedPieces(progress.events, split) + (note?.reason === 'plan-piece' ? 1 : 0);
  return { split, planned, progress };
}
```

##### 4A.3 The changes in files that exist

This is the diff of the copy. Run prettier over it. `split.ts` gets `MOST_POINTS`, and `stops.ts` imports it in place of its own.

```diff
--- a/scripts/eval-shapes.ts
+++ b/scripts/eval-shapes.ts
@@ -86,2 +86,3 @@
   'memory-full': { task: isWholeAboveZero, tokens: isSizeOrNull, commits: isTextOrNull },
+  'plan-piece': { name: isText, criteria: isFilledTextList, ticket: isTextOrNull },
 };
@@ -103,2 +104,8 @@
   'task-split': {},
+  'card-split': {
+    pieces: (value) =>
+      Array.isArray(value) &&
+      value.every((piece) => hasFields(piece, { name: isText, criteria: isFilledTextList, ticket: isTextOrNull })),
+    criteria: isFilledTextList,
+  },
 };
--- a/lib/team/core/retry-note.ts
+++ b/lib/team/core/retry-note.ts
@@ -2,5 +2,5 @@
 import { QUESTION } from './handoff-lines.ts';
-import { valueOrListLines } from './line-format.ts';
+import { listLines, valueOrListLines } from './line-format.ts';
 import { headerLines } from './parties.ts';
-import type { Answered, FailedTryNote, MemoryFullNote, RetryNote, TaskSplitNote } from './types.ts';
+import type { Answered, CardSplitNote, FailedTryNote, MemoryFullNote, PieceOfCard, RetryNote, TaskSplitNote } from './types.ts';
 
@@ -15,2 +15,3 @@
 const DO_THE_SAME_JOB = 'what to do: your job as it was. The last session never ran, so it left no work.';
+const WHICH_CRITERIA_COUNT = 'what to know: these criteria count, whatever the card lists since then.';
 const NO_ANSWER = 'none: the card was moved to Ready without one. Decide it yourself if you can, or ask again.';
@@ -58,2 +59,4 @@
       return taskSplitText(note);
+    case 'card-split':
+      return cardSplitText(note);
   }
@@ -79,2 +82,17 @@
 
+export function pieceInWords({ name, criteria, ticket }: PieceOfCard): string {
+  return `${oneLine(name)}${ticket === null ? '' : ` (${ticket})`} — ${criteria.join(', ')}`;
+}
+
+function cardSplitText(note: CardSplitNote): string {
+  return [
+    'Split card:',
+    ...headerLines({ ...note, from: 'watcher' }),
+    whyLine('the card was too big, so its pieces are built one after another on this branch'),
+    ...listLines('pieces', note.pieces.map(pieceInWords)),
+    `criteria: ${note.criteria.join(', ')}`,
+    WHICH_CRITERIA_COUNT,
+  ].join('\n');
+}
+
 function failedTryLines(title: string, note: FailedTryNote): string[] {
--- a/lib/team/core/note.ts
+++ b/lib/team/core/note.ts
@@ -5,3 +5,3 @@
 import { headerLines, taskText } from './parties.ts';
-import { fullMemoryLines, isOnSplitTask, retryNoteText } from './retry-note.ts';
+import { fullMemoryLines, isOnSplitTask, pieceInWords, retryNoteText } from './retry-note.ts';
 import type { Finding, Note, Questions, RequestedChange, RetryNote, RoleContext } from './types.ts';
@@ -30,2 +30,3 @@
   'memory-full': 'Memory full:',
+  'plan-piece': 'Plan the next piece:',
 };
@@ -103,2 +104,4 @@
       return fullMemoryLines(note);
+    case 'plan-piece':
+      return [`piece: ${pieceInWords(note)}`];
     case 'qa-level':
--- a/lib/team/core/split.ts
+++ b/lib/team/core/split.ts
@@ -3,2 +3,4 @@
 
+export const MOST_POINTS = 5; // of a card or a piece
+
 export type SplitPiece = { points: number; name: string; criteria: string[] };
--- a/lib/team/core/types.ts
+++ b/lib/team/core/types.ts
@@ -40,2 +40,3 @@
 export type Questions = [string, ...string[]];
+export type Criteria = readonly [string, ...string[]];
 export type Note = NoteHeader &
@@ -67,2 +68,4 @@
     | { reason: 'memory-full'; task: number; tokens: number | null; commits: ReviewRange | null }
+    // The Tech lead plans the next piece of a split card.
+    | { reason: 'plan-piece'; name: string; criteria: Criteria; ticket: string | null }
   );
@@ -161,3 +164,12 @@
 export type TaskSplitNote = { reason: 'task-split'; to: Role; about: About };
-export type RetryNote = FailedTryNote | Decision | Answered | MemoryFullNote | TaskSplitNote;
+export type PieceOfCard = { name: string; criteria: readonly string[]; ticket: string | null };
+// `criteria` are all that count, whatever the card says since it was split.
+export type CardSplitNote = {
+  reason: 'card-split';
+  to: Role;
+  about: About;
+  pieces: readonly PieceOfCard[];
+  criteria: readonly string[];
+};
+export type RetryNote = FailedTryNote | Decision | Answered | MemoryFullNote | TaskSplitNote | CardSplitNote;
 export type Answered = {
--- a/lib/team/core/roles/tech-lead.ts
+++ b/lib/team/core/roles/tech-lead.ts
@@ -23,2 +23,4 @@
 
+export const SPLIT: KeyRule = { key: 'split', shape: 'list', required: TOO_BIG, itemFormat: SPLIT_PIECE };
+
 const KEYS: readonly KeyRule[] = [
@@ -27,3 +29,3 @@
   { key: 'tasks', shape: 'value', required: PLANNED, valueFormat: COUNT },
-  { key: 'split', shape: 'list', required: TOO_BIG, itemFormat: SPLIT_PIECE },
+  SPLIT,
 ];
--- a/lib/team/core/decisions/history.ts
+++ b/lib/team/core/decisions/history.ts
@@ -178,3 +178,7 @@
 export function startedTasks({ plan, events }: Progress): PlanTask[] {
-  return (plan ?? []).filter(({ n }) => lastRound(events, 'engineer', n) !== null || hasEngineerPaused(events, n));
+  return (plan ?? []).filter(({ n }) => isStarted(events, n));
+}
+
+export function isStarted(events: readonly CardEvent[], task: number): boolean {
+  return lastRound(events, 'engineer', task) !== null || hasEngineerPaused(events, task);
 }
--- a/lib/team/core/decisions/walk-the-chain.ts
+++ b/lib/team/core/decisions/walk-the-chain.ts
@@ -18,2 +18,3 @@
 import { nextStep, type RoleStep, type Step } from './next-step.ts';
+import { plansPiece } from './pieces.ts';
 import { rolesThatWait, withoutOpenLook, wordOfUser } from './questions.ts';
@@ -399,4 +400,13 @@
   const commented = events.slice(builtAt + 1).filter((event) => event.kind === 'commented');
-  const kept = [...events.slice(0, builtAt), { ...built, endCommit: tip }, ...commented, ...commentedLater];
+  const plans = events.slice(builtAt + 1).flatMap(planForPieces);
+  const kept = [...events.slice(0, builtAt), { ...built, endCommit: tip }, ...plans, ...commented, ...commentedLater];
   return { ...proven, events: kept, provenUpTo: tip };
+}
+
+// The branch keeps the plan, so the card must stay split as that plan has it. A round, as the question before an answer
+// is gone.
+function planForPieces(event: CardEvent): CardEvent[] {
+  return (event.kind === 'round' || event.kind === 'answered') && plansPiece(event.handoff)
+    ? [{ ...event, kind: 'round' }]
+    : [];
 }
--- a/lib/team/core/decisions/step-notes.ts
+++ b/lib/team/core/decisions/step-notes.ts
@@ -15,2 +15,3 @@
   NoteHeader,
+  PieceOfCard,
   PrComment,
@@ -63,2 +64,7 @@
 
+export function planPieceNote({ name, criteria, ticket }: PieceOfCard, round: number): Note {
+  const header: NoteHeader = { from: 'watcher', to: 'tech-lead', about: workOf('card', round) };
+  return { ...header, reason: 'plan-piece', name, criteria: atLeastOne(criteria), ticket };
+}
+
 export function decisionNeededNote(streak: Streak, decider: Role, fixer: Fixer): Note {
--- a/lib/team/core/decisions/next-step.ts
+++ b/lib/team/core/decisions/next-step.ts
@@ -33,2 +33,3 @@
 import { cardFixModel, engineerModel, reviewerModel, roleModel, strongestModel, type CardRole } from './models.ts';
+import { cardSplitIn, pieceToPlan, type ToldOfSplit } from './pieces.ts';
 import { answersFor, questionNote, talkIn, type Expert, type Open, type OpenQuestion } from './questions.ts';
@@ -41,2 +42,3 @@
   engineerNote,
+  planPieceNote,
   ownFindingsNote,
@@ -61,2 +63,3 @@
   isFromSplit: boolean; // of a task that was split as a memory was full
+  cardSplit: ToldOfSplit | null; // null: the card is not split
   soFar: RoundSoFar | null; // null: the round starts with this step
@@ -90,3 +93,3 @@
 const NO_NOTE: NoteForRound = () => null;
-const FIRST_SESSION = { decision: null, reviewed: null, answers: [], isFromSplit: false, soFar: null };
+const FIRST_SESSION = { decision: null, reviewed: null, answers: [], isFromSplit: false, cardSplit: null, soFar: null };
 
@@ -103,3 +106,4 @@
   const answers = answersFor(step, talk);
-  return { ...step, model, reason, answers, isFromSplit: isFromSplit(events, step.task), soFar };
+  const cardSplit = cardSplitIn({ plan, events });
+  return { ...step, model, reason, answers, isFromSplit: isFromSplit(events, step.task), cardSplit, soFar };
 }
@@ -117,2 +121,3 @@
     taskStep(plan, events) ??
+    pieceStep({ plan, events }) ??
     changesStep(plan, events) ??
@@ -130,3 +135,3 @@
   if (step.kind === 'land' || isForUser(step)) return null;
-  if (step.kind === 'run' && step.role === 'tech-lead' && plan === null) return null;
+  if (step.kind === 'run' && step.role === 'tech-lead' && (plan === null || step.note?.reason === 'plan-piece')) return null;
   return nextStep({ plan, events: [...events, passed(step)] });
@@ -190,2 +195,7 @@
   return null;
+}
+
+function pieceStep(progress: Progress): Step | null {
+  const piece = pieceToPlan(progress);
+  return piece === null ? null : cardStep(progress.events, 'tech-lead', (round) => planPieceNote(piece, round));
 }
--- a/lib/team/core/decisions/when-full.ts
+++ b/lib/team/core/decisions/when-full.ts
@@ -2,3 +2,4 @@
 import type { TaskRef } from '../types.ts';
-import type { CardEvent, MemoryFull, Worker } from './history.ts';
+import { isStarted, type CardEvent, type MemoryFull, type Worker } from './history.ts';
+import { splitIn } from './pieces.ts';
 
@@ -40,3 +41,5 @@
   let toSplit: TaskRef | null = null;
-  for (const event of events) {
+  const splitAt = splitIn(events)?.at;
+  for (const [at, event] of events.entries()) {
+    if (at === splitAt) fromSplits = fromSplits.filter((task) => isStarted(events.slice(0, at), task));
     if (event.kind === 'memory-full' && event.next === 'split') toSplit = event.worker.task;
```

##### 4A.4 What the walk does

- **A split in the first plan:** the event is `round`. Next is `engineer 1 r1`, with the tasks of the first piece.
- **In an answer:** the event is `answered`. The role that asked goes on in its round.
- **In a decision:** the event is `round`, and the fix goes on.
- **All tasks of the plan finished, a piece not planned:** `tech-lead card r<n>` with the note `plan-piece`. After the last piece: docs, QA, Check, landing, once.
- **Between task 5 and task 6:** nothing else. There is no sub-ticket and no step for one. `Piece.ticket` is null, and the card is built piece by piece on its branch into one pull request. So the branch works after task 5 alone.

The order for two pieces with three tasks, from the copy: `architect card r1, tech-lead card r1, engineer 1 r1, reviewer 1 r1, engineer 2 r1, reviewer 2 r1, tech-lead card r2, engineer 3 r1, reviewer 3 r1, tech-writer card r1, merge-base, qa card r1, clear-scratch, check card r1, land`.

##### 4A.5 Order of steps
1. `split.ts`, `tech-lead.ts` (`SPLIT`), `stops.ts`, `types.ts`, `note.ts`, `retry-note.ts`, `eval-shapes.ts`.
2. `history.ts` (`isStarted`), `pieces.ts`, `split-checks.ts`.
3. `step-notes.ts`, `next-step.ts`, `when-full.ts`, `walk-the-chain.ts`.
4. Test helpers: `follow-card.ts`, `fieldsOf` gives `{ plan: 'plan.md' }` for a `plan-piece` note. `going-on.ts`, `assertGoesOnFrom` also compares `piecesOf` before and after the walk, so that every history in every test proves it.
5. Commit `feat(TEMPER-127): work out the pieces of a split card`.

##### 4A.6 Tests, each seen failing
`team-split-checks` (new)
- a right split; fewer than two pieces; a piece of 8 points; a criterion in two pieces, and twice in one; one that is not on the card; one that is finished; one left out; a started task with a criterion outside the first piece, and the same when that criterion is no longer on the card (allowed).
- S3: a criterion shared by a finished task and one that has not started counts as not finished. The plan of the first piece is right with task 1 as it was. The plan of the second piece is refused without a task of its own for that criterion.
- a task for a piece that is not planned yet; a task over two pieces; a task for finished work only (allowed); a mixed task after the docs began (allowed).
- `piecesPlannedBy` for a split, for `plan-piece`, for a changed plan in an answer, and for a card that is not split.

`team-pieces` (new)
- the state of each piece after every step from the first plan to landing.
- the task of each piece; a finished task from before the split has none; the whole card has none.
- S4: a task added by a decision after the Check has no piece, and both pieces stay done; the same for a task for the first piece that is added while the second is built.
- a decision or an answer that changes the plan doesn't count as the plan of the next piece.
- `pieceToPlan` is null while a piece is built, after the last one, and on a card that is not split.
- `criteriaThatCount`: with the finished ones, in order, C10 after C9, and not those on the card.
- `split-into` within a piece after the card's split: the new tasks are in that piece.
- a split in a report that can't be read as one gives no split, and doesn't throw.

`team-next-step`
- the exact order above; the exact `plan-piece` note; `cardSplit` on the steps of a split card, and null on another.
- a split in an answer: the Engineer goes on in the same round from the same start commit.
- "next" on the card while the last task is reviewed is the Tech lead.

`team-walk-the-chain`
- each history above through `assertGoesOnTheSame`.
- S1, with the course of events above: the Reviewer is next, and the second piece is still planned.
- without PROGRESS: a split card is found again from its reports.

`team-when-full`: S5, a split of the card after `split-into`, with the later task not started and started; and `split-into` after the card's split.
`team-note`: the exact text of both notes, with and without tickets.

#### 4B. Part 5b: let the Tech lead split

Files: `core/roles/tech-lead.ts`, `core/note.ts`, `core/rules-beyond-keys.ts`, `core/plan.ts`, `core/decisions/stops.ts`, `round.ts`, `order-role.ts`, `proven-branch.ts`, `briefs/tech-lead.md`, the comment in `core/card-files.ts:6`, six prompts of evals.

##### 4B.1 `core/note.ts`, `core/roles/tech-lead.ts`

```ts
// note.ts, beside mayHaveOldTests
export function isOnSplitCard({ note, retryNotes }: Pick<RoleContext, 'note' | 'retryNotes'>): boolean {
  return note?.reason === 'plan-piece' || retryNotes.some(({ reason }) => reason === 'card-split');
}

// tech-lead.ts
const SIZES = ['1', '2', '3', '5', '8', '13'];
const AT_ANY_SIZE: KeyCondition = { key: 'points', values: SIZES };
const KEYS = [POINTS, ...planKeys(AT_ANY_SIZE), SPLIT];      // a card that is not split
const KEYS_OF_PIECE = [POINTS, ...planKeys(PLANNED)];        // points 8 or 13 stand alone
// planKeys(required) gives `plan` and `tasks`

function keys({ note, retryNotes }: RoleContext) {
  if (note?.reason === 'changes-requested') return [COMMENTS];
  if (note?.reason === 'memory-full') return KEYS_ON_FULL_MEMORY;
  return withAnswer(isOnSplitCard({ note, retryNotes }) ? KEYS_OF_PIECE : KEYS, note);
}
```
- The condition on `points` stays, and is not `required: true`: `withAnswer` would make the keys optional one by one, and an answer could then have a plan without points.
- The example of a split gets `plan` and `tasks: 1` before `split:`. A new example at the end has the note `plan-piece` (Import from CSV, C2, ticket null): `points: 3`, `plan`, `tasks: 2`, and the summary `Planned the import as one new task, after the finished export.`

##### 4B.2 `core/rules-beyond-keys.ts`

`SPLIT_CARD_RULE`, for the Tech lead when its keys have `split` (`hasKey(invocation, SPLIT)`):
1. `Over 5 points, split the card and plan its first piece in the same report. Put the pieces in the order to build them.`
2. `Each piece has 5 points or less and works on its own. Each unfinished criterion of the card is in exactly one piece, and no piece has one that the card lacks.`
3. `A criterion is finished once every task that covers it is, and goes in no piece. A task that has been started belongs to the first piece with all its criteria.`
4. `The plan then has the finished tasks as they are, and new tasks for the first piece only. When the card cannot be split like this, ask the user.`

`PIECE_RULE`, for the Tech lead when `isOnSplitCard` and the note is not about comments:
1. `The card is split already, and is not split again. All criteria of a new task belong to one piece, and a piece that is not planned yet gets no task.`
2. With the note `plan-piece` also: `Plan the piece in your note now. Keep the finished tasks as they are, and put the new ones after them.`
3. When its keys have `points` also: `Points are those of the piece that is built now. Over 5, give them without a plan: temper then asks the user. When they answer that it goes on as it is, plan it and give 5.`

`criteriaRule`, for the Tech lead, the Tech writer, QA and the Check, from the note `card-split`: `The card was split, and these are all its criteria: C1, C2, C3. They count, whatever the card lists now.` Once a piece has a ticket (from task 6 on), also: `When the text of one is gone from the card, read it on the ticket of its piece.`

##### 4B.3 `core/plan.ts`, `round.ts`, `order-role.ts`

- `PlanAgainst` gets `mustCover: readonly string[]`. `coverageProblem` uses it; the names use `criteria`.
- `factsOf`: `criteria: criteriaThatCount(progress, card.criteria)`.
- `readPlanning` gives `readCardPlan` the whole handoff:

```ts
const made = piecesIn(handoff);
const cannotSplit = made === null ? null : splitProblem(made, { criteria: card.criteria, progress });
if (cannotSplit !== null) return { refused: cannotSplit };
const pieces = piecesPlannedBy(handoff, note, progress);
const criteria = criteriaThatCount(progress, card.criteria);
// readPlan(text, { cardType, designFiles, criteria, mustCover: pieces === null ? criteria : [] })
// and as the last check: pieces === null ? null : pieceTasksProblem(plan, pieces)
```
- `planningFilesProblem`: also for `plan-piece`, with `mayChange` true.
- `retryNotesFor`: `cardSplitNotes(step)` comes first, before the decision. It gives the note for the four roles when `step.cardSplit` is not null.
- `order-role.ts`, `withoutSecrets`: `cardSplit` too.

If `readCardPlan` gets past 60 lines or complexity 12, its checks go in a function `cardPlanProblem` in the same file.

##### 4B.4 `core/decisions/stops.ts`

`tooManyPoints` is null when the report has a `split`. Else: `The Tech lead (the whole card, round 3) sized the piece that is built now at 8 points, and temper builds 5 at most. The card is split already, and temper splits a card once:` with the report's summary in the fence, then on a new line `Your answer can say how to make it smaller, or that it goes on as it is.` The way on stays `answer`.

##### 4B.5 `proven-branch.ts`

After the walk, in place of the lines before the worktree:

```ts
// A split card keeps the criteria that it was split by, whatever the card says since then.
const isSplit = splitIn(walk.progress.events) !== null;
const criteria = isSplit ? criteriaThatCount(walk.progress, []) : criteriaOf(card.description);
```
The refusal and its text stay as they are. The branch is then taken from GitHub before the refusal, as it already is when the settings are refused.

##### 4B.6 `briefs/tech-lead.md`, whole

Exactly 500 words, so each later word needs one taken out.

```md
# Tech lead

#### Your job

You turn the Architect's design into a plan the Engineer can follow one task at a time. Each task is small enough for one short session.

Choose the model with a reason. Haiku suits code the plan spells out exactly. Sonnet suits work described in words, or spread over several files. Opus suits risky work. When you are unsure, choose Sonnet.

Estimate the card's points again. Over five, split the card into pieces and plan the first one too. See your rules.

#### When you run

You run on every card that builds code, after the Architect when one was needed. On a split card you run again before each later piece.

#### What you read

Read the card, the design, any research notes, and on a bug the root cause with its reproducing command.

#### What you write

Write the plan at the path your rules give, and commit it. Code reads the task lines your rules show, so keep each one to its shape.

Code goes under `- Files:`, tests under `- Tests:`; both are the task's files. A task that only adds tests names them under both. Only a chore may write `- Tests: none`; every other task names a test file.

Every task's files come from the design. Every acceptance criterion you plan for is covered by at least one task. Order the tasks so each one builds on work already done, and the tests pass after each.

Plan code and tests only. The docs belong to the Tech writer, who runs after the tasks, so no task is only docs.

Leave the code out of the plan. Say what each task must do and how to know it works.

#### Where you stop

You never change the design. A file the plan needs that the design lacks is a question for the Architect. You write no code and no tests, and commit nothing outside `.scratch/`.

#### Your questions

A doubt about the design goes to the Architect. A question of fact goes to the Researcher. A choice that changes what the user gets goes to the user, and so does a card you cannot split by your rules.

#### When your note is a question

Answer in one line the asker can act on, and name the file or interface. The asker starts with no memory. Change the plan only when the answer needs it.

#### When your note is about a full memory

A task was too big for one session. Read its commits and split it. Only the user can let it go on whole, so ask them first.

#### When your note says a decision is needed

The fixes so far did not help. Read what is still open and the diff, and find out why. Then answer with what the fixer does differently in its one last round. A task with a clean newest review is finished and stays as it is.

<!-- temper:rules -->
```

##### 4B.7 Order of steps
1. `note.ts`, `tech-lead.ts`, `plan.ts`, with their tests.
2. `rules-beyond-keys.ts`, the brief, the comment in `card-files.ts`, then `node scripts/eval-prompts.ts`.
3. `stops.ts`, `round.ts`, `order-role.ts`, `proven-branch.ts`.
4. The new whole-build tests. Measure the file and look at the split in `ci.yml` before the push.
5. Commit `feat(TEMPER-127): let the tech lead split a card and plan it by piece`.

##### 4B.8 Tests, each seen failing
`team-roles-planning`: the rows of the table in section 1; at 8 points a split with a plan; a split card with 8 points alone, with a plan (refused), and with `split` (unknown key); an answer with 8 points needs plan, tasks and split.
`team-start-message`: the split rules on a card that is not split, and not after it; the piece rules in `plan-piece`, in an answer and at a full memory; the four roles list the criteria that count, and the Engineer and the Reviewer don't.
`team-note-examples`: `tech-lead: plan-piece` in `EVERY_NOTE`, with a card of two pieces in `CARDS`.
`team-stops`: no stop for a split; the exact text of the stop on a split card, for a plan and for an answer.
`team-round`
- a split with a plan is accepted, and gives the plan; each kind of refusal once (one from `splitProblem`, one from `pieceTasksProblem`, one of the plan itself).
- the second plan may name a criterion that the card no longer has, and must cover its piece.
- `plan-piece` with a changed design is refused.
- QA of a split card is held to the criteria of the split, with others in `card.criteria`.
- the note `Split card:` stands below a refusal, also on a second try, and a secret in a piece's name is redacted.

`team-restored-card`: the test of criteria that can't be read stays green for a card that is not split.
`team-split-card.test.mjs` (new, whole builds)
- a card of two pieces from the claim to one pull request: the order of the roles, the note of the second Tech lead session, and QA told C1 and C2.
- Review Focus 4: the card stops in the second piece; the user adds a criterion, or leaves the section so that it can't be read; temper is started again; the card goes on by itself, and QA is asked for C1 and C2 only.
- a split that breaks a rule is refused with its reason, and the second try counts.
- a second piece of 8 points Blocks the card with the text above, and an answer brings it on.

#### 4C. What the later tasks get

| Task | Uses | Adds itself |
|---|---|---|
| 6 | `splitIn(events)`: `events[at].handoff.sessionId` is the session in the first line of a sub-ticket. `piecesOf` for points and criteria. Its phase starts when `splitIn` is not null and there is no `split-made` | the event type `split-made`, its PROGRESS line, and `ticket` in `piecesOf`, from which both notes get it. When S1's correction drops a `split-made`, making them again finds them by their first line |
| 7 | `piecesOf(progress)`: waiting is Ready, being built is In Progress, done is Done | nothing here |
| 8 | names are already checked against all criteria of the split, and coverage for each piece | the event type `piece-moved`, the states `held` and `left-out`. `criteriaThatCount` leaves out those of a left-out piece; the names then need the full list. `laterPlans` goes by place, so once a piece is skipped, task 8 must work out for each plan which piece was next at that event |
| 9 | `pieceOfTask(progress, task)`; `pieceToPlan(progress)` for the Tech lead with the note `plan-piece` | nothing here |

Task 5 owns no new event type. It adds the note reasons `plan-piece` and `card-split`.


#### Correction after the review of part 5a. It wins over all text above

- The last piece does not end where the docs began. It ends at the first work on the whole card after the split: an Engineer, a Reviewer, the Tech writer, QA or the Check with the task `card`. Docs from before the split don't count, and they need not run again after it. The Architect and the Tech lead don't count either, as they also run while pieces are built.
- The check of mixed tasks in a plan stops at the same place.
- A card can be split after a failed Check: a decision adds tasks, and the answer to their Engineer splits it. So "at the Check all criteria are finished" does not hold for every split.
- Part 5b keeps the check `addedTask` in `round.ts` for a report with a split. Without it a question about the whole card could add a task, and `nextStep` throws.

## Task 6: corrections after the attack on its design

They win over the text of task 6 in plan.md. The real Kaneo was checked first: see "Tasks 6 and 8".

#### 2. Serious findings

**S1. A lost answer to the link makes the parent wait for ever.** Kaneo makes the link and the answer is lost. The repeat gets 409, which `failureForTheWatcher` takes for an outage. Every poll then tries again and gets 409 again, and the watcher claims no other card. The Architect's new card has this fault today (`new-card.ts`), unseen because the fake takes the link twice.
Correction: `board.link` takes 409 as done, and the fake answers as Kaneo does.

**S2. A repeat takes back the user's move.** Piece 1 is in Ready. The user moves it to Backlog or Done to take it out. temper is killed before `split-made`, starts again and finds piece 1. "Then moved to Ready" puts it back, against decision 8. Its column can't tell: it is made in Backlog too.
Correction: temper moves it only when its history has no move at all. That is also right after a lost answer to temper's own move.

**S3. A listing that misses a card makes a second sub-ticket** (Review Focus 2). Piece 1 was made and the answer was lost. The next listing misses it, and it is made again.
Correction: before making one, it must be missing in two listings in a row. And before the event, a sub-ticket of this parent that is not one of the chosen goes to Backlog when it is in Ready or In Progress. That one sweep also does the "split done again" rule.

**S4. The event at the end of the list sends the user's words to the wrong role.** After an unclear place, the last event is `place-unclear`, and `withoutLook`, `goOnWith` and `workAtEnd` look at exactly the last one. When `split-made` is added after it and the card stops before the look has begun, the user's answer goes to the Architect who looks, and not to the role that stopped. In the same way, a comment or a failed landing at the end of a finished card's events would no longer be the last one.
Correction: `split-made` goes right after the report with the split, wherever that stands.

**S5. A phase that starts only after the Tech lead's report is skipped by the other ways on.** A restored card, a card whose `split-made` was dropped (S1 of task 5), and a card without PROGRESS have the split in their events and no such report to save. The role would start without tickets in its notes, and there would be no sub-tickets.
Correction: the phase starts in `takeNextStep` whenever `splitToMake(events)` is not null. So a role always gets the same notes as before a restart.

**S6. "A stop still finishes it" works against the user.** The user moves the parent to Backlog or Done while Kaneo fails on piece 2. With the phase on the way out, temper would still make the rest and put them in Ready, for a card that the user has just taken away. A `temper stop` would also wait for up to 20 requests a piece.
Correction: the phase is not on the way out. The card closes at once, and the rest is made when it goes on. Nothing is lost, as S5 finds the split again.

**S7. Two of the tests in the plan can't be green before task 7.** "The user moves the parent in between" and any test that ends in a pull request, on the whole watcher: the parent leaves In Progress, and the watcher claims and Blocks a sub-ticket.
Correction: these run on `buildRig`. See 4.8.

#### 4. The corrected design

**Rulings that the user could overrule**
- `Ruling:` a stop or a move of the parent does not finish the sub-tickets. They are made when the card goes on.
- `Ruling:` one sub-ticket a step, in place of one write a step. Each write first looks at what is there, so repeating the whole step is safe, and the code needs no state for each write.
- `Ruling:` a sub-ticket that has ever been moved is not moved again by this task.
- `Ruling:` an old sub-ticket goes to Backlog only from Ready or In Progress.
- `Ruling:` a sub-ticket also says that questions are asked on the parent.

Files: new `lib/team/sub-tickets.ts` (Kaneo) and `lib/team/core/ticket/sub-ticket.ts` (its words, pure); changes in the twelve files of 4.3. Run prettier over all of it.

##### 4.1 `lib/team/core/ticket/sub-ticket.ts`

```ts
import { criteriaTexts } from '../criteria.ts';
import type { SplitToMake } from '../decisions/pieces.ts';
import { asPlainText } from '../markdown.ts';
import type { SplitPiece } from '../split.ts';

type Parent = { ticket: string; description: string };
type MadePiece = Pick<SplitPiece, 'name' | 'points'> & { ticket: string };

const FIRST_LINE = /^Piece \d+ of (\S+), made by temper \(split \S+\)\.$/;

// temper finds a sub-ticket again by this line alone.
export function firstLineOf({ ticket }: Pick<Parent, 'ticket'>, session: string, n: number): string {
  return `Piece ${n} of ${ticket}, made by temper (split ${session}).`;
}

export function isPieceOf({ ticket }: Pick<Parent, 'ticket'>, description: string): boolean {
  return FIRST_LINE.exec(description.split('\n')[0].trim())?.[1] === ticket;
}

export function subTicketText(parent: Parent, { session, pieces }: SplitToMake, n: number): string {
  const { points, criteria } = pieces[n - 1];
  const texts = criteriaTexts(parent.description);
  return [
    firstLineOf(parent, session, n),
    `temper builds it on the branch of ${parent.ticket}, where all pieces share one pull request and all questions are asked.`,
    '',
    `Points: ${points}`,
    '',
    '## Acceptance criteria',
    '',
    ...criteria.map((id) => texts.get(id) ?? `- [ ] ${id}: its text is no longer on ${parent.ticket}`),
  ].join('\n');
}

export function splitInWords(points: string, made: readonly MadePiece[]): string {
  const [last, ...others] = made
    .map((one) => `${one.ticket} (${asPlainText(one.name)}, ${pointsInWords(one.points)})`)
    .toReversed();
  return `Split into ${others.toReversed().join(', ')} and ${last}, because it was ${points} points`;
}

const pointsInWords = (points: number): string => (points === 1 ? '1 point' : `${points} points`);
```

##### 4.2 `lib/team/sub-tickets.ts`

```ts
import type { Board, Card } from '../board.ts';
import { onCard } from '../watch/forbidden.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import type { Advance, Build, PhaseOf } from './build.ts';
import { splitToMake, withSplitMade, type SplitToMake } from './core/decisions/pieces.ts';
import { firstLineOf, isPieceOf, splitInWords, subTicketText } from './core/ticket/sub-ticket.ts';
import { ownStepDone } from './progress-on-card.ts';
import { redactedAll } from './session-result.ts';

type Made = Pick<Card, 'id' | 'ticket' | 'parentId'>;

const SUBTASK = 'subtask';
// Where an older sub-ticket would still look like work.
const TO_BE_BUILT = new Set<string>([COLUMN.ready, COLUMN.inProgress]);

// One sub-ticket for each call. A call that failed is made again, and finds what is there.
export async function makeSubTickets(
  build: Build,
  { board }: Ctx,
  phase: PhaseOf<'making-sub-tickets'>,
): Promise<Advance> {
  const { o, card, progress, ticket } = build;
  const { made, then } = phase;
  const toMake = splitToMake(progress.events);
  if (toMake === null) throw new Error('the card has its sub-tickets already');
  const split = redactedAll(toMake, o);
  if (made.length < split.pieces.length) {
    const newest = await makeSubTicket(board, card, split, made.length + 1);
    return { phase: { ...phase, made: [...made, newest] } };
  }
  await putOlderOnesAway(o, board, card, made);
  const withTickets = { ...progress, events: withSplitMade(progress.events, made) };
  const did = splitInWords(split.points, split.pieces.map((piece, index) => ({ ...piece, ticket: made[index] })));
  await ticket.write(ownStepDone(build, withTickets, did));
  return { phase: then, changes: { progress: withTickets } };
}

export async function makeSubTicket(board: Board, card: Card, split: SplitToMake, n: number): Promise<string> {
  const { id, ticket, parentId } = await foundOrMade(board, card, split, n);
  // First, as it keeps the watcher from taking the ticket for a card of its own.
  await board.label(id, LABEL.subTicket);
  await board.label(id, 'type:story');
  if (parentId === null) await board.link(card.id, id, SUBTASK);
  // One that has been moved is where the user put it, or in Ready already.
  const hasMoved = (await board.history(id)).some(({ type }) => type === 'status_changed');
  if (!hasMoved) await board.moveCard(id, COLUMN.ready);
  return ticket;
}

async function foundOrMade(board: Board, card: Card, split: SplitToMake, n: number): Promise<Made> {
  const firstLine = firstLineOf(card, split.session, n);
  const isIt = ({ description }: Card) => description.split('\n')[0].trim() === firstLine;
  let cards = await board.listCards();
  // A listing comes in pages, and a card can fall between two of them.
  if (!cards.some(isIt)) cards = await board.listCards();
  const found = cards.find(isIt);
  if (found !== undefined) return found;
  const parent = cards.find(({ id }) => id === card.id) ?? card;
  const description = subTicketText(parent, split, n);
  const made = await board.createTask({ title: split.pieces[n - 1].name, description, column: COLUMN.backlog });
  return { ...made, parentId: null };
}

// Those of a split that was done again, or one that was made twice.
export async function putOlderOnesAway(
  o: CycleOptions,
  board: Board,
  card: Card,
  made: readonly string[],
): Promise<void> {
  const isOlder = ({ ticket, column, description }: Card) =>
    isPieceOf(card, description) && !made.includes(ticket) && TO_BE_BUILT.has(column);
  const why = `Not built: ${card.ticket} is now split into ${made.join(', ')}`;
  for (const older of (await board.listCards()).filter(isOlder)) {
    await onCard(o, older.ticket, () => board.moveCard(older.id, COLUMN.backlog, why));
  }
}
```

##### 4.3 The changes in files that exist

The diff of the copy, on top of task 5a.

```diff
diff --git a/lib/board.ts b/lib/board.ts
--- a/lib/board.ts
+++ b/lib/board.ts
@@ -355,2 +355,12 @@ export function createBoard({ client, projectId, workspaceId, events = () => {},
 
+  // Not idempotent, as Kaneo takes the same text twice.
+  async function createTask({ title, description, column }: { title: string; description: string; column: string }):
+    Promise<Pick<Card, 'id' | 'number' | 'ticket'>> {
+    const slug = (await columns()).find((c) => sameColumn(c.name, column))?.slug;
+    if (!slug) throw new Error(`no column named ${column}`);
+    const { id, number } = await client.request('POST', `/task/${projectId}`,
+      { title, description, priority: 'no-priority', status: slug });
+    return { id, number, ticket: await ticketOf(number) };
+  }
+
   async function createCard({ type, title, description = '', column = COLUMN.backlog, parent }: {
@@ -361,6 +371,3 @@ export function createBoard({ client, projectId, workspaceId, events = () => {},
     }
-    const slug = (await columns()).find((c) => sameColumn(c.name, column))?.slug;
-    if (!slug) throw new Error(`no column named ${column}`);
-    const task = await client.request('POST', `/task/${projectId}`,
-      { title, description, priority: 'no-priority', status: slug });
+    const task = await createTask({ title, description, column });
     await attachLabel(task, `type:${type}`);
@@ -445,3 +452,5 @@ export function createBoard({ client, projectId, workspaceId, events = () => {},
     const [source, dest] = [await target(sourceRef), await target(targetRef)];
-    await client.request('POST', '/task-relation', { sourceTaskId: source.id, targetTaskId: dest.id, relationType });
+    // 409: the link is there already, as when the answer to an earlier try was lost.
+    await client.request('POST', '/task-relation', { sourceTaskId: source.id, targetTaskId: dest.id, relationType })
+      .catch((err) => { if (err.status !== 409) throw err; });
     await log(source.number, `link — ${relationType} ${await ticketOf(dest.number)}`);
@@ -520,3 +529,3 @@ export function createBoard({ client, projectId, workspaceId, events = () => {},
   return {
-    ensureColumns, arrangeColumns, deleteTodo, linkColumnsAndLabels, createCard, getCard, findCard, columnOf, updateCard, moveCard, comment, editComment, timeEntry, timeEntries,
+    ensureColumns, arrangeColumns, deleteTodo, linkColumnsAndLabels, createTask, createCard, getCard, findCard, columnOf, updateCard, moveCard, comment, editComment, timeEntry, timeEntries,
     rewriteDescription, label, unlabel, link, listCards, nextCard, comments, go, assign, history, columns, upload, download,
diff --git a/lib/team/build-phases.ts b/lib/team/build-phases.ts
--- a/lib/team/build-phases.ts
+++ b/lib/team/build-phases.ts
@@ -9,2 +9,3 @@ import { blamedOnCard, type CardEvent } from './core/decisions/history.ts';
 import { nextStep } from './core/decisions/next-step.ts';
+import { splitToMake } from './core/decisions/pieces.ts';
 import { stopForMain, type MainAnswer } from './core/decisions/main-gates.ts';
@@ -22,2 +23,3 @@ import { announce, lookAtRole, save, sayRoleEnded, start, tellNotStarted } from
 import { reasonOf } from './session-result.ts';
+import { makeSubTickets } from './sub-tickets.ts';
 import { takeUp } from './take-up.ts';
@@ -66,2 +68,3 @@ type RolePhase = PhaseOf<
   | 'making-card'
+  | 'making-sub-tickets'
 >;
@@ -88,2 +91,4 @@ async function advanceRole(build: Build, ctx: Ctx, phase: RolePhase, isLastChanc
       return makeNewCard(build, ctx, phase);
+    case 'making-sub-tickets':
+      return makeSubTickets(build, ctx, phase);
   }
@@ -161,2 +166,6 @@ async function takeNextStep(build: Build, ctx: Ctx, phase: PhaseOf<'between'>):
   const { branch, progress } = build;
+  // Before any role starts, so that its notes name the sub-tickets.
+  if (splitToMake(progress.events) !== null) {
+    return { phase: { kind: 'making-sub-tickets', made: [], then: phase } };
+  }
   const worktree = worktreeOf(build);
diff --git a/lib/team/build.ts b/lib/team/build.ts
--- a/lib/team/build.ts
+++ b/lib/team/build.ts
@@ -50,2 +50,4 @@ export type Phase =
   | { kind: 'making-card'; wanted: NewCard; made: Card | null; isLinked: boolean; lastAtWork: string }
+  // The card was split. `made` are the sub-tickets so far, and `then` is where the card goes on.
+  | { kind: 'making-sub-tickets'; made: readonly string[]; then: Extract<Phase, { kind: 'between' }> }
   // `isSaved`: the unfinished files of the role are committed.
diff --git a/lib/team/core/criteria.ts b/lib/team/core/criteria.ts
--- a/lib/team/core/criteria.ts
+++ b/lib/team/core/criteria.ts
@@ -1,2 +1,2 @@
-import { sectionsUnder } from './markdown.ts';
+import { FENCE_PLACEHOLDER, sectionsUnder } from './markdown.ts';
 import type { Refusal } from './types.ts';
@@ -15,3 +15,20 @@ export function criteriaOf(description: string): string[] | Refusal {
   const [section] = sections;
-  return readNumbers(section.filter((line) => TOP_LEVEL_ITEM.test(line) || CHECKBOX.test(line)));
+  return readNumbers(section.filter(isItem));
+}
+
+// Each criterion with the lines under it, as on the card. One that can't be found is left out.
+export function criteriaTexts(description: string): ReadonlyMap<string, string> {
+  const sections = sectionsUnder(HEADING, description);
+  if ('refused' in sections) return new Map();
+  const texts = new Map<string, string>();
+  let id: string | undefined;
+  for (const line of sections.flat().filter((one) => one !== '' && one.trim() !== FENCE_PLACEHOLDER)) {
+    if (isItem(line)) id = NUMBERED_CHECKBOX.exec(line)?.[1];
+    if (id !== undefined) texts.set(id, [texts.get(id), line].filter((one) => one !== undefined).join('\n'));
+  }
+  return texts;
+}
+
+function isItem(line: string): boolean {
+  return TOP_LEVEL_ITEM.test(line) || CHECKBOX.test(line);
 }
diff --git a/lib/team/core/decisions/history.ts b/lib/team/core/decisions/history.ts
--- a/lib/team/core/decisions/history.ts
+++ b/lib/team/core/decisions/history.ts
@@ -58,2 +58,4 @@ export type CardEvent =
   | MemoryFull
+  // The sub-tickets of a split card, in the order of its pieces.
+  | { kind: 'split-made'; tickets: readonly string[] }
   | { kind: 'user-answered'; answer: string; comments: readonly string[] } // the ids of the comments
diff --git a/lib/team/core/decisions/pieces.ts b/lib/team/core/decisions/pieces.ts
--- a/lib/team/core/decisions/pieces.ts
+++ b/lib/team/core/decisions/pieces.ts
@@ -11,2 +11,4 @@ export type CardSplit = { at: number; pieces: readonly SplitPiece[] };
 export type Piece = SplitPiece & { ticket: string | null; state: 'waiting' | 'being-built' | 'done' };
+// `session` is that of the report with the split, and `points` are the card's.
+export type SplitToMake = { session: string; points: string; pieces: readonly SplitPiece[] };
 export type ToldOfSplit = Pick<CardSplitNote, 'pieces' | 'criteria'>;
@@ -38,3 +40,29 @@ export function piecesOf(progress: Progress): readonly Piece[] | null {
   if (split === null) return null;
-  return split.pieces.map((piece, index) => ({ ...piece, ticket: null, state: stateOf(progress, split, index) }));
+  const tickets = ticketsIn(progress.events) ?? [];
+  return split.pieces.map((piece, index) => ({
+    ...piece,
+    ticket: tickets[index] ?? null,
+    state: stateOf(progress, split, index),
+  }));
+}
+
+// Null when the card is not split, or has its sub-tickets.
+export function splitToMake(events: Events): SplitToMake | null {
+  const split = splitIn(events);
+  if (split === null || ticketsIn(events) !== null) return null;
+  const report = events[split.at];
+  if (!('handoff' in report) || report.handoff.kind !== 'done') return null;
+  const { sessionId: session, fields } = report.handoff;
+  return { session, points: String(fields.points), pieces: split.pieces };
+}
+
+// Right after the split, as what stands last in the events says what the card waits for.
+export function withSplitMade(events: Events, tickets: readonly string[]): Events {
+  const split = splitIn(events);
+  if (split === null) throw new Error('the card is not split, so it has no sub-tickets');
+  return events.toSpliced(split.at + 1, 0, { kind: 'split-made', tickets });
+}
+
+function ticketsIn(events: Events): readonly string[] | null {
+  return events.find((event) => event.kind === 'split-made')?.tickets ?? null;
 }
diff --git a/lib/team/core/decisions/questions.ts b/lib/team/core/decisions/questions.ts
--- a/lib/team/core/decisions/questions.ts
+++ b/lib/team/core/decisions/questions.ts
@@ -145,2 +145,3 @@ function afterWork(state: State, event: WorkEvent): State {
     case 'others-committed':
+    case 'split-made':
       return state;
diff --git a/lib/team/core/ticket/progress.ts b/lib/team/core/ticket/progress.ts
--- a/lib/team/core/ticket/progress.ts
+++ b/lib/team/core/ticket/progress.ts
@@ -34,3 +34,3 @@ export type EventWithoutFacts = Extract<
 // What temper itself did or met, with its facts.
-type OwnEvent = Extract<CardEvent, { kind: 'stopped' | 'memory-full' | 'place-unclear' | 'landing-failed' }>;
+type OwnEvent = Extract<CardEvent, { kind: 'stopped' | 'memory-full' | 'split-made' | 'place-unclear' | 'landing-failed' }>;
 
@@ -120,2 +120,4 @@ function ownEventInWords(event: OwnEvent): string {
       return fullMemory(event);
+    case 'split-made':
+      return `split into ${event.tickets.join(' ')}`;
     case 'place-unclear':
diff --git a/lib/team/core/ticket/read-progress.ts b/lib/team/core/ticket/read-progress.ts
--- a/lib/team/core/ticket/read-progress.ts
+++ b/lib/team/core/ticket/read-progress.ts
@@ -18,3 +18,3 @@ export type Recorded =
       CardEvent,
-      { kind: EventWithoutFacts['kind'] | 'stopped' | 'memory-full' | 'others-committed' | 'place-unclear' }
+      { kind: EventWithoutFacts['kind'] | 'stopped' | 'memory-full' | 'split-made' | 'others-committed' | 'place-unclear' }
     >;
@@ -62,2 +62,3 @@ const EVENTS: readonly Reader<Recorded>[] = [
   ],
+  [whole(`temper: split into (?<ids>${IDS})`), ({ ids }) => ({ kind: 'split-made', tickets: ids.split(' ') })],
   [whole('temper: could not tell where the card was: (?<json>.+)'), ({ json }) => placeUnclear(textIn(json))],
diff --git a/lib/team/core/ticket/story-changes.ts b/lib/team/core/ticket/story-changes.ts
--- a/lib/team/core/ticket/story-changes.ts
+++ b/lib/team/core/ticket/story-changes.ts
@@ -81,2 +81,3 @@ const WHY_AFTER: Record<EventInFixedWords, string> = {
   'memory-full': 'the memory of a role was full',
+  'split-made': 'temper made the sub-tickets',
   'place-unclear': 'temper could not tell where the card was',
diff --git a/lib/team/phase-in-words.ts b/lib/team/phase-in-words.ts
--- a/lib/team/phase-in-words.ts
+++ b/lib/team/phase-in-words.ts
@@ -16,2 +16,4 @@ export function phaseInWords(phase: Phase): string {
       return 'making a new card';
+    case 'making-sub-tickets':
+      return 'making the sub-tickets';
     case 'between':
@@ -39,2 +41,4 @@ export function doingInWords(phase: Phase): string {
       return 'temper is making a new card';
+    case 'making-sub-tickets':
+      return 'temper is making the sub-tickets';
     case 'between':
@@ -82,2 +86,3 @@ export function whatFailed(phase: Phase): string {
   if (phase.kind === 'making-card') return 'temper could not make and link the new card';
+  if (phase.kind === 'making-sub-tickets') return 'temper could not make the sub-tickets';
   if (phase.kind !== 'saving') return 'temper could not go on with the card';
@@ -88,2 +93,3 @@ export function detailsOf(phase: Phase): string[] {
   if (phase.kind === 'making-card') return [`its title is "${phase.wanted.title}"`];
+  if (phase.kind === 'making-sub-tickets') return [`made so far: ${phase.made.join(', ') || 'none'}`];
   if (phase.kind !== 'saving') return [];
diff --git a/lib/workflow.ts b/lib/workflow.ts
--- a/lib/workflow.ts
+++ b/lib/workflow.ts
@@ -10,3 +10,3 @@ type ColumnName = (typeof COLUMN)[keyof typeof COLUMN];
 export const COLUMNS = Object.values(COLUMN);
-export const LABEL = Object.freeze({ readyToLand: 'ready-to-land', wrapped: 'wrapped', paused: 'Paused' });
+export const LABEL = Object.freeze({ readyToLand: 'ready-to-land', wrapped: 'wrapped', paused: 'Paused', subTicket: 'sub-ticket' });
 export const ROLE_LABEL = 'role:';
```

##### 4.4 The fake Kaneo

```diff
diff --git a/test/helpers/fake-kaneo.mjs b/test/helpers/fake-kaneo.mjs
--- a/test/helpers/fake-kaneo.mjs
+++ b/test/helpers/fake-kaneo.mjs
@@ -240,2 +240,3 @@ export async function startFakeKaneo({ token, bot = DEFAULT_BOT, keyRequestsPerM
         state.tasks = state.tasks.filter((t) => t !== task);
+        state.relations = state.relations.filter((r) => r.sourceTaskId !== a && r.targetTaskId !== a);
         return [200, { success: true }];
@@ -296,2 +297,4 @@ export async function startFakeKaneo({ token, bot = DEFAULT_BOT, keyRequestsPerM
       case 'POST task-relation': {
+        if ([body.sourceTaskId, body.targetTaskId].some((id) => !state.tasks.some((t) => t.id === id))) return [404, { message: 'Target task not found', code: 'NOT_FOUND' }];
+        if (state.relations.some((r) => r.sourceTaskId === body.sourceTaskId && r.targetTaskId === body.targetTaskId && r.relationType === body.relationType)) return [409, { message: 'This relation already exists', code: 'CONFLICT' }];
         state.addRelation(body.sourceTaskId, body.targetTaskId, body.relationType);
```

##### 4.5 The order of the writes

1. The Tech lead's report is on the card, with PROGRESS (as today).
2. For each piece: look for it in the listing, twice when it is missing; make it in Backlog; label `sub-ticket`; label `type:story`; link to the parent; move to Ready.
3. Old ones to Backlog, with a line that says why.
4. STATUS and PROGRESS with `temper: split into KAN-41 KAN-42`, in one write of the ticket.
5. Back to `between`, and the next role starts.

| When | What follows |
|---|---|
| Kaneo is down, at any write | the parent's STATUS says what temper waits for; the next poll does the step again and finds what is there |
| Kaneo makes it and loses the answer | the same |
| temper is killed, at any point | the next start Blocks the card as cut off, as today. Ready brings it on, and the phase starts from the first piece and finds them all |
| Kaneo refuses for good | the parent is Blocked: "temper could not make the sub-tickets", the reason, and which were made. Ready tries again |
| The user moves the parent | the pieces of this tick are still made. At the next poll the card is let go |
| The user moves a sub-ticket | it stays there |

In the copy, each of the 12 writes for two pieces was made to fail before it was done and after it, with and without a new start: 48 runs, each with the same board at the end as a run without a fault. Also seen there: a user's move to Backlog stays after a new start, a second split puts the old ones in Backlog, and a listing that misses a card once makes no second one.

##### 4.6 The phase

`{ kind: 'making-sub-tickets'; made: readonly string[]; then: PhaseOf<'between'> }`. It is not in `ON_THE_WAY_OUT` and not in `WAITS_FOR_THE_NEXT_TICK`. `then` keeps `lastAtWork` and `mayHaveFiles`, so the check of the worktree is the same as without a split.

##### 4.7 Order of steps

1. The fake Kaneo (4.4) and `board.link`, with its test in `team-fix-rounds` or `board.test.mjs` seen failing first.
2. The event: `history.ts`, `questions.ts`, `progress.ts`, `read-progress.ts`, `story-changes.ts`, `pieces.ts`.
3. `criteria.ts`, `core/ticket/sub-ticket.ts`.
4. `board.createTask`, `LABEL.subTicket`, `sub-tickets.ts`, with the test of the module.
5. `build.ts`, `build-phases.ts`, `phase-in-words.ts`, then the few whole builds and the watcher test.
6. Task 5b's whole builds: tickets in the notes and more cards on the board.
7. Commit `feat(TEMPER-127): make the sub-tickets of a split card`.

##### 4.8 Tests, each seen failing

**Pure, milliseconds**

`team-progress`, `team-story-changes`: `split-made` in the tables; the line `- temper: split into KAN-41 KAN-42`; also with a key that has a dash.
`team-pieces`
- `splitToMake`: null without a split and after `split-made`; the session, the points and the pieces for a split in a first plan and in an answer.
- `withSplitMade` puts it right after the split, also with `stopped` and `place-unclear` behind it.
- S4: a card that stops before its look has begun, then `goOnWith`: the user's answer goes to the role that stopped.
- `piecesOf` and both notes have the tickets after it, and `pieceToPlan` too.

`team-questions`: a split in an answer, then `split-made`: the same role goes on in the same round.
`team-walk-the-chain`: a history with `split-made` through `assertGoesOnTheSame`; when it was dropped with the newest code (task 5's S1), `splitToMake` gives the same session again.
`team-criteria`: the texts with the lines under them; the user took one out; the numbers have a gap; no section.
`team-sub-ticket.test.ts` (new): the exact text; a criterion without a text; `isPieceOf` for another parent, KAN-1 against KAN-10, and a person's card; the STATUS line for two and three pieces, for 1 point, and with markup in a name.
`team-phase-in-words`: the new phase.

**The module on the fake Kaneo, no git and no Claude: `team-sub-tickets.test.mjs` (new), a few seconds**
- two sub-tickets with the exact text, order, labels, parent and column.
- in a loop over every write: it fails before it is done, or is done and the answer is lost; then the step is done again by the same board, and by a new one from the first piece (killed). The board is the same as after a clean run. The test counts the writes of the clean run, so a new write is tried too.
- S2: the user moves one to Backlog, to Done and to Grilling, and all is done again: it stays.
- S3: a listing without it once; and two with the same first line: the lower number is kept, the other goes to Backlog.
- a second split: the old ones in Ready go to Backlog with the reason, one in Done stays, and one that Kaneo refuses to move is a note.
- a secret in a name is not on the board. This one goes through `makeSubTickets`.

`board.test.mjs`: the same link twice is no failure, a link to a deleted card is; `createTask` gives the ticket and no label.

**Whole builds on `buildRig`: `team-sub-tickets-build.test.mjs` (new), about five builds**
- a split in the first plan: the notes and PROGRESS have the tickets, STATUS has the "Split into" line, and the Engineer starts after them.
- a split in an answer: the sub-tickets are there before the Engineer who waited goes on in his round.
- Kaneo refuses the second for good (400 on its `POST task`): Blocked with the reason and "made so far: KAN-2"; then Ready, and one of each.
- Kaneo is down at the second, and the user moves the parent to Backlog: no more are made, and the card is let go. Back in In Progress there is one of each.
- PROGRESS is gone from the card: the same sub-tickets are found before the Architect looks, and `cardSplitIn` gives the same tickets as before.

**The whole watcher: `watch-sub-tickets.test.mjs` (new), one test**
- killed between the first and the second (`killedWhen`), started again, Blocked as cut off, Ready: one sub-ticket for each piece, and the Engineer starts. The Engineer hangs, so that the parent stays In Progress and task 7 is not needed.

The rest of the whole-watcher tests belong to task 7, in the same file. Three new files move the CI split: estimate it with `fit/with-new.mjs` before the push.

##### 4.9 What later tasks get

- Task 7: `Piece.ticket` is null until `split-made`. Leave alone a sub-ticket whose ticket is in no piece: it is half made, or of an old split. Until task 7, a sub-ticket in Ready is claimed and Blocked once its parent has left In Progress and Blocked. **So nothing may be released between 6 and 7.**
- Task 8: a sub-ticket's first move, Backlog to Ready, is the bot's. A move by the user before `split-made` is only in the history, which task 8 reads anyway.
- Task 9: `Piece.ticket` is a ticket and not an id. The id comes from task 7's `ctx.subTickets`.


## Task 7: what task 6 leaves for it

- Found while building task 6: when temper is killed with a sub-ticket already in Ready, the poll at the next start that Blocks the parent as cut off also claims that sub-ticket, as `claimNext` counts the cards in `notToClaim` as In Review. It is Blocked as "part of an Epic or an Initiative", and the parent then can't go on. So 4.8 of task 6 was wrong that a kill and a start are safe before task 7.
- Task 7 adds that test: `watch-sub-tickets.test.mjs` kills temper while the first sub-ticket is in Backlog, and task 7 does the same with one in Ready.
- Nothing is released between tasks 6 and 7.

## Task 7: corrections after the attack on its design

They win over the text of task 7 in plan.md.

#### 2. Serious findings

**S1. A move that is compared at every poll takes back the user's move.** The user puts KAN-3 in Backlog to take it out. The next poll finds it "wrong" and puts it in Ready. "temper never moves it back" is a global rule, and task 8 would first have to take this out again.
Correction: temper moves freely only forward along Ready, In Progress, Done. Out of Backlog or Done, or back to Ready, only when the newest move in Kaneo's history is its own. From any other column never, as only the user puts one there.

**S2. A card that waits for a sub-ticket never gets free.** `tiersOf` looks for each blocker among the Done cards that it is given. The plan names `doneIds`, but `pickAcross`, `buildQueue` and the status file all call it with cards alone.
Correction: the one function takes the sub-tickets in Done out of `blockedBy` of the other cards. No rule in `workflow.ts` changes.

**S3. A sub-ticket that fails for ever holds up or Blocks the parent.** Called inside the build's tick, a 503 on one sub-ticket ends each tick before the role is looked at. A 400, or the plain `Error` for a card that was deleted a second ago, goes to `waitOrEnd` and Blocks the parent.
Correction: the moves are a step of their own after the tick, each inside `onCard` and `unlessItFails`.

**S4. "Deleted" can't be asked with `columnOf`.** That needs an id, and PROGRESS has only tickets. After a start temper knows no id of a card that is not listed.
Correction: when a piece's ticket is missing, the board is read once more, as task 6 does. Missing twice is gone. The line in the parent's STATUS is itself the memory of "noted once", so it is not asked again, also after a start.

**S5. The parent's way back can't be told without the history.** After the parent was in Backlog, KAN-2 (moved by temper) and KAN-3 (taken out by the user before) stand side by side in Backlog. "Those go back to their piece's column" would bring back both, against story 38a. Task 7 can't leave this to task 8, as its own rule needs it.
Correction: the rule of S1, with `wasLastMovedByTemper` in `moved-on.ts`. It works without memory, so also after a start and on another computer.

**S6. "Sub-tickets that are not Done follow it" moves too much.** The parent is merged and goes to Done. The piece that the user left out is in Backlog, and one on hold is in Grilling. Both would be moved to Done, as if they were built.
Correction: only those in Ready and In Progress follow, the two columns where temper leaves unfinished ones.

**S7. The follow rule needs the board and not the build.** A build ends in the poll that sees the parent in Backlog, and when temper is off there is none. Tied to a build, the sub-tickets would stay in Ready for good.
Correction: `followParents` runs for each board at each poll, from the listing alone. The parent is found by the first line of the text and not by the link: a sub-ticket that the user links under another card in Backlog would else go to Backlog and back at every poll, for the whole build.

**S8. The time between making a sub-ticket and its label.** Kaneo makes KAN-3 and fails on the label. While it is in Backlog without labels, nothing touches it. But when the user drags it to Ready then, `blockUntyped` Blocks it with a NEEDS YOU for a type label, and asks for something on a sub-ticket. Task 6 later leaves it there, as it has been moved.
Correction: a card **without a type** whose first line is that of a sub-ticket counts as one too. Not a card with a type: a person who takes the label `sub-ticket` off wants a card of its own.

#### 4. The corrected design

**Rulings that the user could overrule**
- `Ruling:` temper moves a sub-ticket forward freely, and in any other direction only when the last move was its own.
- `Ruling:` only sub-tickets in Ready and In Progress follow the parent to Backlog or Done.
- `Ruling:` while the parent is in Backlog or Done, a sub-ticket that the user drags to Ready or In Progress goes back to its parent's column, with the reason. temper builds it only with the parent.
- `Ruling:` a comment on a sub-ticket in Done makes no follow-up card.
- `Ruling:` "deleted" is "missing from two listings in a row", so an archived sub-ticket counts too. It is said only for a piece that is not finished.
- `Ruling:` a card without a type counts as a sub-ticket by its first line.
- `Ruling:` when only the move to a column fails, nothing is written on the parent. It is a note in the event log.

**Facts to know**
- `board.moveCard` throws a plain `Error` for a deleted card, not a `KaneoError`, and `onCard` throws that on. So each move needs `unlessItFails` inside `onCard`.
- `team/sub-tickets.ts`, `team/new-card.ts` and `land.ts` go on reading `board.listCards()` themselves: they look for one card, or for the sub-tickets.
- `Piece.ticket` is null until `split-made`. A sub-ticket whose ticket is in no piece is half made or of an old split, and `moveSubTickets` leaves it alone.

**Order in a poll:** read the board → `respondToBoardMoves`, with `followParents` last → upkeep and landing → `build.tick` → `build.moveSubTickets`. A tick that throws leaves the moves to the next poll.

**When a move is due** (`moveSubTickets`; it does nothing when the build is finished or has an ending)

| It is in | It belongs in | temper |
|---|---|---|
| Ready | In Progress, Done | moves it |
| In Progress | Done | moves it |
| In Progress | Ready | only when the last move was its own |
| Backlog, Done | any other | only when the last move was its own |
| any other column | any | leaves it |

Right before each move it asks where the sub-ticket is now. When that differs from the listing, it does nothing, and the next poll decides.

| The parent is | Its sub-tickets |
|---|---|
| In Progress and being built | as in the table above |
| In Progress and waiting for its turn, Blocked, In Review, or in another column of the user | stay |
| Backlog or Done, by the user, by a merge or by a closed pull request | those in Ready and In Progress follow |
| gone, or missing from the listing | stay |
| moved away and back while temper was off | nothing was moved, so nothing is to be done |
| cut off by a kill | stay while it is Blocked. The first poll after it goes on puts them right |

##### 4.1 `lib/watch/sub-tickets.ts` (new)

```ts
import type { Board, Card } from '../board.ts';
import { isPieceOf } from '../team/core/ticket/sub-ticket.ts';
import { COLUMN, KEPT_BY_USER, separateSubTickets } from '../workflow.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import type { Ctx, CycleOptions } from './types.ts';

const NOT_FINISHED_IN: readonly string[] = [COLUMN.ready, COLUMN.inProgress];

// The only way that the watcher reads a board, so that no sweep, claim or Block sees a sub-ticket.
export async function cardsOn(board: Board): Promise<Pick<Ctx, 'cards' | 'subTickets'>> {
  return separateSubTickets(await board.listCards());
}

export async function refresh(ctx: Ctx): Promise<void> {
  Object.assign(ctx, await cardsOn(ctx.board));
}

// Those that are not finished go where the user put their parent. A build brings them back with it.
export async function followParents(o: CycleOptions, ctx: Ctx): Promise<void> {
  for (const subTicket of ctx.subTickets.filter(({ column }) => NOT_FINISHED_IN.includes(column))) {
    const parent = ctx.cards.find((card) => isPieceOf(card, subTicket.description));
    if (parent === undefined || !KEPT_BY_USER.has(parent.column)) continue;
    const why = `${parent.ticket} is in ${parent.column}, and this sub-ticket goes with it`;
    await onSubTicket(o, subTicket, () => moveSubTicket(ctx, subTicket, parent.column, why));
  }
}

// What fails is a note, and the next poll tries again: neither the parent nor another card waits for it.
export async function onSubTicket(o: CycleOptions, subTicket: Card, work: () => Promise<void>): Promise<void> {
  await onCard(o, subTicket.ticket, () => unlessItFails(o, subTicket, work));
}

// The user may have moved it since the board was read, and then it stays where they put it.
export async function moveSubTicket({ board }: Ctx, subTicket: Card, to: string, why?: string): Promise<void> {
  if ((await board.columnOf(subTicket.id)) !== subTicket.column) return;
  await board.moveCard(subTicket.id, to, why);
  subTicket.column = to;
}
```

##### 4.2 `lib/team/sub-ticket-columns.ts` (new)

```ts
import type { Card } from '../board.ts';
import { onCard } from '../watch/forbidden.ts';
import { moveSubTicket, onSubTicket, refresh } from '../watch/sub-tickets.ts';
import type { Ctx } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import type { Build } from './build.ts';
import { piecesOf, type Piece } from './core/decisions/pieces.ts';
import { alsoTold } from './core/ticket/story-changes.ts';
import { wasLastMovedByTemper } from './moved-on.ts';

type PieceWithTicket = Piece & { ticket: string };

const COLUMN_OF: Record<Piece['state'], string> = {
  waiting: COLUMN.ready,
  'being-built': COLUMN.inProgress,
  done: COLUMN.done,
};
const IN_ORDER: readonly string[] = [COLUMN.ready, COLUMN.inProgress, COLUMN.done];
// In any other column, the user put it there.
const PUT_THERE_BY_TEMPER: readonly string[] = [COLUMN.backlog, ...IN_ORDER];

// Puts each sub-ticket in the column of its piece, also when an earlier move was lost.
export async function moveSubTickets(build: Build, ctx: Ctx): Promise<void> {
  const { o, progress, phase, ending } = build;
  if (phase.kind === 'finished' || ending !== null) return;
  const pieces = (piecesOf(progress) ?? []).filter((piece): piece is PieceWithTicket => piece.ticket !== null);
  await sayWhichAreGone(build, ctx, pieces);
  for (const { ticket, state } of pieces) {
    const to = COLUMN_OF[state];
    const subTicket = ctx.subTickets.find((one) => one.ticket === ticket);
    if (subTicket === undefined || subTicket.column === to) continue;
    await onSubTicket(o, subTicket, async () => {
      if (await mayMove(build, ctx, subTicket, to)) await moveSubTicket(ctx, subTicket, to);
    });
  }
}

// Out of Backlog and Done, and back to Ready, only when temper itself put it there: the user's move stands.
async function mayMove({ o }: Build, { board }: Ctx, { id, column }: Card, to: string): Promise<boolean> {
  if (!PUT_THERE_BY_TEMPER.includes(column)) return false;
  const goesForward = IN_ORDER.includes(column) && IN_ORDER.indexOf(column) < IN_ORDER.indexOf(to);
  return goesForward || wasLastMovedByTemper(o, board, id);
}

async function sayWhichAreGone(build: Build, ctx: Ctx, pieces: readonly PieceWithTicket[]): Promise<void> {
  const { o, card, ticket } = build;
  const inWords = (one: string) => `${one} is no longer on the board. temper still builds its part`;
  const isSaid = (one: string) => ticket.story().steps.some(({ text }) => text === inWords(one));
  const isMissing = (one: string) => ![...ctx.subTickets, ...ctx.cards].some((listed) => listed.ticket === one);
  const isGone = (one: string) => isMissing(one) && !isSaid(one);
  const unfinished = pieces.filter(({ state }) => state !== 'done').map((piece) => piece.ticket);
  if (!unfinished.some(isGone)) return;
  await onCard(o, card.ticket, async () => {
    // A listing comes in pages, and a card can fall between two of them.
    await refresh(ctx);
    const gone = unfinished.filter(isGone);
    if (gone.length > 0) await ticket.tryToWrite(alsoTold(ticket.story(), o.now(), gone.map(inWords)));
  });
}
```

##### 4.3 The changes in files that exist

The diff of the copy. `claim.ts` does not change.

```diff
--- a/lib/board.ts
+++ b/lib/board.ts
@@ -1,5 +1,5 @@
 import { KaneoError, type Client } from './kaneo.ts';
 import { BOT_RIGHTS, BOT_ROLE } from './rights.ts';
-import { COLUMN, COLUMNS, LABELS, goMoves, nextCard as pickNext } from './workflow.ts';
+import { COLUMN, COLUMNS, LABELS, goMoves, nextCard as pickNext, separateSubTickets } from './workflow.ts';
 
 export type Card = {
@@ -508,5 +508,5 @@
 
   async function nextCard() {
-    return pickNext(await listCards());
+    return pickNext(separateSubTickets(await listCards()).cards);
   }
 
--- a/lib/team/card-build.ts
+++ b/lib/team/card-build.ts
@@ -39,4 +39,5 @@
 import { stoppedInWords } from './stop-in-words.ts';
 import { deleteLocalFiles } from './stopped-cards.ts';
+import { moveSubTickets } from './sub-ticket-columns.ts';
 import { isHandedOver, sayHandedOver } from './temper-steps.ts';
 import { whatItWaitsFor } from './waiting-for-claude.ts';
@@ -125,4 +126,5 @@
     backUp: () => backUpWhileBuilding(build, claimedOn),
     tick: (newest) => tick(build, newest),
+    moveSubTickets: (newest) => moveSubTickets(build, newest),
     stop: (newest, why, steps) =>
       stopNow(build, newest, { kind: 'block', needs: needsWhenCutOff(build, whoIsAtWork(build), why) }, steps),
--- a/lib/team/core/ticket/sub-ticket.ts
+++ b/lib/team/core/ticket/sub-ticket.ts
@@ -18,4 +18,8 @@
 }
 
+export function isTextOfSubTicket(description: string): boolean {
+  return FIRST_LINE.test(firstLineIn(description));
+}
+
 export function firstLineIn(description: string): string {
   return description.split('\n')[0].trim();
--- a/lib/team/moved-on.ts
+++ b/lib/team/moved-on.ts
@@ -1,3 +1,3 @@
-import { sameColumn, type Card, type Comment } from '../board.ts';
+import { sameColumn, type Activity, type Board, type Card, type Comment } from '../board.ts';
 import type { Ctx, CycleOptions } from '../watch/types.ts';
 import { COLUMN } from '../workflow.ts';
@@ -15,9 +15,17 @@
   if (stoppedAt === null) return false;
   const inProgress = (await board.columns()).find(({ name }) => sameColumn(name, COLUMN.inProgress))?.slug;
-  const lastMove = (await board.history(card.id))
+  const lastMove = await lastMoveOf(board, card.id);
+  if (lastMove === undefined || inProgress === undefined) return false;
+  return lastMove.eventData?.newStatus === inProgress && Date.parse(lastMove.createdAt) > stoppedAt;
+}
+
+export async function wasLastMovedByTemper({ keys }: CycleOptions, board: Board, cardId: string): Promise<boolean> {
+  return (await lastMoveOf(board, cardId))?.userId === keys.botUser()!.id;
+}
+
+async function lastMoveOf(board: Board, cardId: string): Promise<Activity | undefined> {
+  return (await board.history(cardId))
     .filter(({ type }) => type === 'status_changed')
     .toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
     .at(-1);
-  if (lastMove === undefined || inProgress === undefined) return false;
-  return lastMove.eventData?.newStatus === inProgress && Date.parse(lastMove.createdAt) > stoppedAt;
 }
--- a/lib/watch/boards.ts
+++ b/lib/watch/boards.ts
@@ -1,4 +1,4 @@
 import { createBoard, listSeen } from '../board.ts';
-import type { Card, LinkedBoard } from '../board.ts';
+import type { LinkedBoard } from '../board.ts';
 import { redact } from '../events.ts';
 import { withoutKnownType } from '../team/core/decisions/stops.ts';
@@ -13,4 +13,5 @@
 import { openClone } from './clone.ts';
 import type { Cloned } from './clone.ts';
+import { cardsOn } from './sub-tickets.ts';
 
 export async function blockUntyped(o: CycleOptions, ctx: Ctx): Promise<void> {
@@ -68,7 +69,7 @@
     fetch: o.fetch,
   });
-  let cards: Card[];
+  let listed: Pick<Ctx, 'cards' | 'subTickets'>;
   try {
-    cards = await board.listCards();
+    listed = await cardsOn(board);
   } catch (err) {
     if (!isForbidden(err)) throw err;
@@ -77,5 +78,5 @@
   }
   m.skipped.delete(project.id);
-  return { projectId: project.id, workspaceId: project.workspaceId, name, board, ...cloned, cards };
+  return { projectId: project.id, workspaceId: project.workspaceId, name, board, ...cloned, ...listed };
 }
 
@@ -101,6 +102,2 @@
   for (const id of m.skipped.keys()) if (!listed.has(id)) m.skipped.delete(id);
 }
-
-export async function refresh(ctx: Ctx) {
-  ctx.cards = await ctx.board.listCards();
-}
--- a/lib/watch/building.ts
+++ b/lib/watch/building.ts
@@ -15,4 +15,5 @@
 import { asPicked, writeStatus } from './status.ts';
 import { NO_STEPS, stepsOfStop } from './stop-steps.ts';
+import { refresh } from './sub-tickets.ts';
 import { refreshTimeAndCost } from './time-entries.ts';
 import type { CardBuild, Ctx, CycleOptions, Memo, Options } from './types.ts';
@@ -90,6 +91,7 @@
   await onBoard(o, m, ctx, async () => {
     // A board that sits this cycle out, as its clone is not ready, was not read: the card goes on all the same.
-    if (!ctxs.includes(ctx)) ctx.cards = await ctx.board.listCards();
+    if (!ctxs.includes(ctx)) await refresh(ctx);
     status = statusAfter(o, m, build, await build.tick(ctx));
+    await build.moveSubTickets(ctx);
     if (build.isFinished() && !wasFinished) await showOnInitiative(o, m, ctx, build.card);
   });
@@ -162,5 +164,5 @@
   try {
     // No cards: where the card is now is asked of Kaneo.
-    await build.stop({ ...claimedOn, cards: [] }, why, steps ?? NO_STEPS);
+    await build.stop({ ...claimedOn, cards: [], subTickets: [] }, why, steps ?? NO_STEPS);
     steps?.returned();
   } catch (err) {
--- a/lib/watch/cycle.ts
+++ b/lib/watch/cycle.ts
@@ -20,5 +20,5 @@
 import { onBoard } from './forbidden.ts';
 import { handBackLeftovers } from './assignment.ts';
-import { blockUntyped, openBoards, refresh } from './boards.ts';
+import { blockUntyped, openBoards } from './boards.ts';
 import { upkeepAll } from './pr-upkeep.ts';
 import { projectPrs } from './project-prs.ts';
@@ -32,4 +32,5 @@
 import { pausedNow } from './pause.ts';
 import { safetyNetReady } from './safety-net-ready.ts';
+import { followParents, refresh } from './sub-tickets.ts';
 
 // An idle watcher signs in this often, to accept the bot's invites; a busy one signs in for each session's key.
@@ -58,4 +59,5 @@
   await resumeInitiatives(o, ctx);
   await projectBlocks(o, ctx);
+  await followParents(o, ctx);
 }
 
--- a/lib/watch/time-entries.ts
+++ b/lib/watch/time-entries.ts
@@ -3,4 +3,5 @@
 import { timeAndCostTable, withTimeAndCost } from '../time-cost.ts';
 import { topOf, treeOf } from '../workflow.ts';
+import { cardsOn } from './sub-tickets.ts';
 import { firstLine } from './text.ts';
 import type { Ctx, Memo, Options } from './types.ts';
@@ -31,5 +32,5 @@
   if (top?.type !== 'initiative') return;
   try {
-    const cards = await ctx.board.listCards();
+    const { cards } = await cardsOn(ctx.board);
     const initiative = cards.find((c) => c.id === top.id);
     if (!initiative) return;
--- a/lib/watch/types.ts
+++ b/lib/watch/types.ts
@@ -76,4 +76,6 @@
   main: string;
   cards: Card[];
+  // Each belongs to the parent that temper split, and is never in `cards`.
+  subTickets: Card[];
   dirty?: boolean;
   refused?: boolean;
@@ -85,4 +87,6 @@
   backUp(): Promise<void>;
   tick(ctx: Ctx): Promise<'working' | 'moved-on' | 'finished'>;
+  // Puts those of a split card in the columns of their pieces.
+  moveSubTickets(ctx: Ctx): Promise<void>;
   // `why`: the error that ends the watcher, if one does.
   stop(ctx: Ctx, why: string | null, steps: StopSteps): Promise<void>;
--- a/lib/workflow.ts
+++ b/lib/workflow.ts
@@ -1,4 +1,5 @@
 // The board's workflow rules, on plain card arrays; board.ts only talks to Kaneo.
 import type { Card } from './board.ts';
+import { isTextOfSubTicket } from './team/core/ticket/sub-ticket.ts';
 
 export const COLUMN = Object.freeze({
@@ -28,4 +29,17 @@
 const doneIds = (cards: Card[]) => new Set(cards.filter((c) => c.column === COLUMN.done).map((c) => c.id));
 
+// A sub-ticket is its parent's to build, so no rule below may see one. A card that waits for one is free once that is Done.
+export function separateSubTickets(all: Card[]): { cards: Card[]; subTickets: Card[] } {
+  const subTickets = all.filter(isSubTicket);
+  const done = doneIds(subTickets);
+  const cards = all.filter((card) => !isSubTicket(card))
+    .map((card) => ({ ...card, blockedBy: card.blockedBy.filter((id) => !done.has(id)) }));
+  return { cards, subTickets };
+}
+
+// Without a type, temper has made it and not labelled it yet.
+const isSubTicket = ({ labels, type, description }: Card) =>
+  labels.includes(LABEL.subTicket) || (type === null && isTextOfSubTicket(description));
+
 export function topOf(card: Card, cards: Card[]) {
   const byId = new Map(cards.map((c) => [c.id, c]));
```

##### 4.4 Order of steps

1. `separateSubTickets`, `isTextOfSubTicket` and `nextCard`, with their pure tests.
2. `Ctx.subTickets`, `cardsOn`, `refresh`, and the readers of the board. Then the tests "left alone" and the kill with one in Ready.
3. `lastMoveOf` and `wasLastMovedByTemper`.
4. `moveSubTickets`, `CardBuild.moveSubTickets`, `tickBuild`, with the test of the module. Bring the two builds made by hand up to date.
5. `followParents`.
6. The whole-watcher tests. Run each changed test file once in full. Commit `feat(TEMPER-127): move sub-tickets along with their parent`.

##### 4.5 Tests, each seen failing

"Breaks with" names one change to the code that the test must catch.

**Tests that are there already and must change**
- `test/watch-sub-tickets.test.mjs:23` expects both sub-tickets in Ready while Engineer 1 runs. The first is in In Progress now, the second in Ready.
- `test/watch-beside-landing.test.mjs:144` and `test/watch-upkeep.test.mjs:78` make a build by hand: both need `moveSubTickets: async () => {}`.
- `buildRig` calls `build.tick` and not `tickBuild`, so the whole builds on it stay as they are.

**Pure: `workflow.test.mjs`**
- `separateSubTickets`: by the label, also without a parent; by the first line when there is no type; not by the first line when there is a type. Breaks with: only the label; the first line for every card.
- A card that waits for a sub-ticket is in `buildQueue` once that is Done and not before; one that waits for another card as well stays out. Breaks with: `blockedBy` left as it is.
- A Story that a person put under a parent stays in `cards`.

`board.test.mjs`: `nextCard` passes over a sub-ticket in Ready.

**The module on the fake Kaneo: `team-sub-ticket-columns.test.mjs` (new), a few seconds.** Use the rig of `team-sub-tickets.test.mjs`, with a build of `{ o, card, progress, phase, ending, ticket }`, `o.keys.botUser()`, and one client for the bot and one for the user, so that the history has two names.
- Each row of the table "When a move is due", with the last move by the bot and by the user. Breaks with: no look at the history; the history asked for a forward move of one that the user brought back.
- All in place: no request at all. Count them.
- The user moves it between the listing and the move: it stays. Breaks with: no `columnOf`.
- The move is made and its answer is lost: the next call makes no second move.
- 400, 500 and a deleted card on the first one: a note, and the second one is moved. An outage (no answer) is thrown. Breaks with: `unlessItFails` or `onCard` left out.
- Missing from one listing: no word on the parent, and it is moved. Missing from two: one line in STATUS, also after a second call and with a new `cardTicket` from the saved story. A finished piece that is gone: no line. One without the label `sub-ticket`: no line and no second listing.
- A build with an ending, a finished one, a card without a split, and one before `split-made`: no request.

**The whole watcher, in files of their own. Each `setup` needs its own `test`: `afterEach` closes only the last fake, and the file then never ends.**

`watch-sub-tickets.test.mjs` (there already, about 20 s)
- New: killed with the first one in Ready. At the next start only the parent is Blocked, there is one NEEDS YOU on the board, and Ready brings it on. Breaks with: `openBoard` reading `listCards`.

`watch-sub-tickets-left-alone.test.mjs` (new, about 10 s)
- One sub-ticket in each of the eight columns, with the parent Blocked, In Review and gone, three tests; six polls with a new start in between: every column, the comments, the assignees and the history are as before, and no session ran. Breaks with: any reader that skips the one function.
- An unlabelled sub-ticket without a type in Ready is not Blocked, and a card without a type beside it is.
- A Story that a person put under a card is Blocked as today.
- A card that waits for a sub-ticket in Ready is not claimed, and is claimed once that is in Done. One that waits for the parent is not claimed while the parent is In Review, and is once it is in Done.

`watch-sub-ticket-columns.test.mjs` (new, about 60 s)
- A whole build of two pieces: the columns of KAN-2 and KAN-3 are, in this order, "In Progress, Ready" (Engineer 1 and Reviewer 1), "Done, Ready", "Done, In Progress" (Engineer 2 and Reviewer 2) and "Done, Done", the last before the Tech writer starts.
- Killed after the review of task 1 is on the card and before the move to Done (`killedWhen`, on PROGRESS with the clean review): the parent is Blocked, then Ready, and KAN-2 goes to Done.
- Kaneo refuses every later move of KAN-2 with 500: piece 2 is built, with one note.
- The user deletes KAN-3 while Engineer 1 works: one line on the parent, also after more polls, and Engineer 2 starts.

`watch-sub-tickets-with-parent.test.mjs` (new, about 30 s)
- The user takes KAN-3 to Backlog; then the parent goes to Backlog and back to Ready: KAN-2 goes along and comes back, and KAN-3 stays. Breaks with: no look at the history.
- The parent to Done and back, with a new start of temper in between.
- The parent moved to Backlog while temper is off: the sub-tickets follow at the first poll.
- A parent that is in Done with one sub-ticket in Backlog, one in Grilling and one in In Progress: only the last goes to Done.

The seconds are from my throwaway runs on the Mac or estimated from them. All stay far under 3 minutes. Three new watcher files and one module file move the CI split: estimate it with `fit/around.mjs` before the push.

##### 4.6 What task 7 leaves to task 8, and what it may not

**May be left, as nothing is released in between:**
- A user's move changes nothing in the build. The piece is still planned, built and counted, and the ticket stays where the user put it.
- After its own move temper does not read the history again. Between `columnOf` and the move there are three requests, and a user's move in that time is lost.
- The history is read at each poll for a piece that the user took out. The event `piece-moved` ends that.
- "Ready while it is being built" doesn't stop the role. temper moves it to In Progress again.

**May not be left:**
- Taking back a user's move to Backlog, Done or any column that is not temper's.
- A sub-ticket that is claimed, Blocked or restored by itself.
- A sub-ticket that fails and stops its parent.

**What task 8 finds**
- `ctx.subTickets` with ids and columns of this poll, and `Piece.ticket` to match them.
- `wasLastMovedByTemper` and `lastMoveOf` in `moved-on.ts`. A move by `followParents` is the bot's, so it is never taken for "left out".
- One place where a user's move is seen: `mayMove` gives false. There, or before it, comes the event.
- `COLUMN_OF` is a `Record` of all states, so `held` and `left-out` don't typecheck until task 8 says that they have no column.
- `moveSubTickets` runs after the tick. Task 8's look at the user's moves must come before it, in `respondToBoardMoves` or at the start of the tick, so that a role is stopped in the same poll.
- Task 9: a sub-ticket that is gone is told by the line in STATUS, or by `columnOf` with an id from `ctx.subTickets`.


## Task 8: corrections after the attack on its design and a second check of it

They win over the text of task 8 in plan.md. Task 8 is built in two parts, 8a and 8b.

### Part 8a: build a split card without a piece

#### 2. Serious findings that this part corrects

**S1. Counting by place gives a plan to the wrong piece.** KAN-3 (piece 2) is left out while piece 1 is built. The next plan is for piece 3, but it would count as the plan of piece 2. Correction: a fold over the events (`tracksIn`). Each plan belongs to the first piece that was to be planned at that moment.

**S2. A piece that comes back with its old tasks goes on with rounds of code that is gone.** Correction: the unfinished tasks of a piece that is taken out are dropped for good and keep their numbers in the plan. A piece that comes back is planned again.

**S2b. The Tech lead can't know that.** KAN-2 is back, and the plan still has task 1 for its criterion. Nothing tells the Tech lead that nobody builds task 1, so they can report the plan as it is, are refused twice ("no task of the piece covers C1"), and the card stops for nothing. Correction: the note of a split card names the dropped tasks.

**S3. The move alone doesn't close the talk.** The Engineer of the piece was paused, had an open question or had a full memory. The next role would inherit that round, or `mustBeAtWork` throws. Correction: a second event, `piece-dropped`, written once the code is out. It empties the talk.

**S5. The undo misses a task of which only a failing test is committed.** No event names that task. Correction: `startOfTasks` takes the start commit of the round that goes on.

**S6. Files that hold other work too.** Blocking each time would Block for ever. "The user moved the card to Ready after the move" is no proof that they were asked: temper is killed, or git fails, between the event and the undo, the card is Blocked as cut off, the user moves it to Ready, and half-done code would go into the pull request without a word. Correction: the line in STATUS that names the files is the proof. With no such line the card is Blocked and the line is written. With it, those files are left as they are and the rest is undone.

**S6b. The undo may take accepted work out.** After PROGRESS is damaged or a pull request is rebased, the walk finds the rounds again in the branch but not that task 1 was dropped long ago. The undo then goes from the start of task 1 to the newest commit, over the reviewed work of other pieces and fixes of the whole card. Correction: `commitsToKeep` has every accepted round on anything else, beside the commits of others. Such files are not undone, and those with both are asked about.

**S7. Names and coverage are one list.** Without the criteria of a left-out piece, the next plan is refused, because finished tasks still name them. Correction: `criteriaOfPlan` says what a task may name, and `criteriaThatCount` what QA and the Check go by.

**S8. No criterion is left.** The user takes out every piece. QA must report on at least one criterion, so it can never pass. Correction: the parent waits for a move of a sub-ticket.

**S14. A draft stays on the branch.** A Tech lead that is stopped while it plans KAN-3 can have committed a draft. Correction: when a piece is dropped, plan and design go back to the last accepted text.

**S17. This part must typecheck by itself.** `COLUMN_OF` in `sub-ticket-columns.ts` is a `Record` of all states, so the new states `held` and `left-out` break it. Correction: they have no column, and `moveSubTickets` passes over them. This is in 8a, not in 8b.

#### 3. The corrected design

**What a move means, for both parts** (8b makes the events from it)

| The piece is | The user puts its sub-ticket in | Then |
|---|---|---|
| waiting | Backlog or Done | left out: the card is built without it |
| waiting | Grilling, Blocked, In Review, Testing | held: other pieces go on. When only held ones are left, the parent is Blocked and waits |
| being built or planned | Backlog or Done | the role stops, unfinished code comes out, the piece is left out |
| being built | another column temper doesn't build from | the role stops, the parent is Blocked and waits |
| being planned | another column temper doesn't build from | the planning is dropped, other pieces go on |
| being built | Ready | the role stops and starts again, and the sub-ticket goes to In Progress |
| waiting or being built | In Progress | nothing |
| held | Ready or In Progress | back |
| held | Backlog or Done | left out |
| left out | Ready or In Progress | back, and planned again |
| left out, and the docs of the parent have begun | Ready or In Progress | it stays there, the parent's STATUS says once that it is too late, and temper goes on without it |
| left out | anything else | nothing |
| finished | anything | nothing, and it stays there |

**Rulings**

- `Ruling:` a piece that comes back after its code was taken out is planned again. Costs one more session of the Tech lead.
- `Ruling:` tasks of a left-out piece that were already reviewed stay in the branch. Only unfinished ones come out. The pull request says which piece was taken out before it was finished.
- `Ruling:` dropped tasks stay in the plan with their numbers, and nobody builds them.
- `Ruling:` Ready on a sub-ticket does not answer a question that is open on the parent. Taking the piece out does end that question.
- `Ruling:` when no criterion is left, the parent waits for the user and is not finished with nothing.
- `Ruling:` (coordinator) a sub-ticket that comes back after the docs have begun stays where the user put it. The parent's STATUS says once that it is too late. temper moves it nowhere.
- `Ruling:` files that hold other work too are asked about once. After Ready they stay as the user left them.
- `Ruling:` a finished sub-ticket stays where the user puts it, also when the parent later goes to Backlog or Done.
- `Ruling:` of the unfinished ones, only those that temper itself put where they are follow the parent to Backlog or Done. One that the user put there stays. This replaces task 7's ruling "one that the user drags out goes back".
- `Ruling:` a deleted sub-ticket holds nothing up: its piece is built.
- `Ruling:` a new `WayOn`, `'sub-ticket'`.

**Files**

| File | Holds |
|---|---|
| `core/decisions/history.ts` | `PieceMoved`, `PieceDropped`, `workerIn`, `droppedTasks` |
| `core/decisions/pieces.ts` | the fold (`tracksIn`), the states `held` and `left-out`, `pieceToDrop`, `piecesInTheWay`, both lists of criteria |
| `core/decisions/piece-steps.ts` (new) | which step a move brings first, and its NEEDS YOU |
| `core/decisions/unfinished-tasks.ts` (new) | where the undo starts, and which commits it must keep |
| `drop-piece.ts` (new) | takes the unfinished work out of the branch, and gives the event |
| `own-changes.ts` | `changesToUndo`: files with only that work, and files with other work too |
| `card-worktree.ts` | `undoFiles`, in one commit |
| `core/ticket/story-changes.ts` | `isTold`: whether STATUS has a line already |
| `core/retry-note.ts`, `core/types.ts` | the note says what was taken out, and which tasks are dropped |
| the others | read and write the two events, and leave out dropped tasks |

**PROGRESS lines, read back exactly**
```
- you: took KAN-3 out
- you: took KAN-3 out, while it was being planned
- you: put KAN-3 on hold
- you: brought KAN-3 back
- temper: dropped no task of KAN-3
- temper: dropped task 2 3 of KAN-3, <commit>..<commit>
```

**The undo.** Files: what changed between the start of the first unfinished task and HEAD, without `.scratch/`, main's changes and `commitsToKeep`. Each goes back to that start commit. Finished tasks came before it, so their work in a shared file stays. A rename is one deleted and one added file, and both are put right. Order: ask if needed → one undo commit → plan and design back → the event. Killed anywhere in it, the next go does the rest, and a second undo finds nothing to do. Never `git revert`.

**Which step comes first** (`nextStep`): the Architect's look at a lost place, then `drop-piece`, then `wait-for-sub-ticket`, then everything as before.

The code, as a diff on 21117c30 (code of 8a64cd0e):

(The code is in the branch.)

#### 4. Order of steps

1. `history.ts`, `progress.ts`, `read-progress.ts`, `walk-the-chain.ts`: the events, written, read and walked. The test helpers `going-on.ts` and `follow-card.ts`.
2. `pieces.ts`, `split-checks.ts`, `plan.ts`, `round.ts`, and `sub-ticket-columns.ts`: states, criteria, plan checks, no column for the new states.
3. `piece-steps.ts`, `next-step.ts`, `questions.ts`, `ways-on.ts` and the small switches.
4. The note, the review record, the estimates.
5. `story-changes.ts` (`isTold`), `unfinished-tasks.ts`, `own-changes.ts`, `card-worktree.ts`, `drop-piece.ts`, `build-phases.ts`.
6. Each changed test file once in full, then the commit.

#### 5. Tests, each seen failing

"Breaks with" names one change to the code that the test must catch.

`test/team-pieces.test.ts`, pure, three pieces:
- Piece 2 left out while piece 1 is built: the next plan is piece 3's. Breaks with: counting by place.
- Piece 2 held and back after piece 3: planned last, and each task belongs to its piece. Breaks with: counting by place.
- Piece 2 half built, out, dropped and back: planned again with new numbers, and the old task is not built. Breaks with: no `isToPlan` after a drop.
- Left out and not dropped yet, then back: it goes on with its old round. Breaks with: `isToDrop` left on.
- Out or held while it is planned, and back later. Breaks with: `wasBeingPlanned` ignored.
- Held half built: `wait-for-sub-ticket` with that piece. Held while waiting: the others go on. Only held ones left: `wait-for-sub-ticket` with all. Breaks with: every held piece in the way.
- All out: `wait-for-sub-ticket`, never QA. Breaks with: no `isNothingLeft`.
- One built and the others out: goes to the Tech writer, and only its criteria count.
- Left out with an open question, a paused round and a full memory: the next role starts a new round. Breaks with: `piece-dropped` that leaves the talk.
- An open look of the Architect goes before the drop. Breaks with: no `isLookOpen`.

Other pure tests:
- `team-walk-the-chain.test.ts`: the same next step after each case above. A `piece-dropped` with a commit that is gone is refused with its name.
- `team-progress.test.ts`: each of the six lines, there and back. Breaks with: "no task" or the range missing.
- `team-split-checks.test.ts`, `team-plan.test.ts`: a plan may keep the criteria of a left-out piece's finished task. A changed or missing dropped task is refused. A piece that is back needs a task that is not dropped.
- `team-review-record.test.ts`: the left-out piece is named with its criteria, and rounds of dropped tasks are not there (story 38c).
- `team-note.test.ts`: the note says that the piece was taken out, and names the dropped tasks. Without any there is no such line.
- `team-unfinished-tasks.test.ts` (new): the start with an Engineer's round, a full memory, and only a stop. `commitsToKeep`: others, a round on another task, on the whole card; never those of the unfinished tasks. Breaks with: only the commits of others.
- `team-stops.test.ts`: files that are not committed, with the way on `sub-ticket`.

`test/team-sub-ticket-columns.test.mjs`: a held and a left-out sub-ticket are moved nowhere, with no request. A left-out one that is gone from the board is not said.

`test/team-drop-piece.test.mjs` (new), on a real git repo, with the events put in by hand:
- Only a failing test is committed: it is gone. Breaks with: `isStarted`.
- A rename, a deleted file, and a name with brackets and spaces are as before. Breaks with: no `--literal-pathspecs`.
- A file that a finished task changed too, before, keeps that task's work. Breaks with: an undo from the piece's first task.
- A task that was split after a full memory: everything since its first session comes out.
- Another task was finished after the unfinished one began: its files stay. Breaks with: `commitsToKeep` with only the commits of others.
- A user's commit on the same file: Blocked with the file named, and the line in STATUS. After Ready the file stays, the rest is undone, and nobody is asked again, also after a new start.
- The same, but `retried` comes between the move and the undo without that line: it is still asked. Breaks with: any Ready counts as the answer.
- Main merged in between: main's changes stay.
- Done twice: no second commit.
- A draft of the plan is put back to the accepted text.

Part 8a needs no whole-watcher test: nothing makes the events yet.

#### 6. What part 8b gets

- The events `piece-moved` and `piece-dropped`, the states `held` and `left-out`, and the steps `drop-piece` and `wait-for-sub-ticket`.
- `asksForSubTicket(options)` recognises this NEEDS YOU on a card. `pieceName`, `subTicketNeeded` through `askUser`, `isTold`.
- The way on `'sub-ticket'`. In 8a only Ready on the parent brings such a card on.
- `wasLastMovedByTemper` stays in use until 8b replaces it.


### Part 8b: the user's moves

#### 2. Serious findings that this part corrects

**S4. The event in front of the stop.** When the move is recorded while its own role runs, `stopped` comes after it and opens the round again. Correction: the role is stopped first, and the event is written at the next `between`. Moves of other pieces are recorded at once and stop nobody.

**S9. "Back" at the wrong moment.** KAN-3 comes back while the Tech lead plans KAN-4, and takes over that plan. Correction: during planning, "back" waits until the plan is there. Or it comes back once the docs have begun, and they would never cover it. Then it stays where the user put it, and the parent's STATUS says once that it is too late and that temper goes on without it. No event is written.

**S9b. The same after the build.** The user reads the pull request and drags KAN-3 to Ready. No build is there to say anything. Correction: `sayTooLateForFinished` looks at each poll in temper's own files, writes the line once and asks Kaneo nothing.

**S9c. The merge would move it.** The parent goes to Done, and `followParents` takes KAN-3 from Ready to Done with it, as if it were built. That is a user's move taken back. Correction: only a sub-ticket that temper itself put where it is follows its parent.

**S10. "Ready while it is built" stops the role at every poll.** Correction: temper moves the sub-ticket to In Progress first, and stops the role only when that worked.

**S11. A parent that is brought on from every Blocked state loops.** It is Blocked for a failed gate, a move of a sub-ticket brings it on, and it Blocks again with a new NEEDS YOU. Correction: only a parent that waits for a sub-ticket, or for an answer about the piece that is now taken out. The same pure `nextStep` that would Block it decides whether it is free. A user who moves the parent at that moment wins through the checks that exist (`canStillMove`, `isWhereTemperPutIt`).

**S12. "The newest move is the user's" loses the user's wish.** When temper has put a sub-ticket back, the newest move is the bot's. Correction: ask where a *person* last put it.

**S13. Two ways to stay Blocked for ever.** The user deletes the held sub-ticket. Or temper starts again, and nothing holds the parent any more. Correction: missing from two listings counts as back. The look at Blocked cards recognises this NEEDS YOU and holds the parent again.

**S15. A finished sub-ticket is put back in Done.** The user drags KAN-2 from Done to Ready, and the next poll moves it back. "Left where the user put it" can't simply mean "the user moved it last": a piece that the user brought back by dragging it to In Progress would then never get to Done. Correction: **temper puts a sub-ticket in Done once.** When its own newest move was already to Done, it moves it no more.

**S16. The same fault in `followParents`.** The parent is in Backlog and temper took KAN-3 along. The user puts KAN-3 in Ready, and it is moved away again at every poll. Correction: the rule of S9c. Kaneo is asked once, and the answer is kept in memory, as such a parent can be in Done for ever.

**Known and accepted, don't build more for them**
- Two moves between two polls: only the last place counts. A move just before the role's report: the report counts.
- Killed, or no answer from Kaneo, between temper's own move and its look at the history, with a move of the user in between: that move is lost.
- Killed after the role was stopped for a move and before the parent is claimed again: the parent is Blocked as cut off. Ready brings it on, and the move then counts (tried).
- If temper's move to In Progress failed, and the user had once dragged that sub-ticket to Ready, the role is started again once for nothing.
- The user drags an unfinished sub-ticket to In Progress by hand while its parent is in Done or Backlog: it can stay in In Progress after its piece is finished.
- The Tech writer could not start, so "too late" was said, and then the piece is accepted after all: it is built, and STATUS says that too.

#### 3. The corrected design

**What a move means**

| The piece is | The user puts its sub-ticket in | Then |
|---|---|---|
| waiting | Backlog or Done | left out: the card is built without it |
| waiting | Grilling, Blocked, In Review, Testing | held: other pieces go on. When only held ones are left, the parent is Blocked and waits |
| being built or planned | Backlog or Done | the role stops, unfinished code comes out, the piece is left out |
| being built | another column temper doesn't build from | the role stops, the parent is Blocked and waits |
| being planned | another column temper doesn't build from | the planning is dropped, other pieces go on |
| being built | Ready | the role stops and starts again, and the sub-ticket goes to In Progress |
| waiting or being built | In Progress | nothing |
| held | Ready or In Progress | back |
| held | Backlog or Done | left out |
| left out | Ready or In Progress | back, and planned again |
| left out, and the docs of the parent have begun | Ready or In Progress | it stays there, the parent's STATUS says once that it is too late, and temper goes on without it |
| left out | anything else | nothing |
| finished | anything | nothing, and it stays there |

**Rulings**

- `Ruling:` a piece that comes back after its code was taken out is planned again. Costs one more session of the Tech lead.
- `Ruling:` tasks of a left-out piece that were already reviewed stay in the branch. Only unfinished ones come out. The pull request says which piece was taken out before it was finished.
- `Ruling:` dropped tasks stay in the plan with their numbers, and nobody builds them.
- `Ruling:` Ready on a sub-ticket does not answer a question that is open on the parent. Taking the piece out does end that question.
- `Ruling:` when no criterion is left, the parent waits for the user and is not finished with nothing.
- `Ruling:` (coordinator) a sub-ticket that comes back after the docs have begun stays where the user put it. The parent's STATUS says once that it is too late. temper moves it nowhere.
- `Ruling:` files that hold other work too are asked about once. After Ready they stay as the user left them.
- `Ruling:` a finished sub-ticket stays where the user puts it, also when the parent later goes to Backlog or Done.
- `Ruling:` of the unfinished ones, only those that temper itself put where they are follow the parent to Backlog or Done. One that the user put there stays. This replaces task 7's ruling "one that the user drags out goes back".
- `Ruling:` a deleted sub-ticket holds nothing up: its piece is built.
- `Ruling:` a new `WayOn`, `'sub-ticket'`.

**Files**

| File | Holds |
|---|---|
| `piece-moves.ts` (new) | `newMoves`: what the user did since the last event. `isFreedByMove`: whether a Blocked parent goes on. `isTooLate` |
| `heed-moves.ts` (new) | `heedMoves`, called at the start of `tick`: records the moves, or stops the role |
| `build.ts`, `closing.ts` | the ending `go-on-afresh`: the parent stays in In Progress and is claimed again. `roundAtWork` |
| `moved-on.ts` | `columnByUser`, `columnByTemper`, `columnInBetween`. `wasLastMovedByTemper` goes |
| `sub-ticket-columns.ts` | Done only once; says once what came back too late |
| `watch/late-sub-tickets.ts` (new) | says the same for a parent that waits for its pull request |
| `watch/sub-tickets.ts` | `parentOf`, who follows the parent, the move in the same moment |
| `watch/user-moves.ts`, `restored-card.ts` | bring a parent on from Blocked, also after a new start |
| `workflow.ts` | `TO_BE_BUILT`, for the four places that need it |

**Kaneo requests**

| When | Requests |
|---|---|
| nothing moved | 0 |
| a piece left out long ago, or held | 0 |
| a sub-ticket that came back too late | the one write of STATUS, then 0, also after a new start |
| a sub-ticket newly in Backlog or Done | 3, until it is recorded at the same poll or the next |
| after each move by temper | 3 more, and 3 before the one to Done |
| a finished one that the user dragged to Ready, In Progress or Backlog | 3 a poll while the parent is built |
| an unfinished one beside a parent in Backlog or Done | 3 once |
| the parent is Blocked | 0, unless a move would really bring it on |
| an unfinished sub-ticket is missing from the list while the parent is Blocked for one | one more listing a poll |

The code, as a diff on part 8a. If 8a was built with other lines, put the same changes in by hand:

(The code is in the branch.)

#### 4. Order of steps

1. `board.ts`, `workflow.ts`, `moved-on.ts`, `watch/sub-tickets.ts` with `Memo` and `cycle.ts`, and `mayMove`: the user's move stands (S9c, S12, S15, S16).
2. `piece-moves.ts`, with the table "What a move means" as its test.
3. `build.ts`, `closing.ts`, `heed-moves.ts`, `card-build.ts`.
4. "Too late": `core/ticket/sub-ticket.ts`, `sub-ticket-columns.ts`, `watch/late-sub-tickets.ts`.
5. `restored-card.ts`, `user-moves.ts`: the Blocked parent.
6. The whole-watcher tests. Each changed test file once in full, then the commit.

#### 5. Tests, each seen failing

"Breaks with" names one change to the code that the test must catch.

`test/team-piece-moves.test.mjs` (new), with the fake board, a few seconds:
- The table "What a move means", state by column, moved by the user and by the bot. Breaks with: no look at who moved it.
- The number of requests for each row of that table. Breaks with: the history read for every piece.
- Back while another piece is planned waits, and counts once the plan is there. Breaks with: no `planned === null`.
- Kaneo answers 500 or 400: one note, no stop, and the move counts at the next poll.
- A held sub-ticket missing from one listing stays held, and missing from two is back.

`test/team-sub-ticket-columns.test.mjs`:
- A finished one that is dragged to Ready, In Progress and Backlog stays. Breaks with: the forward move of task 7.
- A piece that was brought back by a drag from Done to In Progress still gets to Done. Breaks with: "the user moved it last".
- The user's move in the same moment as temper's (the fake makes it just before temper's own `PUT`): the sub-ticket ends where the user put it. Breaks with: no `columnInBetween`.
- Too late, in Ready and in In Progress, with the docs begun: it stays, one line in STATUS, and a second call, a new `cardTicket` from the saved story, and a refused write (400) make no further request. Before the docs: no line. Breaks with: any move by temper; `isTold` or `keepUnwritten` left out.

`test/watch-late-sub-tickets.test.mjs` (new), a few seconds, with a story file made by hand:
- The parent is In Review, `now: done`, and KAN-3 was taken out: one line, once, also after a new start. A finished sub-ticket in Ready: no line. The parent in Done or Backlog, or being built: no line. Breaks with: any missing condition.

`test/watch-sub-tickets-with-parent.test.mjs`:
- One that the user takes out of Backlog beside its parent stays, and Kaneo is asked once. Breaks with: the rule of task 7.
- A left-out one in Ready stays there when the parent goes to Done. Breaks with: the same.
- With an edited first line it still follows the linked parent. With a text that names another card it doesn't follow the linked one. Breaks with: only the text, or only the link.

Whole watcher, in new files of their own, each under 3 minutes. Each `setup` needs its own `test`:
- `test/watch-piece-left-out.test.mjs`: left out while waiting, so QA and the Check go by the other criteria, also after a new start (story 38a). The pull request and STATUS say what was left out, and none of its half-done files are in the pull request (38c). Left out with an open question on the parent, so the card goes on.
- `test/watch-piece-held.test.mjs`: held half built, so the parent is Blocked and another card is built (38b). Back brings it on, also after a new start. Held while waiting, so the others are built. The only one left is held: Blocked. Deleted while held.
- `test/watch-piece-back.test.mjs`: brought back after the undo, built and reviewed. All out, then one back. Ready while it is built starts the role again exactly once.
- `test/watch-piece-too-late.test.mjs`: too late while QA works: it stays, the line is there once after four polls, after a kill and a new start, and after the parent goes to Done. No request about it at later polls. Breaks with: a move to Backlog, `followParents` of task 7.
- `test/watch-piece-killed.test.mjs`: killed right after the move is recorded with a shared file (it is still asked), before the undo commit, between commit and event, after the event, and after the role was stopped. Each time nothing half done is in the pull request, and there is one undo commit.

Report the seconds of each file: the controller shares the CI jobs out again after this part.

**The throwaway tests that passed on the copy.** A start for the files above, not to be committed as it is: names, helpers and asserts are to be made readable. 10 to 27 seconds each.

(The code is in the branch.)

#### 6. What tasks 9 and 10 get, and what is not built here

- Task 9 gets `piecesOf` with `held` and `left-out`, `pieceName`, and the lines "You took KAN-3 (…) out, …" on STATUS. The overview of sub-tickets on the parent and the details on each sub-ticket are its own.
- Task 10 gets the README text and the evals. The table "What a move means" is what the README has to say.


## Task 9: what task 4 leaves for it

- All blocks are `CardStory.fullMemory`. `withFullMemory` and `withResults` are pure, and the numbers in `see full: <n>` are those of one ticket's story.
- `memoryAtEnd` closes the block of a split from the Tech lead's own step, which is on the whole card. The block is on the ticket of the task that was split: call `withResults` with that ticket's story.
- `tellGoesOn` and `nearlyFull` write to `build.ticket`, and `estimatesFor` lists every unfinished task of the newest plan.

## Task 9: corrections after the attack on its design

Built in two parts, 9a and 9b. The code is in the commits.

### 2. Serious findings

**S1. Two stories in two files lose or double something.** Start notes have no `sessionId`, and a role that could not start has none in its report either, so "skipped when its story has that `sessionId`" can't tell a repeat. Killed after the sub-ticket's file and before the parent's, the cost is on one ticket only, and the next start knows no such step for the parent. Correction: one story, one file. The parent's lines and total are worked out from it at each write.

**S2. A sub-ticket that fails stops its parent.** `write` throws, so `advance` does the same phase again at each poll. The Engineer has finished, Kaneo gives 500 on KAN-2 only, and the card stands still for as long as that lasts. Correction: a failure on a sub-ticket never throws. It is marked as behind (`isBehind`), the parent goes on, and each later write tries it again.

**S3. The wrong sub-ticket for the Tech lead.** The Tech lead has planned KAN-3. At the save, `ticketsFor(build, 'card')` finds no piece to plan any more, so the start note is on KAN-3 and the report on the parent. After a kill it can't be known at all. Correction: the ticket is worked out once, at the announcement, and kept in the story (`roleOn`). Everything about that role reads it there.

**S4. Files on the sub-ticket.** An upload that fails with 500 throws, so S2 comes back through `attachHistory`. A deleted sub-ticket may take its files with it (I did not check the real Kaneo). Correction: files stay on the parent, and only their links are on the sub-ticket. `session-files.ts` does not change.

**S5. A split never closes its block.** The Engineer on task 1 (KAN-2) is full, and the Tech lead splits the task. That step is on `card`, so `withResults` runs on the parent's blocks and KAN-2 says "not known yet" for ever. Correction: whoever decides or answers something about a task works on the ticket of that task. The note names it (`about.task`). The special case then goes.

**S6. A label that stays for ever.** temper is killed while the Engineer works on KAN-2. `endLastBuild` looks at the parent's labels only. And a label that Kaneo does not take off at the end of a role throws in `sayRoleEnded`, and stops the parent. Correction: such a failure is a note, and each poll takes old `role:` labels off sub-tickets whose parent is not being built.

**S7. Numbers are wrong when details move.** `see full: 2` is stored text. When KAN-2 is deleted and its blocks go to the parent, that number names another block there. The same goes for `investigation: 1`. Correction: the full-memory text says "see the next block of the same role and task", and looks get their number again on the parent.

**S8. A deleted sub-ticket need not answer 404 to a new comment.** Only `columnOf` is known to give null. With a 500, its details would never get to the parent. Correction: after any failure temper asks `columnOf` once, and null counts as gone.

**S9. "Is at work" would need cleaning in five places.** Correction: a sub-ticket never says who is at work. Its STATUS says that the parent tells it.

### 3. Minor findings

- `card: KAN-1` would be the first line of INVESTIGATIONS on KAN-2. It must be `card: KAN-2`.
- `nearlyFull` gives the same `steps` back when there is nothing to tell. That must not mark the sub-ticket as behind, or it is written at every poll: compare by reference.
- When a sub-ticket is still behind at the last write of the parent, it stays so. The report is in the story file.
- A split card that is gone on with on another computer starts its details anew, as every card does.
- `tryToUnlabel` moves to `role-labels.ts`, as `cardTicket` would be over 60 lines.
- Minor findings 16 to 22 and 38 to 52 stand. None is made worse, and none is needed here.

### 4. The corrected design

Build it in two parts. **9a** puts the details on the sub-tickets. **9b** adds the list of sub-tickets to the parent's STATUS, and names the sub-ticket in a question. After 9a alone everything is right, only without those two.

#### What goes from the plan's text

- `ticketsFor(build, task)` with two `CardTicket`s and its own `SessionFiles`. There is one `CardTicket` for the card.
- "Two phases, skipped when its story has that `sessionId`", and "the start note goes the same way".
- "A stop, a cut-off and a restart clean 'is at work' on the sub-ticket": it is never there.
- Changes in `card-build.ts` and `story-changes.ts` (but for one `export`).

#### How it works

- `CardStory` gets `subTickets`, only on a split card: `roleOn` (the sub-ticket of the last role that started, or null) and `details` for each sub-ticket. An unsplit card has no such key, so its story, its file and its comments stay as they are. A story from before the update has none either.
- `whereRoleWorks(story, change)` makes a change on the details of `roleOn`, and the rest of that change (now, next) on the card.
- `cardTickets(...).write(story)` writes first each sub-ticket that is behind, then the parent. It gives the story back with what it learned: `isBehind: false`, or `isOnParent: true`.
- The parent's STATUS has its own steps and each step of a sub-ticket that has a cost, in the order of time, with `KAN-2: ` in front. So the total is the sum, and each step is stored once.

| Kaneo on the sub-ticket | Then |
|---|---|
| takes it | not behind any more |
| down for a while (500, no answer, 403, 429) | a note once. The parent goes on. The next write of any kind tries again |
| refuses for good, is deleted, or is not in two listings | `isOnParent`: all its details, old and new, are on the parent from now on |
| refuses the text itself for good | the parent refuses it as well, and it goes as on an unsplit card: a look is left out, a report Blocks the card. The move to the parent is then not kept |

| The piece is | Its details |
|---|---|
| held, left out or brought back | on the same sub-ticket, in whatever column |
| deleted while its role works | on the parent, with the start note |
| finished | stay. Later work on the whole card, upkeep and landing write to the parent only |

#### Rulings

- `Ruling:` files are kept on the parent, and the sub-ticket has the links.
- `Ruling:` a decision, an answer or a split about a task of a piece is a detail of that piece, whoever gives it. The plan has only its Engineer, its Reviewer and the Tech lead who plans it.
- `Ruling:` the report that splits the card and plans the first piece is on the parent.
- `Ruling:` a sub-ticket says: "KAN-1 says what happens now. Answer and comment there, as temper reads nothing that you write here". A user's comment on a sub-ticket has no effect, now as before. That is right by decision 5, as the parent is the only place where temper asks, and now the ticket says so.
- `Ruling:` time entries and the budget stay on the parent, as one total.
- `Ruling:` the text `see full: <n>` becomes `see the next block of the same role and task`, on every card.
- `Ruling:` a sub-ticket that Kaneo fails on to the very end stays behind, with a note in the log. Nothing polls for it.
- `Ruling:` the `role:` label is on the sub-ticket only, not on the parent too.

#### Order of steps, 9a

1. Tests for `split-story.ts`, seen failing, then `story.ts`, `investigations.ts`, `full-memory.ts`, `split-story.ts`.
2. `subTicketOfWork` in `piece-steps.ts`, with its tests.
3. `role-labels.ts`, `card-tickets.ts`, `card-ticket.ts`, `restored-card.ts`, with the tests of `team-card-tickets`.
4. The callers: `role-steps.ts`, `role-phases.ts`, `memory-on-card.ts`, `saved-looks.ts`, `cut-off-card.ts`.
5. `takeOldRolesOff` in `watch/sub-tickets.ts` and `cycle.ts`.
6. The whole-watcher tests. Each changed test file once in full. Commit `feat(TEMPER-127): keep each part's details on its sub-ticket`.

#### Order of steps, 9b

1. `pieces` in `story.ts`, `pieceLines`, and `pieceEntries` in `comments.ts`, with their tests.
2. `placeOnCard` takes `progress` in place of `events`, and all its callers.
3. `pieceAskedAbout`, `questionForUser`, `askUser`.
4. The whole-watcher tests. Commit `feat(TEMPER-127): list the sub-tickets on their parent`.

#### Tests, 9a, each seen failing

**`test/team-split-story.test.ts` (new, pure)**

| Test | Breaks with |
|---|---|
| an unsplit card's story gets no new key, and `storyOnParent` gives the same object | `roleWorksOn` that always gives `subTickets` |
| a change goes to the sub-ticket of the role, and now and next to the card | the whole change on one of them |
| a change that adds nothing marks no sub-ticket as behind (`nearlyFull` below 60%) | `isBehind: true` always |
| the parent has each step with a cost once, in the order of time, and its total is the sum, with an unknown cost too | steps without `inOrder`, or all steps |
| a sub-ticket on its parent brings all its steps, notes, reports and blocks | the filter on cost without `isOnParent` |
| looks of a sub-ticket on its parent are numbered on after the parent's own, also when the parent has none | `withLooksOf` without the new number |
| no text of a full memory has the number of another block | `see full: ` put back |

**`test/team-pieces.test.ts` (added):** `subTicketOfWork` gives the piece's ticket for its Engineer, its Reviewer, the Tech lead who plans it, a decision about its task and the split of its task. It gives null for the Architect, QA, a fix of the whole card, a task added after the pieces, and a card that is not split. Breaks with: only `task` looked at.

**`test/team-card-tickets.test.mjs` (new, a fake board)**

| Test | Breaks with |
|---|---|
| the sub-ticket is written first, then the parent | the other order |
| 500 on the sub-ticket: `write` does not throw, the parent is written, and the next write brings the sub-ticket up to date, also when the story is the same | `isOnTicket = true` always |
| a comment of which the answer is lost is on the sub-ticket once | a new writer at each write |
| 400 on the sub-ticket, or 500 with `columnOf` null: its details are on the parent, and nothing more is asked of the sub-ticket | no look at `columnOf`, or `isOnParent` not kept |
| a sub-ticket that is missing from one listing only is written | one listing |
| the parent fails after the sub-ticket was written: the repeat adds nothing to either | steps added from a changed story |
| a label that Kaneo refuses to set or take off on a sub-ticket throws nothing, and is tried again | `showRole` without `unlessKaneoFails` |
| the saved file of an unsplit card has the keys of `newStory` and no others | an empty `subTickets` in `newStory` |
| a saved story without the new part is written as before (Review Focus 5) | reading `details` without a default |

**`test/watch-split-card.test.mjs` (new, whole watcher, at most 4 tests a file as they are slow; use a second file)**

| Test | Breaks with |
|---|---|
| a card of 8 points from claim to pull request: each role's note and report is on its ticket and on no other, the cost on the parent is the sum, no `role:` label is left on any | `roleOn` not set, or not back to null for the docs |
| Kaneo fails on KAN-2 for ten polls: the parent goes on to `engineer 2`, has one line and one cost for the Engineer, and one good poll later KAN-2 has both reports once | `throw` in `writeSubTicket` |
| KAN-2 is deleted while its Engineer works: note and report are on the parent, once | S8, or `isOnParent` not kept |
| temper is killed once the report is on KAN-2: after the start the parent has the line once, KAN-2 has the report once, and nothing says "was cut off" | the file saved after Kaneo |
| temper is killed while the Engineer works: no `role:` label is left on KAN-2, and it has the log once | no `takeOldRolesOff`, or `story.reports` in `attachLogOfCutOffRole` |
| the memory of the Engineer on KAN-2 is full: its block there gets "task 1 became tasks 1 and 2", and the parent has no FULL MEMORY | `subTicketOfWork` without `about.task` |
| the user takes KAN-2 out while its Engineer works: the report is on KAN-2 in Backlog, and `engineer 2` starts | a ticket worked out anew at the end |

For the ten polls, answer 500 in `t.fetch` to each `/comment/` request whose path ends in the id of KAN-2 or of one of its comments. For the kill, use `killedWhen`. For the full memory: `'architect card': session(...architectOf(...TWO_TASKS, QUOTES))`, `'engineer 1': [FILLS_UP, [HANG]]`, `'tech-lead card': [splits(), splitsInto(2, TWO_TASKS[0], { ...QUOTES, criteria: 'C1' })]`.

**`test/team-saved-looks.test.mjs` (added):** a look at a role on a piece is on the sub-ticket with `card: KAN-2` first, and its cost is once on the parent. Breaks with: `ticket: card.ticket`.

**Existing tests that change:** the text `see full: <n>` in `team-full-memory-part.test.ts:148` and `watch-full-memory-on-card.test.mjs:98` and `:121`.

#### Tests, 9b, each seen failing

| File | Test | Breaks with |
|---|---|---|
| `team-ticket-comments.test.ts` | STATUS starts with a line for each sub-ticket, before "Now", with each of the five states, its cost, and "at least" for an unknown one; without `pieces` it is as before | lines after "Now" |
| `team-progress-on-card.test.mjs` | `placeOnCard` gives no `pieces` for an unsplit card, nor before the sub-tickets are made; a secret in a piece's name is not in `pieces` | `redactedAll` left out |
| `team-pieces.test.ts` | `pieceAskedAbout`: the Engineer on a task, the Tech lead who plans a piece, and null for QA and the Architect | |
| `team-stops.test.ts` | a question names its piece, with its markup shown as written; without a piece the text is as before | |
| `watch-split-card.test.mjs` | a question on KAN-3 Blocks the parent and names KAN-3, KAN-3 has no NEEDS YOU, and an `Answer:` on the parent brings the Engineer on | a question without `progress` |
| the same, in the test of the whole card | at the pull request both lines say `built`, with their costs | `pieces` missing in `handToLanding` |

**Existing tests that change:** `events` becomes `progress: { plan: null, events }` in `team-progress-on-card.test.mjs:289` and `watch-late-sub-tickets.test.mjs:26`.

### 5. Estimate

Counted from the code above, lines in `lib` added and taken out. None in `scripts`.

**Part 9a**

| File | Added | Out |
|---|---|---|
| `lib/team/card-ticket.ts` | 16 | 41 |
| `lib/team/card-tickets.ts` | 68 | 0 |
| `lib/team/core/decisions/piece-steps.ts` | 21 | 1 |
| `lib/team/core/ticket/full-memory.ts` | 3 | 2 |
| `lib/team/core/ticket/investigations.ts` | 12 | 1 |
| `lib/team/core/ticket/split-story.ts` | 102 | 0 |
| `lib/team/core/ticket/story-changes.ts` | 1 | 1 |
| `lib/team/core/ticket/story.ts` | 7 | 0 |
| `lib/team/cut-off-card.ts` | 14 | 9 |
| `lib/team/memory-on-card.ts` | 8 | 5 |
| `lib/team/restored-card.ts` | 2 | 1 |
| `lib/team/role-labels.ts` | 80 | 0 |
| `lib/team/role-phases.ts` | 9 | 4 |
| `lib/team/role-steps.ts` | 16 | 10 |
| `lib/team/saved-looks.ts` | 3 | 2 |
| `lib/watch/cycle.ts` | 2 | 1 |
| `lib/watch/sub-tickets.ts` | 14 | 1 |
| **Total** | **378** | **79** |

**Part 9b**

| File | Added | Out |
|---|---|---|
| `lib/team/build-phases.ts` | 1 | 1 |
| `lib/team/closing.ts` | 9 | 8 |
| `lib/team/core/decisions/piece-steps.ts` | 8 | 1 |
| `lib/team/core/decisions/stops.ts` | 5 | 3 |
| `lib/team/core/ticket/comments.ts` | 8 | 0 |
| `lib/team/core/ticket/split-story.ts` | 18 | 0 |
| `lib/team/core/ticket/story.ts` | 3 | 0 |
| `lib/team/finished-cards.ts` | 2 | 2 |
| `lib/team/heed-moves.ts` | 1 | 1 |
| `lib/team/progress-on-card.ts` | 16 | 7 |
| `lib/team/role-phases.ts` | 2 | 2 |
| `lib/team/role-steps.ts` | 1 | 1 |
| `lib/team/temper-steps.ts` | 1 | 1 |
| `lib/team/waiting-for-claude.ts` | 1 | 1 |
| **Total** | **76** | **28** |

About 45 of the lines of 9a only move from `card-ticket.ts` to `role-labels.ts`. No file gets over 400 lines: `role-phases.ts` has 315, `closing.ts` 287, `comments.ts` 279, `role-steps.ts` 276.

## Tasks 6 and 8: what the real Kaneo does (checked on the practice board, 2026-12-29)

Three cards were made for this on RIGTS and deleted again.

- Deleting a card also deletes its links, whether it was the parent or the child. A sub-ticket whose parent was deleted stays in its column with its labels, and has no parent (`parentId` is null).
- Making the same link a second time is refused with 409, `This relation already exists`, and no second link is made. So a repeat after a lost reply must look first, or take that 409 as done.
- Making a link to a deleted card is refused with 404, `Target task not found`. `columnOf` gives null for a deleted card.
- The history names who moved a card: 80 moves on the six newest practice cards, none without a `userId`, and two different users on each card, the bot and a person. Each move has `oldStatus`, `newStatus` and `createdAt`.
- The history shows a move at once: six moves in a row were each there at the first read, within 0.15 seconds. A new card has no move in its history.
- The answer to making a card has its `number` and its `id`.
