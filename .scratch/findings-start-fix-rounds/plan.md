# Slice 4.5b: fix rounds. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a role finds a problem, or a finished pull request breaks, the team fixes it and asks the user only when a fix and a decision have both failed.

**Architecture:** A card's history is one ordered list of events. The pure core reads that list and one table of loops to give the next step. While temper runs, it holds the list of each finished card, so that a broken pull request goes through the same steps.

**Tech Stack:** TypeScript on Node 26, `node --test`, git, `gh`, Kaneo's REST API. No new dependency.

**Spec:** `spec-4.5b.md`. The exact rules are in "Grill decision 3" on TEMPER-124.

**This is the second of two pull requests.** It starts from main after the user has merged 4.5a.

## Before session 1

4.5a's pull request must be merged. Then, from the repo's main checkout:

1. Make a new worktree with the slug `findings-start-fix-rounds`, on the branch `feat/TEMPER-124-findings-start-fix-rounds`, from `origin/main`.
2. Download `plan-4.5b.md` and `spec-4.5b.md`, attached to TEMPER-124, and save them as `plan.md` and `spec.md` in `.scratch/findings-start-fix-rounds/`, with the file `ticket`. Commit them.
3. Read TEMPER-124's newest handover, and check this plan's names against what 4.5a merged. A difference is a ruling.

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:work`'s `temper:work-feature` skill, at B6, which checks the branch
and opens the pull request. temper's finish takes the place of
`superpowers:finishing-a-development-branch` here.

Before writing code, every implementer loads `temper:stack-skills`' Writing section.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

While working, for each file you change, run only the test files that mention it
by path, file name, or the name it's known by — its file name without extension,
or its folder's name for an index file like `SKILL.md` or `index.*` (search the
repo's test folder for each); when none do, run no tests. A test that reaches it
only indirectly is left to the gate run. Don't run the full suite inside a task.
After the last task, and before the final whole-branch review, the controller runs
every gate command in `.claude/temper.md` once; not an implementer.

## Sessions

| Session | Tasks | Ends with |
|---|---|---|
| 1 | 1, 2, 3: the rules, as pure code | commits, a handover comment on TEMPER-124, then stop |
| 2 | 4, 5, 6: the rules in the card build | the same |
| 3 | 8, 9, 9b: a finished pull request that breaks, and what fails on main too | the same |
| 4 | 10: the docs, then "After the last task" | the gates, the whole-branch review, the live test, the pull request |

Sessions 1 to 3 do not push, open a pull request, run the gates or run the whole-branch review. A new session starts at the first task whose commit is not in `git log`, after reading the newest handover comment on TEMPER-124.

## Global Constraints

- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- Code reads clearly without comments; names say what they do; follow the conventions around it; invent nothing. No eslint-disable, no shims, no shortcuts. Any breach is a blocking finding.
- `lib/team/**` and `lib/watch/**`: 400 lines a file, 60 a function, complexity 12. `lib/team/core/**` does no I/O.
- No backward compatibility and no toggle.
- Going on after a restart is TEMPER-126: nothing here is saved for one, and a restart Blocks the card, as today.
- What no rule covers goes to Blocked with exactly what happened. No default carries on.
- Each new test is seen failing first. Fakes misbehave. Each join has a contract test.
- Commits: `feat(TEMPER-124): <what>`, lowercase, at most 80 characters, subject only. No Claude Code attribution. Commit after each task. Do not push.
- At most two fix rounds per review; what is left goes on TEMPER-124. Every ruling goes on TEMPER-124 as it is made.
- When a helper finishes, search its session log for a compaction. If there was one, a fresh reviewer checks that work again.
- `archive/TEMPER-107-team-decisions` is a starting point only: check every line against the spec, and keep only what this slice needs.
- **The evals run on the Mac with `pnpm evals` (PR #67),** on the subscription. The CI workflow is disabled: don't enable it, and don't skip the evals.
- Every git command temper runs in the clone or a worktree goes through `safeGit` or `runGit`, after the config is known to be safe.
- Everything written to the ticket is redacted before it is cut to size.

## Review Focus

1. **The user merges or closes the pull request while a fix runs:** the role is stopped, its history saved, and the card goes to Done or Backlog. (Task 9)
2. **The user moves a card that waits for a fix to another column:** no fix starts. (Task 9)
3. **A finding is minor in one round and blocking in the next, or the other way round:** only a finding that blocks now and blocked before is "the same finding". (Task 3)
4. **The Reviewer blocks the fix that the Check asked for:** the two counts stay apart, and after the review the card still goes back through QA and the Check. (Tasks 2 and 3)
5. **temper restarts while a finished pull request waits:** Blocked with the reason when it breaks, and never a build from half the facts. (Tasks 7 and 9)

## Code design

```
 a role ends ──► accepted ──► added to the card's events ──► nextStep(events) reads the table of loops
                                                                  │
                             ┌──────────────┬─────────────────────┼───────────────────────┐
                         next role     Engineer fixes it   someone senior decides   ask the user (Blocked)

 landing, CI or a conflict ──► an event on the finished card that temper holds
        ──► newest branch from GitHub ──► a draft again ──► nextStep(events), as above
        (after a restart temper holds nothing: Blocked, as today, until TEMPER-126)
```

```
lib/team/core (pure)
  history.ts ◄── loops.ts ◄── next-step.ts ──► step-notes.ts, models.ts
lib/team
  build-phases.ts, role-phases.ts ──► next-step.ts      round.ts ──► own-changes.ts
  claim.ts, card-build.ts ──► finished-cards.ts
lib/watch, lib/land.ts, lib/upkeep.ts ──► card-speaker.ts ──► finished-cards.ts
```

Arrows point one way, and there is no cycle. The core knows nothing of git, Kaneo or GitHub.

| New file | Its one job | Lines |
|---|---|---|
| `lib/team/core/decisions/history.ts` | the card's events, and questions about them | 90 |
| `lib/team/core/decisions/loops.ts` | the table of loops: when to fix, when somebody decides, when to ask the user | 90 |
| `lib/team/core/decisions/step-notes.ts` | the note a step's role gets | 90 |
| `lib/team/own-changes.ts` | which files a role changed itself, without what came from main | 40 |
| `lib/team/finished-cards.ts` | the finished cards temper holds while it runs | 60 |
| **New** | | **370** |

| Changed files | Change | Lines |
|---|---|---|
| `core/decisions/next-step.ts`, `models.ts` | events in place of flags; fixes, decisions, asking the user; one model up each round | 140 |
| `core/decisions/stops.ts`, `core/ticket/story-changes.ts` | what was tried, for the user | 70 |
| `core/types.ts`, `note.ts`, `retry-note.ts`, `parties.ts`, `roles/answer.ts` | `Decision needed:` and `Decided:` | 65 |
| `core/roles/engineer.ts`, `roles/check.ts`, `check-proof.ts`, `proof-refusals.ts`, `rules-beyond-keys.ts` | a reason in place of a failing test; "nothing to fix"; ids `K` | 120 |
| `round.ts`, `session-result.ts`, `role-*.ts`, `build*.ts`, `card-build.ts` | round numbers, the new steps, a changed plan or design | 150 |
| `card-worktree.ts`, `mirror-git.ts`, `claim.ts`, `backup.ts`, `lib/githost/github.ts` | the newest branch from GitHub; a draft again; a card to fix | 90 |
| `lib/land.ts`, `lib/upkeep.ts`, `lib/watch/*` | a fix in place of Blocked | 75 |
| **Changed** | | **710** |

**Planned: about 1,080 lines of code. Times 2.5: about 2,700.** Tests are not counted.

```ts
// lib/team/core/decisions/history.ts
export type AcceptedRound = { handoff: DoneHandoff; startCommit: string; endCommit: string };
export type LandingFailure =
  | { reason: 'land-failed'; detail: string }
  | { reason: 'ci-failed'; commit: string; log: string }
  | { reason: 'conflict'; files: [string, ...string[]] };
export type CardEvent =
  | ({ kind: 'round' } & AcceptedRound)
  | { kind: 'base-merged' }
  | { kind: 'scratch-cleared' }
  | { kind: 'ready-to-merge' }
  | { kind: 'landing-failed'; failure: LandingFailure };
export type Progress = { plan: readonly PlanTask[] | null; events: readonly CardEvent[] };

// lib/team/core/decisions/next-step.ts
export type RoleStep = {
  kind: 'run'; role: Role; task: TaskRef; round: number; model: Model; reason: string;
  note: Note | null; decision: Decision | null; reviewed: AcceptedRound | null;
};
export type Step =
  | RoleStep
  | { kind: 'merge-base' } | { kind: 'clear-scratch' } | { kind: 'land' }
  | { kind: 'ask-user'; what: string; tried: readonly [string, ...string[]] };
```

**Why it is split this way**

- **Readable:** the user's table is one constant in one file. `next-step.ts` reads as the order of a card's work.
- **Testable:** every rule is plain data in and a step out. No process is needed to test a loop.
- **Predictable:** one list replaces three flags (`baseMerged`, `scratchCleared`, `rounds`), so they can't disagree. "Later" is a place in the list.
- **Ready for TEMPER-126:** that slice has one list to write down and read back.
- **Replaced:** the flags in `Progress`, `ONLY_ROUND` and `turnsInOrder` go, with their tests.

---

## Session 1: the rules, as pure code

### Task 1: A fix that no test can show failing

**Files:**
- Modify: `lib/team/core/roles/engineer.ts`, `roles/check.ts`, `types.ts` (`findingPrefix`), `check-proof.ts`, `proof-refusals.ts`, `rules-beyond-keys.ts`, `findings.ts`, `lib/team/briefs/engineer.md`, `lib/team/briefs/reviewer.md`
- Test: `test/team-roles-build.test.ts`, `test/team-roles-verify.test.ts`, `test/team-check-proof.test.ts`, `test/team-findings.test.ts`

**Interfaces:**
- Consumes: `findingIdsOf(note)`
- Produces:
  - `WHY_NO_TEST: KeyRule` with key `no-failing-test`, a list; items `<id> — <why>` when the note has findings, `the whole round — <why>` when it has none
  - `NOTHING_TO_FIX: KeyRule` with key `nothing-to-fix`, a value
  - `isFixRound(note: Note | null): boolean`: true for `review-blocking`, `docs-blocking`, `qa-failed`, `check-blocking`, `land-failed`, `ci-failed`, `conflict`
  - `Evidence` gains `isFixRound: boolean`; the Check's `findingPrefix` is `K`

- [ ] **Step 1: Write the failing tests.** One test each, through `readHandoff` or `proofProblem`:

| Report | Outcome |
|---|---|
| fix round, R1 with a failing test, R2 under `no-failing-test` | accepted |
| fix round, no failing test, R1 and R2 both explained | accepted |
| fix round, no failing test, only R1 of R1 and R2 explained | `no-failing-test: R2 has no test and no reason` |
| fix round, a reason for R9, which the note lacks | `no-failing-test: R9 is not in the note` |
| first build with `no-failing-test` | `unknown key no-failing-test; …` |
| second try of a first build with `no-failing-test` | the same refusal: a restart does not make it a fix round |
| `Conflict:` round with `the whole round — only the conflict was solved` | accepted |
| `CI failed:` round with `nothing-to-fix: the test timed out by chance` and no changed file | accepted without `commit` and tests |
| the same with a changed file | `nothing-to-fix: but lib/a.ts changed` |
| `Conflict:` round with `nothing-to-fix` | unknown key |
| fix round, an existing test failed before the first change to code, its own file unchanged | accepted |
| the same on a first build | refused, as today: the test was not written first |
| Check finding `C1` | `finding ids here are K<n>: C1` |

- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.** With failing tests listed, a finding left out of both lists can't be told from the log: the brief asks for it, and the Reviewer's brief says a finding with neither is blocking.
- [ ] **Step 4: Add an example report for each new shape,** so the start message shows one. The contract test in `team-roles-build` that reads every example back covers it.
- [ ] **Step 5: Run the four files and see them pass.**
- [ ] **Step 6: Commit** — `feat(TEMPER-124): let a fix say why no test can fail first`

### Task 2: One list of events, and every fix in order

**Files:**
- Create: `lib/team/core/decisions/history.ts`, `lib/team/core/decisions/step-notes.ts`
- Modify: `lib/team/core/decisions/next-step.ts`, `decisions/models.ts`, `core/ticket/story-changes.ts`, `core/ticket/review-record.ts`, `lib/team/build-phases.ts`, `role-phases.ts`, `card-build.ts`, `temper-steps.ts` (all: `events` instead of the flags)
- Test: `test/team-next-step.test.ts`, `test/team-review-record.test.ts`

**Interfaces:**
- Consumes: `Note`, Task 1's `isFixRound`
- Produces: the types in Code design (without `ask-user`, which is Task 3), and
  - `lastRound(events, role: Role, task: TaskRef): { at: number; round: AcceptedRound } | null`
  - `isFailing(handoff: DoneHandoff): boolean`: a blocking finding, or `result: fail`
  - `changedNothing(round: AcceptedRound): boolean`: it gave `nothing-to-fix`
  - `qaFailures(handoff): { product: string[]; docs: string[] }`
  - `nextStep(progress: Progress): Step`, `turnAfter(progress, step): Step | null` (adds a passing round for the step, then asks `nextStep`)
  - `engineerModel(planned: Model, round: number): Model`, `cardFixModel(plan: readonly PlanTask[], round: number): Model`

- [ ] **Step 1: Write the failing tests.** Extend the `follow` helper: a script gives what each role's round came to. Expected orders, each a test:

| Script | Order after the event |
|---|---|
| Reviewer blocks task 1 once | `engineer 1 r2`, `reviewer 1 r2`, then task 2 |
| Tech writer finds W1 | `engineer card r1`, `reviewer card r1`, `tech-writer card r2`, `merge-base`, `qa` |
| QA: product fails | `engineer card`, `reviewer card`, `merge-base`, `qa r2` |
| QA: only docs fail | `tech-writer r2`, `merge-base`, `qa r2`, no Engineer |
| QA: both fail | `engineer card`, `reviewer card`, `tech-writer r2`, `merge-base`, `qa r2` |
| Check blocks | `engineer card`, `reviewer card`, `merge-base`, `qa r2`, `clear-scratch`, `check r2`, `land` |
| Reviewer blocks inside the Check's fix | `engineer card r2`, `reviewer card r2`, then on to QA |
| landing fails, CI fails, or a conflict | `engineer card`, `reviewer card`, `merge-base`, `qa`, `clear-scratch`, `check`, `land` |
| CI fails and the Engineer has nothing to fix | `engineer card`, `clear-scratch`, `land` |

Also: a Reviewer's second round has the range from the task's first start commit to the newest end commit; its note has all its own findings, minor ones too; the Engineer's note has only the blocking ones; the Haiku task goes Haiku, Sonnet, Opus with Reviewers on Sonnet, Opus, Opus; a card fix with a Haiku and a Sonnet task starts on Opus; round numbers count per role and task; the review record shows a finding of two rounds once.

- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** Stages in the order of a card's work: design, plan, each task, card fixes, docs, QA, Check, landing. A stage gives a step while its newest result is missing, failing, or older than a change it must see. The first stage that gives a step wins.
- [ ] **Step 4: Run** `test/team-next-step.test.ts`, `test/team-review-record.test.ts`, `test/team-card-build.test.mjs`; the whole-Story test still passes.
- [ ] **Step 5: Commit** — `feat(TEMPER-124): work out fix rounds from one list of events`

### Task 3: When someone senior decides, and when the user does

**Files:**
- Create: `lib/team/core/decisions/loops.ts`
- Modify: `next-step.ts`, `step-notes.ts`, `stops.ts`, `lib/team/core/types.ts`, `note.ts`, `retry-note.ts`, `parties.ts`, `roles/answer.ts`
- Test: `test/team-loops.test.ts` (new), `test/team-next-step.test.ts`, `test/team-stops.test.ts`, `test/team-note.test.ts`, `test/team-question-and-answer.test.ts`

**Interfaces:**
- Consumes: Task 2, and 4.5a's `RetryNote`, `noteFileText`
- Produces:
  - `Note` gains `{ reason: 'decision-needed'; why: string; open: [string, ...string[]] }`, first line `Decision needed:`
  - `RetryNote` gains `{ reason: 'decision'; from: Role; to: Role; about: About; why: string; answer: string }`, first line `Decided:`
  - `isAnswered(note: Note | null): boolean` replaces `isQuestion`: true for `question` and `decision-needed`
  - `type Judge = 'reviewer' | 'tech-writer' | 'qa' | 'check' | 'landing'`
  - `const LOOPS: Record<Judge, { failuresBeforeDecision: 2 | 3; sameFindingCounts: boolean; decider(last): 'architect' | 'tech-lead' }>`: reviewer and tech-writer 3 and true; qa, check and landing 2 and false; the Check's decider is its `ask`, all others the Tech lead
  - `whatNow(events, judge: Judge, task: TaskRef): 'fix' | 'decide' | 'ask-user'`
  - `whatWasTried(step: Extract<Step, { kind: 'ask-user' }>, branch: string): NeedsYou`

- [ ] **Step 1: Write the failing tests.** Every cell of the table in "Grill decision 3" is one test on `whatNow`. Then:
  - R1 blocking, then `still` and blocking: decide after 2 rounds;
  - R1 blocking, then `still` but minor: not the same finding (Review Focus 4);
  - R1 minor, then `still` and blocking: not the same finding;
  - three rounds with new findings each time: decide after the third;
  - blocked, clean, blocked: the count starts again at 1;
  - task 1's failures do not count for task 2, nor a card fix's for a task;
  - a gate, then CI, then a conflict: one count; `ready-to-merge` between them: starts again;
  - a failure after a decision: ask the user, also in a loop that would allow a fix;
  - the decision's step has `role: tech-lead`, a `decision-needed` note with the open findings, and the step after it is the fixer with `decision` set;
  - the Engineer's note file has the decision on top and the open findings beneath;
  - a role with a `decision-needed` note may give `answer:` alone, writes `to: watcher`, and its `about:` is the note's;
  - the text for the user names each round's findings, the decision, and the branch.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** A round of the Architect or Tech lead with an `answer` is a decision and never the card's design or plan step.
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): ask someone senior, then the user, when a fix fails`

**End of session 1:** handover on TEMPER-124, then stop.

---

## Session 2: the rules in the card build

### Task 4: Fix rounds run

**Files:**
- Modify: `lib/team/round.ts`, `build-phases.ts`, `role-steps.ts`, `core/decisions/stops.ts` (`stopAfter` no longer stops for findings or a failed QA), `core/ticket/story-changes.ts`
- Test: `test/team-round.test.mjs`, `test/team-fix-rounds.test.mjs` (new), `test/team-build-failures.test.mjs`, `test/team-stops.test.ts`, `test/helpers/build-rig.mjs`

**Interfaces:**
- Consumes: `RoleStep.round`, `.note`, `.decision`; `whatWasTried`
- Produces: `orderRound(card, step, worktree): Round`, with the step's round and `retryNotes` from its decision; `testFilesOf` gives every task's tests for a card fix

- [ ] **Step 1: Write the failing tests** with the whole build and the fake Claude:
  - a blocking review: roles run `engineer 1, reviewer 1, engineer 1, reviewer 1`, the card ends `ready-to-land`, and there is no NEEDS YOU;
  - the second Engineer's note file has `Review blocking on task 1, round 1:` and R1, and NOTES shows it;
  - a blocking Check: Engineer, Reviewer, QA, Check, and the second Check's gate `git diff --name-only origin/main | grep -c '^.scratch'` finds none;
  - the same finding twice, then a decision, then a clean review: the Tech lead ran, and the Engineer's note has its answer on top;
  - blocked again after the decision: Blocked, with both rounds and the decision in NEEDS YOU;
  - the cost limit is reached before a fix round: Blocked with the cost;
  - a report that skips a finding or invents an id is refused and tried once more, and the second try still has to answer `previous:`;
  - a second try is not a round: the next Reviewer's round and the count of failures stay as they were.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** A conflict when temper merges the base becomes a `landing-failed` event with its files, not a stop.
- [ ] **Step 4: Delete the old tests** that a finding or failed QA ends the card.
- [ ] **Step 5: Run the four files and see them pass.**
- [ ] **Step 6: Commit** — `feat(TEMPER-124): run fix rounds and decisions in the card build`

### Task 5: Files that only came in from main

**Files:**
- Create: `lib/team/own-changes.ts`
- Modify: `lib/team/session-result.ts`, `round.ts`, `card-worktree.ts` (`mainInBranch(): string`, the newest main commit in the branch, by the mirror's refs)
- Test: `test/team-own-changes.test.mjs` (new), `test/team-session-result.test.mjs`

**Interfaces:**
- Consumes: `changesBetween`
- Produces: `ownChanges(worktree: string, range: { from: string; to: string }, main: { atStart: string; now: string }): FileChange[]`: leaves out a file whose content at `to` is main's, when main moved during the range

- [ ] **Step 1: Write the failing tests** on a real git repo:
  - the Engineer merges main and solves a conflict in `a.ts`: `a.ts` is its own, `b.ts` from main is not, and the design check passes;
  - it changes a file that main also changed: its own;
  - it changes a file outside the design in the same round: refused, as today;
  - main did not move: the result is what `changesBetween` gives;
  - a role moves the clone's own `origin/main` ref: the result does not change, as the mirror is asked;
  - a second try in a round where main came in during the first: `b.ts` is still not its own.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** The same filter goes on `changedBeforeRun`, so a file from main is not "code changed first".
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): do not count files from main as a role's own`

### Task 6: A decision that changes the plan or the design

**Files:**
- Modify: `lib/team/round.ts` (`readPlanning`), `lib/team/role-phases.ts`, `lib/team/core/plan.ts`, `core/rules-beyond-keys.ts`, `lib/team/briefs/tech-lead.md`, `lib/team/briefs/architect.md`, `lib/team/briefs/check.md`
- Test: `test/team-plan.test.ts`, `test/team-fix-rounds.test.mjs`, `test/team-briefs.test.ts`

**Interfaces:**
- Consumes: Task 3's decision step, `finishedTasks(progress): PlanTask[]` (add it to `history.ts`)
- Produces: `changedFinishedTask(before: readonly PlanTask[], finished: readonly PlanTask[], after: readonly PlanTask[]): string | null`

- [ ] **Step 1: Write the failing tests:**
  - an answer alone leaves plan and design as they are;
  - an answer with a plan that changes task 2, unfinished: the next Engineer gets the new task 2;
  - a plan that changes, drops or renumbers finished task 1: refused, `task 1 is finished, so the plan must keep it as it is`;
  - an answer with a design that adds a file: the Engineer may change that file;
  - a changed design marks a file `new` that task 1 already made: accepted, as it is read against the files from before the card's first commit;
  - a design that drops a file of a finished task: refused;
  - a decision that adds a task: it is built after the others.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement,** with one paragraph in each brief: "When your note says a decision is needed".
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): let a decision change the plan or the design`

**End of session 2:** handover on TEMPER-124, then stop.

---

## Session 3: a finished pull request that breaks

### Task 7: What breaks a finished card starts a fix

**Files:**
- Create: `lib/team/finished-cards.ts`
- Modify: `lib/land.ts`, `lib/upkeep.ts`, `lib/watch/card-speaker.ts`, `lib/watch/pr-upkeep.ts`, `lib/watch/landing.ts`, `lib/watch/types.ts` and `options.ts` (`Memo` gains `finishedCards`), `lib/team/temper-steps.ts`
- Test: `test/land.test.mjs`, `test/upkeep.test.mjs`, `test/watch-upkeep.test.mjs`

**Interfaces:**
- Consumes: `LandingFailure`, `Progress`
- Produces:
  - `type FinishedCard = { onTeam: CardOnTeam; names: CardNames; worktree: CardWorktree; progress: Progress; isToFix: boolean }`, held in `Memo.finishedCards: Map<string, FinishedCard>` by card id, from the hand-over to landing until the pull request is merged or closed
  - `CardSpeaker` gains `sendToFix(card: Card, failure: LandingFailure): Promise<boolean>`: false when temper does not hold the card, and the caller then Blocks it as today
  - `Refusal` in `land.ts` gains `failure: LandingFailure | null`; only a failed gate, a gate that timed out and a conflict have one

- [ ] **Step 1: Write the failing tests:**
  - a failed gate at landing: the event is added, the card stays In Progress without `ready-to-land`, and there is no NEEDS YOU;
  - red CI, and a conflict on a card In Review: the card goes to In Progress, its pull request's record to `building`, and STATUS says that temper will fix it;
  - still Blocked, each as today: a push GitHub declines, a clone not to be trusted, others' commits, gates that could not run;
  - after a restart, so with an empty memory: red CI and a conflict go to Blocked, as today;
  - a pull request that reaches In Review adds `ready-to-merge` once;
  - Kaneo fails while the card is moved: the next poll goes on, with one event;
  - merged or closed: the card is forgotten.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): send a finished card that broke back to the team`

### Task 8: The newest branch from GitHub, and back to a draft

**Files:**
- Modify: `lib/team/card-worktree.ts`, `lib/team/mirror-git.ts`, `lib/githost/github.ts` (`markDraft(number: number): void`, by `gh pr ready --undo`)
- Test: `test/team-card-worktree.test.mjs`, `test/githost.test.mjs`

**Interfaces:**
- Produces: `CardWorktree` gains `takeFromGithub(): { cannot: string } | null`

- [ ] **Step 1: Write the failing tests** on a real git repo:
  - GitHub's branch has temper's merge of main and a commit by the user: the worktree has both, by fast-forward;
  - the clone has a commit that GitHub lacks, and GitHub one that the clone lacks: `cannot`, and nothing changes;
  - the user rebased the branch: `cannot`, and nothing changes;
  - the branch is gone from GitHub: `cannot`;
  - the worktree has uncommitted changes outside `.scratch/`: `cannot`, naming them;
  - a worktree whose `.git` was changed: refused, as today;
  - `markDraft` on a repo without drafts throws `DraftsUnavailable`.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): take the newest branch from github before a fix`

### Task 9: Fixing a finished pull request

**Files:**
- Modify: `lib/team/claim.ts`, `card-build.ts` (a build can start from a `FinishedCard`), `build-phases.ts`, `backup.ts`, `core/decisions/stops.ts`
- Test: `test/team-finished-card.test.mjs` (new), `test/watch-team.test.mjs`, `test/team-claim.test.mjs`

**Interfaces:**
- Consumes: Tasks 7 and 8

- [ ] **Step 1: Write the failing tests:**
  - red CI: a draft again, an Engineer with the CI log in its note, Reviewer, QA, Check, landing, ready again;
  - a conflict with main where the user pushed a commit too: the user's commit is in the final branch;
  - nothing to fix: no Reviewer, QA or Check, and landing runs again;
  - CI red twice: the Tech lead decides; three times: Blocked;
  - `takeFromGithub` says `cannot`: Blocked with that reason, before any role starts;
  - a card to fix is taken before one in Ready, and waits while another is built;
  - no drafts: STATUS says `don't merge yet`;
  - the user merges, or closes, while the Engineer works: the role stops, its history is saved, and the card goes to Done or Backlog;
  - the user moves the card to Backlog before the fix starts: no session starts;
  - an In Progress card that temper does not hold: Blocked until TEMPER-126, as today.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** No install runs again, as the worktree is the one the card was built in.
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): fix a finished pull request that broke`

### Task 9b: A gate or a CI check that fails on main too goes straight to Blocked

**The user's ruling (2026-12-24). It wins over grill-decision-3.md, the spec and the plan:** a gate that already fails on main sends the card straight to Blocked, saying it fails on main too, with no fix round and no decision.

**Why two places:** the Check runs every gate before landing does, so it is the first to meet a gate that is red on main. A rule in landing alone would hardly ever apply.

**What must be true:**
- When a gate fails, or times out, at landing: temper runs the gates on main's newest commit, in a clean scratch clone. The same command fails there too: Blocked.
- When the Check blocks and a gate in its report failed (code reads that from the proof in the session's log, not from the finding's words): the same question, asked by the same code. The same command fails on main too: Blocked, also when the Check has other findings.
- The Blocked text names the gate, says that it fails on main too, gives the gate's error (redacted, then cut to size), and tells the user to put it right on main first and how the card goes on after that. Only options that work today.
- The gate passes on main: a fix round, as now.
- temper cannot tell (the gates could not run on main, or another gate before this one fails there): Blocked with exactly what happened. No default carries on.
- A command that is only in the card's own `Gates:` line, and not in main's, is the card's own: a fix round, as now.
- Main is looked at only after a gate failed on the card, never on a green run.
- This adds no event that counts as a fix or a decision, and leaves no `isToFix` mark.
- It holds for a first landing and for a landing or a Check inside a fix of a finished pull request.

**Red CI on GitHub follows the same rule (user, 2026-12-24):** when a check that failed on the card's pull request also failed on main's newest commit, the card goes straight to Blocked, saying it fails on main too, with no fix round and no decision.
- Checks are compared by name, as GitHub gives them, and by GitHub's answer for main's commit. temper runs nothing itself for this.
- One failed check that is red on main too is enough, also when other checks failed.
- Main's run of that check is still going: wait for the next poll, and STATUS says so. The wait must end like the waits for checks that exist today.
- Main has no run of that check, as with a workflow that runs on pull requests only: it is the card's own, so a fix round, as now.
- GitHub can't be reached: the next poll tries again, as now.
- The Blocked text names the check and gives the log's end as the "CI failed" comment does today.

**Files:** your choice, within the limits. `lib/land.ts` has 795 lines already: put new code in a file of its own where it can go, and reuse how landing makes a scratch clone and runs gates (safe git, no secrets in the environment, its timeout, its compose project, its clean-up). Nothing is copied.

**Tests, each seen failing first:**
- landing: red on both, Blocked with the text, no Engineer and no Tech lead; red on the card only, a fix round; the gates cannot run on main, Blocked with the reason;
- the Check: red on both, Blocked with no fix round; red on the card only, a fix round; a blocking finding with every gate green, a fix round and main never looked at;
- a gate only in the card's own `Gates:` line: a fix round;
- CI: red on both, Blocked with the text and no Engineer; red on the card only, a fix round; main's run still going, a wait and then the right answer; no such check on main, a fix round; a different check red on main, a fix round;
- the scratch clone is gone afterwards, also after a failure; a secret in the gate's output is redacted.

**Commit:** `feat(TEMPER-124): block a card for what fails on main too`

### Task 10: The docs, the briefs and two evals

**Files:**
- Modify: `README.md` (what temper builds today, how a problem is handled, the list of open cards), `lib/team/briefs/tech-lead.md` (a task that only adds tests names them under `- Files:` and `- Tests:`), `lib/team/core/decisions/stops.ts` (texts that say a finding ends the card)
- Create: `evals/engineer-rename-fix/`, `evals/tech-lead-decision/`
- Test: `test/skills-text.test.mjs`, `test/evals-layout.test.ts`, `test/team-briefs.test.ts`

- [ ] **Step 1: Write the two evals** in the shape of `evals/engineer-fix-round`, each with a grader that reads the report with `readHandoff`. They are not run here.
- [ ] **Step 2: Write the README parts** in plain English. No sentence may still say that a finding, red CI or a conflict stops the card the first time. It says that after a restart a broken pull request goes to Blocked until TEMPER-126.
- [ ] **Step 3: Run the three test files and see them pass.**
- [ ] **Step 4: Commit** — `docs(TEMPER-124): say how temper fixes what goes wrong`

**Also in Task 10** (rulings of 2026-12-24, and what earlier tasks left):
- The README says that an unknown draft refusal, and a gate or a GitHub check that fails on main too, send the card straight to Blocked; and that gates may run a second time, on main.
- `round.ts`: a refused decision is told to put the file back "as it was when the round started". Right is "the text the branch last had".
- Run the two new evals once: `pnpm evals 'engineer-rename-fix'` and `pnpm evals 'tech-lead-decision'` (Node 26, on the Mac, on the subscription). This replaces "They are not run here".

**Session 4 (user, 2026-12-25):** a fresh session does Task 10, then everything below.

---

## Session 4: after the last task

1. Run every gate in `.claude/temper.md` once.
2. **Whole-branch review** on the most capable model, in two seats: the code, and the tests with the docs. Both look at the joins first, and compare the code with "Code design". At most two fix rounds.
3. **Before the live test: how does Claude on snrdev-temper-01 sign in?** Find out whether it uses an API key or a Claude subscription, without printing any key: look only at whether a key is set and at the sign-in method, never at a value. If it needs API credit, stop and tell the user.
4. **Live test** on snrdev-temper-01 with temper-rig-ts, by `ssh incus1@incus1 "incus exec snrdev-temper-01 -- su - dev -c '…'"`. Nothing changes on incus1, `--yes` is never used, and no prompt is answered for the user.
   - RIGTS-37's Story again, without the hint about the two booleans: the finding goes through a fix round, and the card lands.
   - A finished pull request is made to conflict by merging another one, while temper keeps running: the team fixes it.
   - The result and the cost go on TEMPER-124. The test's pull requests on temper-rig-ts may be merged, and its leftovers closed.
5. Hand back to `temper:work-feature` at B6: check, then finish. Push once. The pull request lists the rulings and every difference from "Code design". Before the push, run every eval once with `pnpm evals`. An eval that is red is a finding.
6. Write what 4.6 needs on TEMPER-125, and what the event list and the held cards mean for restarts on TEMPER-126.
