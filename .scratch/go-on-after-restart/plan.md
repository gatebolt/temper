# temper goes on where it was: Implementation Plan (pull request 1 of TEMPER-126)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** However temper ended, a card that was being built waits in Blocked, and a move to Ready brings it on from the first step that is not proven done.

**Architecture:** The card's one list of events is written on the card as PROGRESS and read back. A walk checks each event against the reports and commits on the branch and gives the same `Progress` that a running build has, so `nextStep` decides as always. The card then goes through the way that a held card takes today (`stoppedCards`, `takeUp`).

**Tech Stack:** TypeScript on Node 26, `node --test`, Kaneo and GitHub through temper's own clients. No new dependency.

**Spec:** `.scratch/go-on-after-restart/spec.md`, with `decisions.md` beside it, which wins.

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:work`'s `temper:work-feature` skill, at B6, which checks the branch
and opens the pull request. temper's finish takes the place of
`superpowers:finishing-a-development-branch` here.

Before writing code, every implementer loads `temper:stack-skills`' Writing section.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

Tests while working: see "How a task is built and tested". Every gate command in
`.claude/temper.md` is run by the controller in the last session, never by an implementer.

## How a task is built and tested

Decided by the user on 2026-12-26. It wins over every other line about tests in this plan.

1. **Before any code,** a fresh reviewer attacks the task's design on paper: for each step that writes, what if Kaneo or GitHub fails or loses the reply, the user moves the card at that moment, temper restarts, or one card fails for ever? The design is corrected first.
2. **In a round,** the builder runs only the test files with its new or changed tests, and those that test the same behaviour directly.
3. **The wide set** (every test file that names a changed file) runs once for each task, by the controller, beside the last review.
4. **Only serious findings start a fix round,** at most two. Minor ones go on `minor-findings.md` for the whole-branch review.
5. **Test files run 14 at a time** on this Mac, on Node 26, with the real git first on PATH: `PATH="$(dirname "$(xcrun -f git)"):$PATH" fnm exec --using=26 node --test --test-concurrency=14 test/<file> ...`.
6. **The card documents the testing:** what ran, with numbers, what the reviews found, and what was not run.

## Sessions

Two sessions, decided by the user on 2026-12-27.

| Session | Work | Ends with |
|---|---|---|
| 1 | tasks 1 to 4, then typecheck, lint and the full test suite in place of task 4's wide set. While task 4's builder works: `live-test.md` and `minor-findings.md` | a handover on TEMPER-126. No push, no pull request |
| 2 | the final session | the pull request |

Session 1 starts fresh, and its controller reads this plan, the spec and `decisions.md`, and leaves reading code to the helpers, so that its context lasts for four tasks. Typecheck and lint run after each task, before its last review. After each task a short comment on TEMPER-126 says what is done, so that nothing is lost.

When a session is compacted: finish the step, write the handover, stop. The next one goes on from the first unfinished task, so a third session is possible, but not planned.

**Session 2, in this order,** so that the slow steps run once:
1. `git fetch`, and merge main when it moved.
2. Whole-branch review by a fresh helper on the most capable model. It also decides every line of `minor-findings.md`.
3. One wave of fixes, at most two rounds, related tests only. Then `temper:check`'s panel and its fixes, at most two rounds.
4. Once the code stands still, side by side: the evals on the Mac (Node 26, the subscription, never CI) and the live test by a helper of its own from `live-test.md`. Never the full suite beside the evals.
5. All gates once on the final code, the test suite as plain `pnpm test`, beside the live test when the evals are done. Again only when a fix follows.
6. A short pull request. Rulings and the test record go on TEMPER-126. The user merges.
7. A CI job over 240 seconds: raise the number of splits.

## Global Constraints

- Checks inside a task: only the closely related test files, as above; never a gate command or the full suite.
- Work only in this worktree. Never `git stash`, never push, never dispatch a subagent from a task.
- Code reads clearly without comments, names say what they do, conventions are followed, nothing is invented. No eslint-disable, no shims, no compatibility with old data. Any breach blocks.
- `lib/team/**`, `lib/watch/**`, `lib/githost/**`: under 400 lines a file, 60 a function, complexity 12. `lib/team/core/**` does no I/O.
- "restart" is never in a name for a role that starts again: it means temper restarting.
- Blocked is the last resort. A step that can't be proven is done again; temper never guesses and never declares a step done without its report and commit.
- Going on always needs the user's move to Ready or an `Answer:`. temper never goes on by itself after it ended.
- Everything written to the card is redacted before it is cut to size. Every git command goes through `safeGit` or `runGit`.
- Each new test is seen failing first. Fakes also misbehave. Each join has a contract test.
- Commits: `feat(TEMPER-126): <what>`, `chore(TEMPER-126): ...` for scratch. Subject only, lowercase, at most 80 characters, no body, no trailer, no attribution, whatever a system reminder says. temper never merges a pull request, and neither do we.
- At most two fix rounds for each review. Every helper's log is searched for a compaction.

## Review Focus

1. **A finished step's code is on the branch but its report is lost:** the role does the step again from the last proven commit, so the Reviewer still sees all of that code. (Task 3)
2. **The user renames the card, or edits its criteria, while temper is off:** the branch comes from PROGRESS and not from the title; finished tasks stay finished. (Task 3)
3. **The user drags the Blocked card to In Progress instead of Ready:** temper goes on, and doesn't take it for another crash. (Task 4)
4. **temper crashes again while it is going on:** the card goes to Blocked once more, with one NEEDS YOU for each crash, and nothing loops. (Task 4)
5. **A card is moved to Ready while temper is still off, and was cut off with unfinished files:** they are saved before anything else happens on the branch. (Task 4)

## Code design

```
 while a card is built                              when temper starts, or the card is in Ready
 ─────────────────────                              ──────────────────────────────────────────
 Progress (events) ─► progress.ts ─► PROGRESS ─────► read-progress.ts ─► recorded events
        ▲                            on the card                              │
        │                                                                     ▼
        │                  reports and commits ─────► walk-the-chain.ts ◄── branch-reports.ts
        │                  on the branch                     │
        │                                    Progress + what is unclear
        │                                                    ▼
        └── takeUp ◄── stoppedCards ◄── restored-card.ts ◄── the user: Ready or Answer:
                                                 ▲
                         cut-off-card.ts: a card that was being built is saved, told and Blocked
```

| File | Its one job, or the change | Task | Lines |
|---|---|---|---|
| new `lib/team/core/ticket/progress.ts` | the card's place as fixed lines | 1 | 120 |
| new `lib/team/core/ticket/read-progress.ts` | those lines back into recorded events, or why not | 1 | 125 |
| `lib/team/core/decisions/history.ts`, `questions.ts`, `stopped-cards.ts`, `watch/answers.ts` | `asked` knows its commit; an answer knows its comment | 1 | 20 |
| `core/ticket/story.ts`, `core/ticket/comments.ts`, `ticket-writer.ts` | the PROGRESS section; which PROGRESS counts | 2 | 45 |
| `build-phases.ts`, `role-phases.ts`, `closing.ts`, `temper-steps.ts` | write it at every step | 2 | 40 |
| new `lib/team/branch-reports.ts` | the reports, plan and design that the branch's history holds | 3 | 70 |
| new `lib/team/core/decisions/walk-the-chain.ts` | which events are proven, and what is unclear | 3 | 115 |
| `core/handoff.ts`, `core/plan.ts`, `core/design.ts` | read an accepted report, plan and design without judging them again | 3 | 35 |
| `core/decisions/questions.ts`, `next-step.ts`, `history.ts`, `core/roles/architect.ts`, `briefs/architect.md` | the Architect's look | 3 | 40 |
| new `lib/team/restored-card.ts` | a stopped card from the card and the branch | 4 | 95 |
| new `lib/team/cut-off-card.ts` | save, tell and Block a card that was being built | 4 | 75 |
| new `lib/team/core/decisions/cut-off.ts` | the texts of both | 4 | 35 |
| `card-worktree.ts`, `claim.ts`, `take-up.ts`, `watch/user-moves.ts` | open the worktree again; call the new modules | 4 | 65 |
| `core/retry-note.ts`, `watch/leftovers.ts`, `vm/control.ts` | "Cut off:"; clean up what a killed temper left; what `temper stop` says of the card | 4 | 20 |

**Planned: about 900 lines of code** (1: 265, 2: 85, 3: 260, 4: 290). The builder reports the real number for each task. Tests and the README are not counted. No file passes 400: `card-build.ts` (376) gains about 4, `next-step.ts` (353) about 6, and `stops.ts` (354) gets shorter.

**Why this split.** Decisions stay pure: writing, reading and walking know nothing of Kaneo or git, so every way through a card is a plain test. One module reads the branch, one restores, one blocks. Nothing decides twice: after the walk the existing `nextStep`, `takeUp` and `stoppedCards` do what they do today.

**Interfaces**

```ts
// lib/team/core/ticket/progress.ts (1)
export type Now =
  | { kind: 'role'; worker: Pick<HandoffName, 'role' | 'task' | 'round'>; soFar: RoundSoFar }
  | { kind: 'temper' }                                                    // between two steps
  | { kind: 'stopped'; tip: string | null; answersBefore: readonly string[] | null } // ids of the answers there were when temper asked the user; null: it asked nothing
  | { kind: 'done'; tip: string };                                        // handed to landing
export type Place = { ticket: string; branch: string; events: readonly CardEvent[]; now: Now; because: string; next: string };
// The texts in `place` must be redacted already, as long ones are cut.
export function progressLines(place: Place): string[];

// lib/team/core/ticket/read-progress.ts (1)
type RecordedFailure =                                                    // the CI log is not on the card
  | Exclude<LandingFailure, { reason: 'ci-failed' }>
  | Omit<Extract<LandingFailure, { reason: 'ci-failed' }>, 'log'>;
export type Recorded =                                                    // an event without what stands elsewhere
  | { kind: 'round' | 'answered' | 'gate-in-doubt'; name: HandoffName; startCommit: string; endCommit: string }
  | { kind: 'asked'; name: HandoffName; soFar: RoundSoFar; endCommit: string } // its session is the last in soFar
  | { kind: 'user-answered'; comments: readonly string[] }                // ids on the card
  | { kind: 'commented'; comments: readonly string[] }                    // ids on the pull request
  | { kind: 'landing-failed'; failure: RecordedFailure }
  | Extract<CardEvent, { kind: 'base-merged' | 'scratch-cleared' | 'ready-to-merge' | 'stopped' | 'retried' | 'others-committed' }>;
export type RecordedPlace = { ticket: string; branch: string; events: Recorded[]; now: Now };
export function readProgress(lines: readonly string[]): RecordedPlace | Refusal;

// lib/team/core/decisions/history.ts (1): CardEvent changes
  | { kind: 'asked'; handoff: QuestionHandoff; soFar: RoundSoFar; endCommit: string }
  | { kind: 'user-answered'; answer: string; comments: readonly string[] }
// RoundSoFar.sessions becomes `readonly string[]`: a round found on the branch can have none that temper knows
// (3) gains
  | { kind: 'place-unclear'; what: string }                               // temper asks the Architect to look

// lib/team/ticket-writer.ts (2)
export function progressOnCard(comments: readonly Comment[], botId: string): string[] | null; // the newest build's, its parts joined

// lib/team/branch-reports.ts (3)
export type BranchReports = {
  fullCommit(short: string): string | null;                               // null: not in the branch
  report(name: HandoffName, at: string): string | null;
  all(): { name: HandoffName; commit: string }[];                         // oldest first, also those taken out since
  text(file: string, at: string): string | null;
};
export function branchReports(worktree: CardWorktree, slug: string): BranchReports;

// lib/team/core/decisions/walk-the-chain.ts (3)
export type Elsewhere = { answers: ReadonlyMap<string, string>; prComments: ReadonlyMap<string, PrComment> };
export type Walk = {
  progress: Progress;
  designFiles: string[] | null;
  checked: string[];                                                      // for the card: one line for each step
  unclear: string | null;
};
export function walkTheChain(recorded: RecordedPlace | null, reports: BranchReports, elsewhere: Elsewhere): Walk;

// lib/team/restored-card.ts (4)
export type Restored = { stopped: StoppedCard } | { cannot: NeedsYou };
export function restoreCard(o: CycleOptions, ctx: Ctx, card: Card, comments: readonly Comment[]): Promise<Restored | null>; // null: the team never worked on it

// lib/team/cut-off-card.ts (4)
export function blockCutOffCard(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, comments: readonly Comment[]): Promise<void>;

// lib/team/card-worktree.ts (4)
export function openWorktree(ctx: Ctx, names: CardNames): CardWorktree | NotTaken;
// lib/team/card-types.ts (4): StoppedCard gains
  unclear: string | null;
```

**PROGRESS on the card.** Commits have 12 characters.

```
📍 **PROGRESS** — build started 2026-12-28 09:10 UTC
Where this card is. temper goes on from here.

card: TEMPER-200
branch: feat/TEMPER-200-csv-export
done:
- architect, the whole card, round 1: passed, <commit>..<commit>, session <id>
- engineer, task 1, round 1: asked the architect, <commit>..<commit>, on Sonnet, sessions <id>
- architect, the whole card, round 2: answered, <commit>..<commit>, session <id>
- reviewer, task 1, round 1: blocking R1 R3, <commit>..<commit>, session <id>
- you: answered in comment <id>
- temper: merged the base branch
- temper: conflict in ["a, b.ts"]

now: engineer, task 1, round 2, at work since <commit>, on Opus, sessions <id>
because: the review found R1 and R3
next: reviewer, task 1, round 2
```

Every other line. `<round>` is `since <commit>, on <model>, sessions <id> <id>`, with `sessions none` when temper knows none, and with `, refused [...]` at the end when a try was refused: a JSON list of its session, why, and how many answers came before.

| Event or `now` | Line |
|---|---|
| `round` | `- <role>, <work>, round <n>: passed`, `blocking R1 R3` or `failed`, then `, <commit>..<commit>, session <id>` |
| `answered`, `gate-in-doubt` | the same, with `answered` or `gates in doubt` |
| `asked` | `- <role>, <work>, round <n>: asked <party>, <commit>..<commit>, on <model>, sessions <ids>`, and `, refused [...]` |
| `user-answered` | `- you: answered in comment <ids>` |
| `retried` | `- you: moved the card to Ready` |
| `commented` | `- you: commented on the pull request, <ids>` |
| `others-committed` | `- others: committed <commit>..<commit>` |
| `stopped` | `- temper: stopped`, or `- temper: stopped a round, <round>` |
| `base-merged` | `- temper: merged the base branch` |
| `scratch-cleared` | `- temper: took .scratch/ out of the branch` |
| `ready-to-merge` | `- temper: the pull request is ready to merge` |
| `landing-failed` | `- temper: landing failed: "<text>"`, `- temper: CI failed on <commit>: ["<check>"]`, `- temper: conflict in ["<file>"]` |
| `now`: a role | `now: <role>, <work>, round <n>, at work <round>` |
| `now`: temper | `now: temper, between two steps` |
| `now`: stopped | `now: stopped at <commit>, waits for Ready`, or `now: stopped at <commit>, waits for your answer, older answers <ids>`. `none` for no ids, `unknown` for no commit |
| `now`: done | `now: done at <commit>, handed to landing` |

JSON stands only at the end of a line, so nothing in it can be taken for another part. The word after `round <n>:` gives the kind.

## Rulings

The user can overrule any of them.

1. **A report that was committed just before the crash, and that temper had not accepted, doesn't count by itself.** The role goes on in the same round, is told so, and reports again. This changes story 37 of the spec: nothing is skipped, and the price is one short session in a rare case. Accepting it would need the log of a session whose end temper never saw.
2. **After a restart the packages are installed again,** as nothing proves that an install had finished.
3. **The Architect's look is a question from temper to the Architect,** in the format that questions have today. It may give only an answer, no design.
4. **Without PROGRESS** the list is made by walking the chain over the reports in the order of their commits. It stops at the first report that the chain doesn't expect, and that is always unclear.
5. **An answer is read again from its comment.** When the user has deleted it, the role is told that there is no answer.
6. **CI logs are not on the card.** After a restart the Engineer gets the names of the failed checks and is told to run them.
7. **An old `Answer:` that is edited while temper is off doesn't count.** A new one does.
8. **Until pull request 3, a usage limit ends a role like a crash:** Blocked, and the user moves the card to Ready once the limit is over.
9. **Until pull request 2, `temper stop` still asks "Stop now?"** and shows no steps. What it says about the card is right from this one on.
10. **`now: stopped` holds the ids of the answers there were when temper asked,** in place of the column, which nothing reads. Without them a crash could lose a question or an `Answer:`. (attack on task 1)
11. **PROGRESS has a fixed line for every event, and long texts are cut** after they are redacted, so one long line can't make it unreadable. (attack on task 1)

## Tasks

### Task 1: PROGRESS as text, and back

**Files:**
- Create: `lib/team/core/ticket/progress.ts`, `lib/team/core/ticket/read-progress.ts`
- Modify: `lib/team/core/decisions/history.ts`, `lib/team/role-phases.ts` (`eventOf`), `lib/team/role-steps.ts` (`EndedRole.asked`: the question and its commit), `lib/team/stopped-cards.ts` (`goOnWith`), `lib/watch/answers.ts` (`answersIn` gives `{ id, text }`), `lib/team/claim.ts`
- Test: `test/team-progress.test.ts` (new), `test/team-stopped-cards.test.mjs`, `test/watch-answers.test.ts`, `test/team-claim.test.mjs`, `test/watch-stopped-cards.test.mjs`; the new fields in `test/team-questions.test.ts`, `test/team-loops.test.ts`, `test/evals-layout.test.ts`

**Interfaces:** Consumes `CardEvent`, `RoundSoFar`, `HandoffName`, `Refusal`. Produces `Now`, `Place`, `progressLines`, `Recorded`, `RecordedPlace`, `readProgress`, and the changed events, as above.

- [x] **Step 1:** The attack on this task's design. Correct this section first.
- [ ] **Step 2: Failing tests** in `test/team-progress.test.ts`:
  - `every kind of event reads back the same`: a table with at least one of each kind: all three landing failures, `stopped` with and without a round, and `asked` and `stopped` with a refused try. `recordedOf(event)` in the test drops what stands elsewhere; `readProgress(progressLines(place)).events` deep-equals it. A `satisfies Record<CardEvent['kind'], ...>` makes a new kind without a row a type error.
  - `file names with a comma, a space, a quote and a line break read back the same`: `['a, b.ts', 'c "d".ts', 'e\nf.ts']` in a conflict.
  - `every now reads back the same`: a round with two refused tries whose reasons hold line breaks, and with no sessions; `stopped` that asked nothing, that asked with no older answer, and with two; an unknown tip.
  - `a text of temper's stays on one line`: a landing failure with ten lines, and a `because` with a line break.
  - `a long text or list is cut and still reads back`: a landing failure of 20,000 characters and a conflict in 500 files. No line is over 5,000 characters; the list ends with `… and <n> more`.
  - `the CI log is not in it`.
  - `refused, naming the line`, for each of: an unknown line, a commit of 11 characters, half a session id, a line cut in the middle of its JSON, no `card:`, `done:` twice, no `now:`. Expected: `{ refused: 'PROGRESS, line <n>: <the line>' }`; for a line that is missing, `{ refused: 'PROGRESS has no <key>: line' }`.
- [ ] **Step 3:** Run them: they fail, as the modules don't exist.
- [ ] **Step 4: Implement.** The lines are those of the table under "PROGRESS on the card". Texts that temper wrote itself (a landing failure, why a try was refused, file lists, checks) are JSON at the end of their line, and are cut to fit before that, with `cutTo` for a text. `because` and `next` go through `oneLine`; the reader skips them and blank lines. `RoundSoFar.reason` is not written: it reads back as `it goes on with the model it had`. The reader checks the shape of the JSON too, and never throws.
- [ ] **Step 5:** `goOnWith(stopped, answers: readonly { id: string; text: string }[])` keeps the ids in the event. `asked` gets the commit after the unfinished work is saved; when the worktree can't be read there is no event, and the round stays open. Adapt the tests, and run the related files: pass.
- [ ] **Step 6: Commit** `feat(TEMPER-126): write a card's place as text that reads back`

### Task 2: Keep PROGRESS on the card

**Files:**
- Modify: `lib/team/core/ticket/story.ts` (`progress: string[]`), `comments.ts` (its section comes first), `lib/team/ticket-writer.ts` (`progressOnCard`), `lib/team/build-phases.ts`, `role-phases.ts`, `closing.ts`, `temper-steps.ts`
- Test: `test/team-ticket-comments.test.ts`, `test/team-ticket-writer.test.mjs`, `test/team-card-build.test.mjs`

**Interfaces:** Consumes `progressLines`. Produces `CardStory.progress`, `progressOnCard`.

- [ ] **Step 1:** The attack on this task's design. Correct this section first.
- [ ] **Step 2: Failing tests:**
  - `PROGRESS is right after every step of a whole build`: at each role start in the fake, the comment equals `progressLines` of the build at that moment, and it already names that role under `now:`.
  - `with Kaneo down after a role, no next role starts`, and PROGRESS is right once Kaneo is back.
  - `a stop writes stopped, with the newest commit`: for Blocked and for a move to Backlog.
  - `a long PROGRESS goes on in a second part`: 90 events, two comments, no line cut in two, joined to the same lines.
  - `progressOnCard`: a comment by somebody else with the same title is ignored; of two builds the newer one counts; of two for the same build the one updated last; with a part missing, null.
  - `a secret in a landing failure is not in PROGRESS`.
- [ ] **Step 3:** Run them: they fail.
- [ ] **Step 4: Implement.** `progressLines` gets `redactedAll(place, o)`, and each line is an entry of its own. At a stop that asks the user, the answers on the card are read first, then PROGRESS is written, then the card moves. `progressOnCard` leaves out a part that the writer has emptied. PROGRESS goes out in the same `ticket.write` as STATUS, so a step can't start before both are there. At a stop it is written before the card moves, with the event `stopped` in it. Kaneo gives a comment's last update as `updatedAt`.
- [ ] **Step 5:** Run the related files: pass. **Commit** `feat(TEMPER-126): keep a card's progress on the card`

### Task 3: Walk the chain

**Files:**
- Create: `lib/team/branch-reports.ts`, `lib/team/core/decisions/walk-the-chain.ts`
- Modify: `lib/team/core/handoff.ts` (`readAcceptedReport(name, text): DoneHandoff | QuestionHandoff | Refusal`), `core/plan.ts` (`readAcceptedPlan(text): PlanTask[] | Refusal`), `core/design.ts` (`designFilesIn(text): string[] | Refusal`), `core/decisions/history.ts`, `questions.ts`, `next-step.ts`, `core/ticket/progress.ts` and `read-progress.ts` (the new event), `core/roles/architect.ts`, `lib/team/briefs/architect.md`
- Test: `test/team-walk-the-chain.test.ts` (new), `test/team-branch-reports.test.mjs` (new, real git), `test/team-handoff.test.ts`, `test/team-next-step.test.ts`, `test/team-questions.test.ts`; eval `evals/architect-unclear-place/`

**Interfaces:** Consumes Task 1. Produces `branchReports`, `walkTheChain`, the event `place-unclear`.

- [ ] **Step 1:** The attack on this task's design. Correct this section first.
- [ ] **Step 2: Failing tests, the contract first:**
  - `going on decides as running does`: for every way through a card in `test/team-next-step.test.ts` and `test/team-loops.test.ts`, after each event: write, read, walk over a fake branch with those reports; `nextStep` deep-equals the original, but for `reason`.
  - `every accepted example report of each role reads back` with the same fields, findings and previous answers, and an empty proof.
  - `the walk stops at the first step that is not proven`, for a report that is gone, a commit that is gone, and a report that can't be read. The later events are dropped, and `unclear` names the step and what is missing.
  - `the plan and the design are those of the newest report that gave one`, also after a decision changed them.
  - `a card whose criteria were edited keeps its finished tasks`.
  - `without PROGRESS`: a whole card's reports give the same next step; a report that the chain doesn't expect ends the walk; `unclear` starts with `PROGRESS was not there`.
  - `an unclear place asks the Architect`: next is the Architect with a `Question:` note from the watcher about the whole card; after its answer the step that was next goes on, with the question and the answer on top of its note, and with its `soFar`.
  - `an Architect who gives a design for it is refused`.
  - Real git: `all()` finds reports that a later commit took out, in the order of their commits; `fullCommit` is null for a commit that only the clone has and the branch hasn't.
- [ ] **Step 3:** Run them: they fail.
- [ ] **Step 4: Implement.** Without PROGRESS: ask `nextStep` who is next, take temper's own steps as done, and accept the next report only when role, task and round are the ones expected; `answered` when that step's note is a question, else `round`.
- [ ] **Step 5:** The brief gets one paragraph, "When temper asks where the card is": look at the branch and the reports, say for the step that is named what is finished and what is not, or that you can't tell, and change nothing. The eval has a half-done task and passes when the answer names what is missing.
- [ ] **Step 6:** Run the related files: pass. **Commit** `feat(TEMPER-126): walk the chain to find a card's place`

### Task 4: Block what was cut off, go on from Ready, and the docs

**Files:**
- Create: `lib/team/restored-card.ts`, `lib/team/cut-off-card.ts`, `lib/team/core/decisions/cut-off.ts`
- Modify: `lib/team/card-worktree.ts` (`openWorktree`), `claim.ts`, `take-up.ts`, `stopped-cards.ts`, `card-types.ts`, `card-build.ts`, `lib/watch/user-moves.ts`, `lib/watch/leftovers.ts`, `core/retry-note.ts`, `core/decisions/stops.ts`, `ways-on.ts`, `lib/vm/control.ts` (`afterCutOff`), `README.md`
- Delete: `ALREADY_IN_PROGRESS`, `placeLostByRestart` and `promisesToGoOn`, with their tests
- Test: `test/watch-goes-on.test.mjs` (new), `test/team-cut-off-card.test.mjs` (new), `test/team-card-worktree.test.mjs`, `test/team-claim.test.mjs`, `test/watch-user-moves.test.mjs`, `test/watch-questions.test.mjs`, `test/team-stops.test.ts`, `test/watch-leftovers.test.mjs`, `test/vm-control.test.ts`

**Interfaces:** Consumes Tasks 1 to 3. Produces `restoreCard`, `blockCutOffCard`, `openWorktree`, `StoppedCard.unclear`.

How it goes:
- **A card in In Progress that temper doesn't hold** was cut off, unless temper's newest word on it is a NEEDS YOU that still stands: then the user dragged it there, and temper goes on.
- **Cut off:** open the worktree, take back a merge in conflict, commit the unfinished files, push, put the role's log and STATUS on the card, write PROGRESS with `stopped`, then Block. Each part can be done again. A part that fails for good is told under "Also", and the card is still Blocked.
- **The text:** `temper stopped while <worker> was at work.`, then `Done and safe: ...`, `Not finished: ...`, where its unfinished work is, and the one option `move the card to Ready: temper goes on where it stopped`. `temper stop` uses the same text.
- **Ready, or a new `Answer:` in Blocked:** `restoreCard` gives a `StoppedCard`, and from there today's way goes on, before new cards.
- **The round that goes on:** when `now:` names the next step, with its start commit and sessions; else from the last proven commit, with no sessions. So code whose report is lost is still reviewed.
- **The card shows the walk** as one entry in STATUS, with `checked`, before the first role starts.
- **A role that was cut off** reads on top of its note: `Cut off:`, that its earlier work is on the branch, and that it has to run again what its report proves. This takes the place of `answer: none: ...` when nothing was asked.
- **What a killed temper left** in the temporary folder and in its state folder for a role's session is deleted at the start, but never a log that the card doesn't have.

- [ ] **Step 1:** The attack on this task's design. Correct this section first.
- [ ] **Step 2: Failing tests, the restart test first,** in `test/watch-goes-on.test.mjs`. A helper kills the watcher as SIGKILL would (its sessions end, nothing is written) and starts one with an empty memory:
  - `killed at every step of a card, it goes on from Ready`: for each role in `TEAM`, and between two roles. In Progress, then Blocked with one NEEDS YOU; after Ready the card reaches In Review, and `rolesThatRan` shows each finished role once.
  - the same with temper's state folder and clone deleted: a new computer.
  - `killed again while it goes on`: Blocked again, one NEEDS YOU for each time, and Ready still works.
  - `unfinished files are committed, on GitHub, and there for the next session`.
  - `killed between the move to Blocked and its comment`: the next start writes the comment, once.
  - `a card that asked the user`: `Answer:` written while temper was off reaches the role that asked.
  - `a card on hold in Backlog goes on from Ready after a restart`.
  - `dragged to In Progress, it goes on`.
  - `renamed while temper was off, it goes on` on its old branch.
  - `the user pushed while temper was off`: the commits stay, and QA and the Check run after them.
  - `the branch is gone everywhere`: Blocked, and it says so.
  - `a branch that the team never worked on`: Blocked, as today.
  - `Kaneo or GitHub fails at each write of the cut-off`: the next poll finishes it, with nothing twice. Another card on the board still starts.
  - `PROGRESS deleted by the user`: the Architect looks first, then the card goes on.
  - `what a killed temper left is deleted`: the temporary folder and the settings files of its session. Its log stays until the card has it.
- [ ] **Step 3:** Run them: they fail. **Implement.** `whereItStopped` merges main before the install only when no round has ended yet.
- [ ] **Step 4: README:** one way to go on, with the flow; what a restart, a crash and a computer that is gone cost. Take out what TEMPER-126 was still to do for half-built cards.
- [ ] **Step 5:** Run the related files, then typecheck, lint and the full suite: pass. **Commit** `feat(TEMPER-126): go on with a card after temper ended`

**End of session 1.** Session 2 follows "Sessions" above. After the live test, `chore(TEMPER-126)` clears `.scratch/go-on-after-restart/`, with its files attached to the card first.

## Stories

**This pull request:** 1 to 7, 11, 16 to 25, 27 to 46 and 53 to 55, with 37 as in ruling 1.

**Pull request 2, planned on its own after this one is merged: about 430 lines.**
- The commands (8 to 10, 12 to 15, 26): `temper stop` shows each step with the text agreed in grill decisions 3 and 8, and asks nothing; `temper start` names the cards that wait; `temper resume` on a temper that is off says what to type; `update --now` shows the same steps.
- Finished pull requests (47 to 50): held again from PROGRESS, also on a new computer; the team fixes one that breaks; comments reach the team; owed replies are posted once. Until then a finished pull request does after a restart what it does today.
- A role that crashes while temper runs gets one more try (51, 52). Until then it goes to Blocked at once, as today, and Ready brings it on.

**Pull request 3:** usage limits, login and billing problems, quiet roles, the stall limit, and the other points that the spec leaves out.
