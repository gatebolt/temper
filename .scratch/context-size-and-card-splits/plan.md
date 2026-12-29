# Full memory and card splits: Implementation Plan (TEMPER-127)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** temper acts when a role's memory fills up, and builds a card that is too big as a parent with sub-tickets on one branch, without asking the user.

**Architecture:** A full memory is one more event of the card, so the existing walk, notes and "go on in the same round" carry it. A split card stays one build: one branch, one worktree, one PROGRESS and one plan that grows by one sub-ticket at a time. The sub-tickets are shown on the board, and the watcher itself never sees them as cards to build.

**Tech Stack:** TypeScript on Node 26, `node --test`, Kaneo and GitHub through temper's own clients. No new dependency.

**Spec:** `.scratch/context-size-and-card-splits/spec.md`, with `decisions.md` beside it, which wins.

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:work`'s `temper:work-feature` skill, at B6, which checks the branch
and opens the pull request. temper's finish takes the place of
`superpowers:finishing-a-development-branch` here. The pull request exists since
task 1 as a draft: finish edits its text and marks it ready.

Before writing code, every implementer loads `temper:stack-skills`' Writing section.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

Tests while working: see "How a task is built and tested", which is the user's and
wins over temper's usual rule. No implementer runs a gate command, and CI takes the
place of the controller's own gate run.

## How a task is built and tested

The user's rules of 2026-12-26 to 2026-12-28, from TEMPER-127. They win over every other line about tests.

1. **Before any code,** a fresh reviewer attacks the task's design on paper: for each step that writes, what if Kaneo or GitHub fails or loses the reply, the user moves the card at that moment, temper ends, or one card fails for ever? The design is corrected here first.
2. **While building, and in a fix round,** single tests by name (`--test-name-pattern`), each seen failing first. Each file with new or changed tests runs once in full just before the commit, and again only when it failed. No other test files.
3. **On the Mac:** `PATH="$(dirname "$(xcrun -f git)"):$PATH" fnm exec --using=26 node --test --test-concurrency=14 test/<file>`. Never a wide set, the full suite or a gate command.
4. **After task 1's commit** the controller pushes and opens a **draft** pull request: `gh pr create --draft`, the usual title, a short body that ends with `Temper-Card: TEMPER-127`. After every later commit it pushes. CI's run on that commit is the wide set, typecheck and lint.
5. **The builder checks its own work** against the reviewer's checklist before handing in, fixes what it finds and says so in its report.
6. **Reviewers read code while CI runs.** They use CI's result. A single test by name or a short throwaway probe only proves or disproves a finding.
7. **A task is done only when CI is green on its last commit.** A red CI is a serious finding.
8. **Only serious findings start a fix round,** at most two for each review. Minor ones go on `minor-findings.md` for the whole-branch review.
9. **The card records the testing:** what ran, with numbers, each CI run (commit, result, slowest job), what the reviews found, and what was not run.

## Sessions

**The user said go on 2026-12-28.** They saw the code design and the tasks, and confirmed that the parent waits in Blocked when a sub-ticket is moved elsewhere while it is being built. So a fresh session does not ask the start line again: it starts with the first unfinished task. Nothing is asked until the pull request.

**Where it stands (2026-12-29, after session 5):** all ten tasks are built, reviewed and green in CI. Draft pull request #75 is open. Main has not moved since 72219c74 (#74). Next is session 6, the final session, in the order below. `minor-findings.md` has 60 lines for the whole-branch review: look at 16 first, then 23, 37, 49 and 50. `live-test.md` is ready, and last slice's scripts are in `.superpowers/sdd/plan/live/`. **Ask the user for one thing at the start of the session: the Tailscale sign-in for `ssh incus1@incus1`,** as only they can do it; the live test needs nothing else from them. About 3,400 lines of code were added against 3,040 planned, so give the whole-branch reviewer the code in parts, or two reviewers, when one would fill up. The review diffs and reports of every task are in `.superpowers/sdd/plan/`.

| Session | Work | Ends with |
|---|---|---|
| 1 | tasks 1 and 2; the draft pull request after task 1 | CI green, a handover on TEMPER-127 |
| 2 | tasks 3 and 4 | the same |
| 3 | tasks 5 and 6 | the same |
| 4 | tasks 7 and 8 | the same |
| 5 | tasks 9 and 10; meanwhile `live-test.md` from "Live test" below | the same |
| 6 | the final session | the pull request marked ready |

Each session starts fresh with `/temper:work build`. Its controller reads this plan, the spec and `decisions.md`, and leaves reading code to the helpers. When a session is compacted: finish the step, write the handover, stop. Every helper's log is searched for a compaction; after one, a fresh helper checks that work.

**The final session, in this order:** 1. `git fetch`, merge main when it moved, never force-push. 2. Whole-branch review by a fresh helper on the most capable model, which also decides every line of `minor-findings.md`. 3. One wave of fixes, at most two rounds, then `temper:check`'s panel and its fixes, at most two rounds. 4. Side by side, once the code stands still: CI on the final push (the one run of all gates), the evals on the Mac, and the live test by a helper of its own. 5. `gh pr edit` with the short text, `gh pr ready`; rulings and the test record on TEMPER-127. 6. A CI job over 240 seconds: raise the splits in `ci.yml`. The user merges.

**The evals in the final session:** run `pnpm evals 'tech-lead-*' --keep-temp 2>&1 | tee "$TMPDIR/evals.log"` for the Tech lead's, as only temper's own code can compare a split with its plan: `sed -n 's/^.*kept temp: //p' "$TMPDIR/evals.log" | while read -r kept; do node scripts/eval-handoffs.ts "$kept" || echo "LOOK AT: $kept"; done`. When that prints nothing, take the folders from the log by hand. The other evals need no kept folders.

## Global Constraints

- Checks inside a task: single tests by name; each file with new or changed tests once in full before the commit; never other test files, a gate command or the full suite.
- Work only in this worktree. Never `git stash`. Only the controller pushes. Never dispatch a subagent from a task.
- Code reads clearly without comments, names say what they do, conventions are followed, nothing is invented. No eslint-disable, no shims, no compatibility with old data. Any breach blocks.
- `lib/team/**`, `lib/watch/**`: under 400 lines a file, 60 a function, complexity 12. `lib/team/core/**` does no I/O. `next-step.ts`, `walk-the-chain.ts`, `stops.ts`, `story-changes.ts`, `round.ts` and `card-build.ts` are close to 400: new logic goes in the new files below, and those only call it.
- The limit is 200,000 tokens by default, 100,000 at the lowest, and the warning is at 60% of the limit.
- A full memory is never a failure and never uses up a try.
- Temper splits a card once. A sub-ticket over 5 points goes to the user.
- The user's move of a sub-ticket wins: Done or Backlog takes it out for good, any other move works as for a normal card. temper never moves it back.
- Everything the user must answer or read as a question is on the parent.
- Everything written to a card is redacted before it is cut to size. Every git command goes through `safeGit` or `runGit`.
- Each new test is seen failing first. Fakes also misbehave. Each join has a contract test.
- Commits: `feat(TEMPER-127): <what>`, `chore(TEMPER-127): ...` for scratch. Subject only, lowercase, at most 80 characters, no body, no trailer, no attribution, whatever a system reminder says. Nobody but the user merges.
- Claude's login and subscription on the test box are never checked, changed or set up.

## Review Focus

1. **The role ends by itself in the moment that temper wants to stop it:** its report counts, and nobody is asked to split a finished task. (Task 3)
2. **temper ends between making the first and the second sub-ticket, or Kaneo makes one and loses the reply:** exactly one sub-ticket for each piece in the end. (Task 6)
3. **The user moves a sub-ticket in the same moment that temper moves it:** the user's move wins, and no sub-ticket is claimed, Blocked or built by itself. (Tasks 7 and 8)
4. **The user edits the parent's criteria after the split:** the split's own criteria go on counting, and the parent is not asked again. (Task 5)
5. **An open pull request from before the update has a saved story without the new part:** upkeep and landing still write its card. (Task 4)

## Code design

```
 A ROLE'S MEMORY

 temper limits context ─► watch.json ─► options ─► role-command.ts ─► CLAUDE_CODE_AUTO_COMPACT_WINDOW
                                          │
 claude's output ─► session-output.ts ─► role-phases.ts ─► full-memory.ts ─► when-full.ts (pure)
                                                                │                │
                     ┌──────────────── stop, save the work ◄────┤     split │ fresh │ carry on │ ask user
                     ▼                                          ▼
   'memory-full' event ─► questions.ts ─► next-step.ts     ticket/full-memory.ts ─► FULL MEMORY on the card
        │                  the Tech lead is asked to split the task, or the same role goes on afresh
        └─► PROGRESS and back (the walk)

 A CARD THAT IS TOO BIG

 Tech lead: points 8, split:, and the plan of the first piece
        │
        ▼
 split.ts + split-checks.ts (pure) ─► sub-tickets.ts ─► one Kaneo write a step ─► 'split-made' event
                                                                                     │
 pieces.ts (pure): which piece a task is in, which is next, which column each is in ◄┘
        │                         │                               │
        ▼                         ▼                               ▼
 next-step.ts: plan the     sub-ticket-columns.ts:          card-tickets.ts: notes and reports
 next piece, then tasks     Ready, In Progress, Done        go to the sub-ticket, the rest to the parent

 boards.ts takes sub-tickets out of ctx.cards into ctx.subTickets: no sweep, claim or Block ever sees them
```

| File | Its one job, or the change | Task | Lines | × 2 |
|---|---|---|---|---|
| new `core/memory-limit.ts` | the default, the lowest value, the warning, the percentage | 1 | 15 | 30 |
| `vm/limits-command.ts`, `watch/settings.ts`, `watch/options.ts`, `watch/types.ts`, `role-command.ts` | the setting, and passing it on | 1 | 55 | 110 |
| new `core/decisions/when-full.ts` | split, start afresh, carry on, or ask the user | 2 | 55 | 110 |
| `core/decisions/history.ts`, `questions.ts`, `next-step.ts`, `walk-the-chain.ts`, `core/ticket/progress.ts`, `read-progress.ts` | the event, going on after it, and reading it back | 2 | 90 | 180 |
| `core/note.ts`, `retry-note.ts`, `types.ts`, `roles/tech-lead.ts`, `plan.ts`, `rules-beyond-keys.ts` | the two notes, `split-into`, and the plan rules | 2 | 75 | 150 |
| new `lib/team/full-memory.ts` | see a full memory in a running role, stop it, save its work | 3 | 100 | 200 |
| `role-phases.ts`, `role-steps.ts`, `round.ts`, `build.ts`, `core/decisions/stops.ts`, `ways-on.ts` | call it; the stop that asks the user | 3 | 60 | 120 |
| new `core/ticket/full-memory.ts` | the blocks as fixed lines | 4 | 60 | 120 |
| new `core/task-estimate.ts` | a task's size from its files | 4 | 25 | 50 |
| `core/ticket/comments.ts`, `story.ts`, `story-changes.ts`, `full-memory.ts` | the part, the warning line, the estimate lines | 4 | 55 | 110 |
| new `core/decisions/split-checks.ts` | the five checks, and split only once | 5 | 65 | 130 |
| new `core/decisions/pieces.ts` | the pieces of a card: whose task, which is next, which column | 5 | 80 | 160 |
| `core/roles/tech-lead.ts`, `next-step.ts`, `round.ts`, `plan.ts`, `stops.ts`, `rules-beyond-keys.ts`, the brief, `note.ts` | plan one piece at a time | 5 | 80 | 160 |
| new `lib/team/sub-tickets.ts` | make the sub-tickets, one write a step | 6 | 90 | 180 |
| `build.ts`, `build-phases.ts`, `restored-place.ts`, `restored-card.ts`, `progress.ts`, `read-progress.ts` | the phase, the event `split-made`, going on half-way | 6 | 60 | 120 |
| new `lib/watch/sub-tickets.ts` | take them out of `ctx.cards`; follow the parent to Backlog or Done | 7 | 45 | 90 |
| new `lib/team/sub-ticket-columns.ts` | move each one as its part goes on | 7 | 45 | 90 |
| new `lib/watch/sub-ticket-moves.ts` | who moved a sub-ticket last, from Kaneo's history; bring on a parent that waits for one | 8 | 80 | 160 |
| new `lib/team/left-out-piece.ts`; `pieces.ts`, `next-step.ts`, `questions.ts`, `history.ts`, `progress.ts`, `read-progress.ts`, `walk-the-chain.ts`, `card-worktree.ts`, `watch/user-moves.ts` | build without a piece: stop, undo the half-done task, drop its criteria | 8 | 150 | 300 |
| `watch/boards.ts`, `building.ts`, `time-entries.ts`, `workflow.ts`, `claim.ts` | use both | 7 | 30 | 60 |
| new `lib/team/card-tickets.ts` | which ticket a role's note, report, files and full memory go to | 9 | 100 | 200 |
| `role-steps.ts`, `role-phases.ts`, `card-build.ts`, `closing.ts`, `saved-looks.ts`, `cut-off-card.ts`, `restored-card.ts`, `core/ticket/story-changes.ts` | write through it in two phases; the overview on the parent | 9 | 110 | 220 |
| evals, README | no code | 10 | — | — |
| **Total** | | | **1,520** | **about 3,040** |

Paths without a folder are in `lib/team/`. Tests are not counted.

**Contracts between the parts**

```ts
// core/memory-limit.ts
export const DEFAULT_LIMIT = 200_000;
export const LOWEST_LIMIT = 100_000;
export function limitInUse(setting: number | null): number;
export function warnsAt(limit: number): number; // 60%

// core/decisions/history.ts: two new events
| { kind: 'memory-full'; worker: Worker; soFar: RoundSoFar; tip: string; tokens: number | null; next: 'split' | 'fresh' }
| { kind: 'split-made'; tickets: readonly string[] } // in the order of the pieces
| { kind: 'piece-moved'; ticket: string; to: 'left-out' | 'held' | 'back'; undone: CommitRange | null } // by the user

// core/decisions/when-full.ts
export type WhenFull = 'split' | 'fresh' | 'carry-on' | 'ask-user';
export type Filled = {
  worker: Worker;
  hasNewCommit: boolean; // of the role, since the last 'memory-full' event or the start of the round
  hasNewFiles: boolean; // other content of the changed files since the last time it was full
  timesInSession: number; // the first time is 1
};
export function whenFull(events: readonly CardEvent[], filled: Filled): WhenFull;
export function tasksFromSplits(events: readonly CardEvent[]): ReadonlySet<number>;

// core/decisions/pieces.ts: null when the card is not split
export type Piece = SplitPiece & { ticket: string | null; state: 'waiting' | 'being-built' | 'done' | 'held' | 'left-out' };
export function piecesOf(progress: Progress): readonly Piece[] | null;
export function pieceOfTask(progress: Progress, task: TaskRef): Piece | null; // null: the parent's
export function pieceToPlan(progress: Progress): Piece | null;

// core/ticket/full-memory.ts
export type FullMemory = {
  at: number; role: Role; task: TaskRef; tokens: number | null; limit: number;
  saved: string | null; did: WhenFull | 'role-had-ended'; result: string | null; // null: not known yet
};
```

**Why the code is split this way**
- *Readable:* each question ("what happens when it is full?", "which piece is this task in?") has one file named after it.
- *One job:* deciding, doing and wording are three files for each half, as for quiet roles.
- *Testable:* `when-full`, `split-checks`, `pieces` and `task-estimate` are pure and take plain values.
- *Predictable:* the sub-tickets leave the watcher's list in one place, so no other code needs an exception for them.
- *Loosely coupled:* the decisions know no Kaneo, git or Claude. The walk stays the only way to find a card's place.

**Why a split card needs no TEMPER-110:** the parent is claimed, built, restored and landed as today's single Story. The only refusal in its way is `whyNotBuildable`'s "part of an Epic or an Initiative", which looks at the cards the watcher sees, and sub-tickets are not among them. A fresh reviewer tried to break this on 2026-12-28 and confirmed it, with four changes that are now in tasks 6 and 7. TEMPER-110 is about project branches and several builds that land on one branch, and a split card has neither.

---

### Task 1: The limit as a setting

**Files:** Create `lib/team/core/memory-limit.ts`. Modify `lib/vm/limits-command.ts`, `lib/watch/settings.ts`, `lib/watch/options.ts`, `lib/watch/types.ts`, `lib/team/role-command.ts`, `README.md` (only the lines on limits). Test: `test/vm-limits-command.test.ts`, `test/watch-settings.test.mjs`, `test/team-role-session.test.mjs`.

**Interfaces:** Produces `memory-limit.ts` as above; `WatchSettings.contextTokens: number | null`; `o.limits.contextTokens: number`.

- [x] **Tests, each seen failing:**
  - `temper limits context 150000` stores `contextTokens: 150000` and says `Context limit set to 150,000 tokens. A running watcher uses it from its next card.`
  - `context off` removes the key and says `200,000 tokens, the default`.
  - `context 99999` exits 1, changes nothing, and names 100,000 as the lowest value that Claude Code accepts. `0`, `1.5`, `200k` and text are refused.
  - `temper limits` shows all three limits; the help states the default and the lowest value.
  - `watch.json` with `contextTokens: 5` is refused by name, as other bad values are.
  - Contract: the environment of a started role has `CLAUDE_CODE_AUTO_COMPACT_WINDOW` with the limit in use, also over a value in the watcher's own environment. The Investigator gets it too.
- [x] **Implement, run each changed test file once in full, commit** `feat(TEMPER-127): add temper limits context`.

### Task 2: A full memory in the card's history

**Files:** Create `lib/team/core/decisions/when-full.ts`. Modify the task 2 files in the table. Test: create `test/team-when-full.test.ts`; `test/team-questions.test.ts`, `test/team-next-step.test.ts`, `test/team-progress.test.ts`, `test/team-walk-the-chain.test.ts`, `test/team-note.test.ts`, `test/team-plan.test.ts`, `test/team-roles-planning.test.ts`.

**Interfaces:** Produces `whenFull`, `tasksFromSplits`, the event `memory-full`; note `{ reason: 'memory-full'; task: number; tokens: number | null; limit: number; commit: string | null }` to the Tech lead, first line `Memory full:`; retry note `{ reason: 'memory-full'; to; about; tokens; commit }`, first line `Memory full:`; the Tech lead's key `split-into: <count>`.

**Rules**
- `whenFull`: an Engineer on a numbered task gives `split`, or `ask-user` when the task is in `tasksFromSplits` and `hasNewCommit` is false: changed files alone don't count for a split task. Every other worker gives `fresh` when this round has no `memory-full` yet; after that `carry-on` when `timesInSession` is 1 or there is a new commit or new files, else `ask-user`.
- `next: 'split'` opens a question of its own kind to the Tech lead about that Engineer. It is not `handoff: null`, which `withoutOpenLook` takes for the Architect's look, and `rolesThatWait` names the Engineer. Every place that tests `reason === 'question'` knows the new note: `role-phases.ts`, `walk-the-chain.ts`, `next-step.ts` (two), `roles/answer.ts`. `memory-full` is also in `pausedRound`, `hasEngineerAsked`, `commitsOf` and the clean-up in `stopped-cards.ts`. The report ends as `answered`, never as a decision, so no loop of failed fixes counts it. The Engineer then goes on in the same round, from the round's first commit.
- `next: 'fresh'` keeps the round open: the same role, round and model, with the retry note on top. `failedTries` stays as it was.
- `split-into: n` says that task t became tasks t to t+n-1. It is at least 2, and the plan must match: t keeps its number, tasks after it keep their names and move up by n-1, finished tasks are unchanged. Without it the report is refused. The Tech lead may ask the user instead.
- `tasksFromSplits` moves earlier numbers up when a later split comes before them.
- An Engineer on a task in `tasksFromSplits` may give `no-failing-test` for the whole round, as in a fix round, as its test or code can be there already. The Tech lead is told that everything in the saved commit belongs to task t.
- One report never has both `split-into` and `split`.
- PROGRESS lines: `temper: memory full, <worker>, at <tokens|unknown> tokens, <range so far>, then split` (or `then fresh`), read back exactly.

- [x] **Tests, each seen failing:** one for each rule above, and:
  - the round of a split task keeps its `startCommit`, so the Reviewer's range holds the work from before the split;
  - a memory that fills up between two failed fixes does not change what `whatNow` says;
  - a task split, then split again with new commits, is split; without them it goes to the user;
  - an Engineer on a split task whose test passes at once has its report accepted with a reason, and without one refused;
  - every event written to PROGRESS and read back walks to the same next step (contract).
- [x] **Implement, run each changed test file once in full, commit** `feat(TEMPER-127): decide what follows a full memory`.

### Task 3: Stopping the role and going on

**Files:** Create `lib/team/full-memory.ts`. Modify the task 3 files in the table. Test: create `test/watch-full-memory.test.mjs`; `test/helpers/fake-claude.mjs`.

**Interfaces:** Consumes task 2. Produces `lookAtMemory(build, phase): MemoryStep | null`, called in `lookAtRole` after the role was polled and before the quiet look.

**Rules**
- A compaction counts once: temper keeps how many it has acted on in this session.
- temper's own commits never count as new work. Commits made before a limit, a crash or a stop still count, as they are measured from the last `memory-full` event.
- For `split` and `fresh`: stop the session, save its unfinished files in a commit, add the event, save the session's history as for any ended role, go on. `fresh` goes straight to a new order of the role, as after waiting for Claude, and not through `between`, which stops a card for files that the role may not commit. For `carry-on`: write it down only. For `ask-user`: stop, save, and Block with a new stop `memoryFull`, which takes an `Answer:`.
- A role that had ended by itself is settled by its report. A role that had crashed is settled as a crash. After a stop for a full memory, temper reads the committed report first: when it is accepted, it counts, and nothing is split. FULL MEMORY then says `nothing, as the role had ended`.
- The look of an Investigator at that role is stopped with it.

- [x] **Tests, whole watcher with the fakes, each seen failing:** the Engineer of task 2 fills up, the Tech lead splits it, the card ends in a pull request with every task reviewed; a Reviewer fills up and a fresh one finishes; the fresh one fills up twice with new work and finishes; the fresh one fills up twice with nothing new and the card is Blocked; a split task fills up again without a commit and the card is Blocked, and `Answer:` brings it on; the role reports and ends just before the stop, and the role has committed its report and is stopped while it prints its last lines (Review Focus 1); a full Reviewer that changed a test file; temper is killed after the stop and before the event is on the card, and after it; Kaneo is down while the role is stopped; the user moves the card at that moment.
- [x] **Implement, run each changed test file once in full, commit** `feat(TEMPER-127): stop a role whose memory is full and go on`.

### Task 4: FULL MEMORY, the warning and the estimate on the card

**Files:** Create `lib/team/core/ticket/full-memory.ts`, `lib/team/core/task-estimate.ts`. Modify the task 4 files in the table. Test: create `test/team-full-memory-part.test.ts`, `test/team-task-estimate.test.ts`; `test/team-ticket-comments.test.ts`, `test/watch-full-memory.test.mjs`.

**Interfaces:** Produces `CardStory.fullMemory: FullMemory[]`; `estimatedTokens(bytesOfFiles: number): number` = `45_000 + bytes / 4`; the wording `Task 2: ~48k, 24%` (percent of the limit in use).

**Rules**
- The part's title is `🧠 **FULL MEMORY**`, its explanation `What happened each time a role's memory filled up, and what temper did next. Times are UTC.` The lines are those of grill decision 3, in that order: `full`, `time`, `role`, `size`, `saved`, `temper did`, `result`. The part appears with the first block.
- `result` is `not known yet` until the next report of that role, the split, or the stop. Then the same block is changed, never a second one added.
- STATUS gets one line when a role reaches the warning, once for each session, and one when its memory is full.
- After each accepted plan, STATUS lists the estimate of every task that has not started. 45,000 is what the smallest Engineer sessions on the practice cards used (44,067 to 46,893). A file that does not exist yet counts as nothing. It stops no work.

- [x] **Tests, each seen failing:** the exact text of the two blocks in grill decision 3; an unknown size; a result filled in later, also after temper was killed; a long part goes on in part 2; one warning for a session that passes 60% many times; estimates for a changed, a new and a missing file; a saved story without `fullMemory` belongs to an open pull request and is still written (Review Focus 5).
- [x] **Implement, run each changed test file once in full, commit** `feat(TEMPER-127): show full memory and task sizes on the card`.

### Task 5: The Tech lead splits a card and plans piece by piece

**Files:** Create `lib/team/core/decisions/split-checks.ts`, `lib/team/core/decisions/pieces.ts`. Modify the task 5 files in the table. Test: create `test/team-split-checks.test.ts`, `test/team-pieces.test.ts`; `test/team-split.test.ts`, `test/team-roles-planning.test.ts`, `test/team-next-step.test.ts`, `test/team-stops.test.ts`.

**Interfaces:** Produces `piecesOf`, `pieceOfTask`, `pieceToPlan`; `splitProblem(pieces, { criteria, progress }): string | null`; note `{ reason: 'plan-piece'; name: string; criteria: [string, ...string[]]; ticket: string }`, first line `Plan the next piece:`.

**Rules**
- Over 5 points, a report has `split:` **and** the plan of the first piece, in one session. It may be the first plan, an answer or a decision, so a card can also be split half-way.
- Refused, each with its own words: fewer than two pieces; a piece over 5; a criterion in two pieces, not on the card, left out, or finished already; an unfinished task that has started and has a criterion outside the first piece.
- A task's criteria all belong to one piece, or to work from before the split.
- A piece is planned when a plan report for it was accepted after the split: events are counted, not criteria. When every task in the plan is finished and a piece is not planned yet, the Tech lead plans it: a `plan-piece` note, new tasks after the finished ones, and coverage of exactly the finished criteria and the pieces so far. Then the card goes on with docs, QA, Check and landing, once.
- A criterion is finished only when every task that covers it, in the plan from before the split, is finished.
- After a split, `points` means the piece being built, and the start message and the brief say so. Over 5 then: the user is asked, with `tooManyPoints` as today. A card that can't be split: the Tech lead asks the user.
- A piece that was done stays done. A task added later by a decision after QA or the Check belongs to the parent.
- `plan` is allowed above 5 points only beside `split`.
- The criteria that count are worked out from the events, never from the card's text after the split. The start messages of the Tech lead, the Tech writer, QA and the Check list them.

- [x] **Tests, each seen failing:** one for each refusal and rule; the walk of a card with two pieces from the first plan to landing gives the exact order of steps; a split in an answer lets the Engineer who waited go on; the card's criteria edited after the split, and temper started again after that (Review Focus 4); a half-way split where a finished and an unstarted task share a criterion; a fix task after the Check moves no piece.
- [x] **Implement, run each changed test file once in full, commit** `feat(TEMPER-127): let the tech lead split a card and plan it by piece`.

### Task 6: Making the sub-tickets

**Files:** Create `lib/team/sub-tickets.ts`. Modify the task 6 files in the table. Test: create `test/watch-sub-tickets.test.mjs`; `test/team-restored-place.test.ts`, `test/team-progress.test.ts`.

**Interfaces:** Consumes `piecesOf`. Produces the phase `making-sub-tickets`, `LABEL.subTicket = 'sub-ticket'`, the event `split-made`.

**First:** check on the practice board, read-only or with a card made for it, what Kaneo does with the links of a deleted card.

**Rules**
- After the report with the split is saved, as for a new card of the Architect. Each step does one write, and a repeat first looks for what is there: the task made in Backlog, label `sub-ticket`, type `story`, child of the parent, then moved to Ready. `board.createCard` does several of these in one call, so the board gets a call for the task alone. Last the event, so a card without it makes them again and finds them.
- A sub-ticket is found by its first line alone, `Piece <n> of <parent's ticket>, made by temper (split <session>).`, where the session is that of the report with the split. A missing label, type or parent is then put right. A split that is done again makes new sub-tickets, and the old ones go to Backlog with a line that says why. Its text has the piece's points and its criteria, copied with the parent's ids.
- The parent's own text is not changed. STATUS says `Split into KAN-41 (Export, 3 points) and KAN-42 (Import, 5 points), because it was 8 points`.
- PROGRESS line: `temper: split into KAN-41 KAN-42`. `split-made` changes nothing in who waits for an answer.
- The phase is one of those that a stop still finishes, and it starts whenever a split has no `split-made`, so a stopped or restored card goes on with it.

- [x] **Tests, whole watcher, each seen failing:** two sub-tickets with the right text, order, labels and parent; Kaneo makes one and loses the reply, at each of the writes in turn; temper killed after each write (Review Focus 2); Kaneo refuses one for good, and the card is Blocked with the reason; the user moves the parent in between.
- [x] **Implement, run each changed test file once in full, commit** `feat(TEMPER-127): make the sub-tickets of a split card`.

### Task 7: The watcher leaves sub-tickets to their parent

**Files:** Create `lib/watch/sub-tickets.ts`, `lib/team/sub-ticket-columns.ts`. Modify `watch/boards.ts`, `building.ts`, `time-entries.ts`, `workflow.ts`, `claim.ts`. Test: `test/watch-sub-tickets.test.mjs`, create `test/watch-sub-ticket-columns.test.mjs`.

**Interfaces:** Consumes `piecesOf`. Produces `Ctx.subTickets: Card[]`; `ctx.cards` never holds one.

**Rules**
- Every read of the board goes through one function. The label `sub-ticket` alone puts a card in `subTickets`, also when its parent is gone.
- `doneIds` counts sub-tickets in Done, so a card that is blocked by one gets free.
- A piece is Ready while it waits, In Progress from its first task, Done when all its tasks are finished. At each poll temper compares the wanted column with the real one, so a move that was lost in a crash is made later. A move that Kaneo refuses for good is a note, not a stop.
- A fix after the last piece moves no sub-ticket.
- When the user puts the parent in Backlog or Done, sub-tickets that are not Done follow it. When the parent goes on, those go back to their piece's column.
- "Deleted" is asked of Kaneo with `columnOf`, as one listing can miss a card. It is noted once on the parent, and the build goes on.
- A Story that a person put under a parent is still refused as today.

- [x] **Tests, whole watcher, each seen failing:** no sub-ticket is claimed, Blocked, assigned, restored or taken up in any column, also with the parent Blocked or deleted, and after a restart; the columns through a whole build; temper killed between the last review and the move to Done; the user deletes one; the parent to Backlog and back, and to Done; a card that is blocked by the parent waits until it is merged, and one that is blocked by a sub-ticket until that is Done.
- [x] **Implement, run each changed test file once in full, commit** `feat(TEMPER-127): move sub-tickets along with their parent`.

### Task 8: The user moves a sub-ticket

**Files:** Create `lib/watch/sub-ticket-moves.ts`, `lib/team/left-out-piece.ts`. Modify the task 8 files in the table. Test: create `test/watch-sub-ticket-moves.test.mjs`, `test/team-left-out-piece.test.mjs`; `test/team-pieces.test.ts`, `test/team-walk-the-chain.test.ts`.

**Interfaces:** Consumes tasks 5 and 7. Produces the event `piece-moved`; the piece states `held` and `left-out`.

**First:** check on the practice board that the history always names who moved a card.

**Rules: whose move it was**
- Kaneo's history names who moved a card, as `moved-on.ts` uses it. The newest move is the user's when it isn't the bot's. Nothing is kept in a file for this, so it also works on another computer.
- After each own move temper reads the history once more. When the user moved in between, temper puts the ticket where the user put it and treats it as the user's move.

**Rules: what follows**
- **Done or Backlog, piece not finished:** `left-out`. temper never moves it again. A finished piece that is moved changes nothing, also when it is moved to Ready.
- **In Progress** changes nothing, as for a normal card. **Ready while it is being built:** the role stops and goes on at the next poll, as today.
- **Any other column:** `held`. When it waits for its turn, the other pieces go on. When it is being built, the role is stopped, its work is saved, and the parent goes to Blocked with a text that names the sub-ticket, so that other cards can be built. The same when only held pieces are left.
- **Ready brings on** a held piece, and a left-out one until the Tech writer is started. After that the parent's STATUS says that it is too late.
- While a parent is Blocked for a sub-ticket, or for a question from one, temper looks at its sub-tickets at each poll and moves the parent to In Progress when the reason is gone. The user moving the parent to Ready goes on with the other pieces, unless the held one is half built: then it is Blocked again.
- **Every piece left out and nothing built:** the parent is Blocked. The ways on: bring a sub-ticket back to Ready, or move the parent to Backlog or Done.
- PROGRESS lines, read back exactly: `you: took KAN-42 out`, `you: put KAN-42 on hold`, `you: brought KAN-42 back`, with the range of an undo.

**Rules: building without it**
- The undo: save unfinished files first; set only the files that the team's commits of that task changed back to the start of its first round, without `.scratch/`; commit only when something differs; then write the event. Never `git revert`, as doing that twice puts the code back. When commits of others touch the same files, Block and ask. The undo's commit is in `commitsOf`.
- `left-out` closes a waiting question and a paused round of that piece. Rounds of an undone task no longer count when the piece comes back, except for the round number.
- Its criteria no longer count. A plan may still name them in finished or started tasks: names are checked against all criteria of the split, coverage only against the pieces that are still in. `taskStep` skips the unfinished tasks of left-out and held pieces.
- The next Tech lead, the Tech writer, QA and the Check are told what was left out, and so is the pull request.

- [x] **Tests, whole watcher, each seen failing:** moved to Done, Backlog, Grilling, In Progress and Ready, each while it waits and while it is built; the user's move in the same moment as temper's, and temper's move with a lost reply (Review Focus 3); a half-done task of a left-out piece is not in the pull request, also when temper is killed around the undo; someone else's commit on the same file; QA and the Check pass without its criteria, also after a restart; a piece brought back is built and reviewed again; a question from a piece that is then left out; other cards are built while a parent waits; all left out.
- [x] **Implement, run each changed test file once in full, commit** `feat(TEMPER-127): let the user's move of a sub-ticket win`.

### Task 9: The details on the sub-ticket, the questions on the parent

**Files:** Create `lib/team/card-tickets.ts`. Modify the task 9 files in the table. Test: create `test/watch-split-card.test.mjs`; `test/team-story-changes.test.ts`.

**Interfaces:** Consumes `pieceOfTask`. Produces `ticketsFor(build, task): { details: CardTicket; overview: CardTicket; files: SessionFiles }`; both are the parent's when the task has no piece.

**Rules**
- For a role on a piece's task, and for the Tech lead who plans that piece: note, report, attached files, full memory, the `role:` label and the steps with their cost go to the sub-ticket. The parent gets one STATUS line for each ended step with its cost, PROGRESS, now and next.
- Questions, NEEDS YOU, QA, Check, docs and the pull request: the parent. A question names the sub-ticket it comes from.
- Two phases, each safe to repeat: first the sub-ticket, skipped when its story has that `sessionId` already, then the parent, with PROGRESS last. The start note goes the same way. A sub-ticket that is gone (`columnOf` says so) or refuses for good: its details go to the parent.
- Looks of the Investigator at a role on a piece are details too. A stop, a cut-off and a restart also clean the `role:` label and "is at work" on the sub-ticket.
- The parent's STATUS starts with one line for each sub-ticket: name, state, cost.

- [x] **Tests, whole watcher, each seen failing:** a card of 8 points from claim to pull request, with the comments of all three cards checked; a question on Import is asked and answered on the parent; the cost on the parent is the sum; the sub-ticket is deleted while its Engineer works; Kaneo fails on the sub-ticket only; Kaneo failing there for ten polls adds no second line or cost to the parent; temper killed between the two writes loses no report and writes none twice; a killed temper leaves no `role:` label on a sub-ticket.
- [x] **Implement, run each changed test file once in full, commit** `feat(TEMPER-127): keep each part's details on its sub-ticket`.

### Task 10: Evals and README

**Files:** Modify `evals/tech-lead-oversize/`, `README.md`. Create `evals/tech-lead-full-task/`, `evals/tech-lead-next-piece/`, `evals/reviewer-after-full-memory/`. Test: the repo's own checks of the evals and the README.

- [x] **Evals:** the oversize case expects `split:` by the five rules and the plan of the first piece; a full task gives `split-into` and a plan that keeps later tasks after it; the next piece gives tasks only for its own criteria; a fresh Reviewer goes on from saved work. They run in the final session, on the Mac.
- [x] **README:** the limit, what happens at a full memory, the new part, split cards, and which ticket to watch. Load `plain-english-content:plain-english-content` first.
- [x] **Commit** `feat(TEMPER-127): cover full memory and splits in evals and readme`.

## Live test

By a helper of its own in the final session, on snrdev-temper-01 and the practice repo. No cost cap. The user is asked nothing: a step that needs them is skipped, with the reason written down, and the test goes on. Claude's login and subscription are not touched.

1. **Before:** main is merged into this branch (done on 2026-12-28 with #74, again if it moved). Note the box's settings. Set `temper limits stall 1` (2 if healthy roles are stopped) and `temper limits context 100000`.
2. **Practice ticket 1:** one task that must read very large files. Expected: the Engineer is stopped, the work saved, the task split, FULL MEMORY has the block, and the card ends in one pull request.
3. **Practice ticket 2:** a Story of 8 points. Expected: a parent with sub-tickets built one after another, details on each, questions only on the parent, one pull request.
4. **During 3:** end temper once while the second sub-ticket is built. Expected: the card goes on, with no second set of sub-tickets.
5. **After, whatever happened:** put stall and context back to what they were and check with `temper limits`. Report each step as passed, failed or skipped.
