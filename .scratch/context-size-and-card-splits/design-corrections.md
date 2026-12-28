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

## Task 5: what task 2 leaves for it

- A report on a full task has no `points` and no `split`, so it can't split the card.
- The Tech lead's brief needs a short section on the note about a full memory.
