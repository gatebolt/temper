# Fix rounds and refused reports Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a role finds a problem, writes a bad report, or a finished pull request breaks, the team puts it right by itself and asks the user only when a fix and a decision have both failed.

**Architecture:** A card's history is one ordered list of events. The pure core reads that list and one table of loops to give the next step. PROGRESS is the same list written on the card, so a restarted temper reads it back and asks the same core what comes next.

**Tech Stack:** TypeScript on Node 26, `node --test`, git, `gh`, Kaneo's REST API. No new dependency.

**Spec:** `.scratch/fix-rounds/spec.md` (story numbers below are its numbers). The exact rules are in "Grill decision 3" on TEMPER-124.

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
| 1 | 1, 2, 3, 4: the rules, as pure code | commits, a handover comment on TEMPER-124, then stop |
| 2 | 5, 6, 7, 8: the rules in the card build | the same |
| 3 | 9, 10, 11: PROGRESS, and what marks a card to fix | the same |
| 4 | 12, 13, 14: fixing a finished pull request, then the docs and evals | the same |
| 5 | "After the last task" | the gates, the whole-branch review, the live test, the pull request |

Sessions 1 to 4 do not push, open a pull request, run the gates or run the whole-branch review. A new session starts at the first task whose commit is not in `git log`, after reading the newest handover comment on TEMPER-124.

## Global Constraints

- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- Code reads clearly without comments; names say what they do; follow the conventions around it; invent nothing. No eslint-disable, no shims, no shortcuts. Any breach is a blocking finding.
- `lib/team/**` and `lib/watch/**`: 400 lines a file, 60 a function, complexity 12. `lib/team/core/**` does no I/O.
- No backward compatibility and no toggle.
- What no rule covers goes to Blocked with exactly what happened. No default carries on.
- Each new test is seen failing first. Fakes misbehave. Each join has a contract test.
- Commits: `feat(TEMPER-124): <what>`, lowercase, at most 80 characters, subject only. No Claude Code attribution. Commit after each task. Do not push.
- At most two fix rounds per review; what is left goes on TEMPER-124. Every ruling goes on TEMPER-124 as it is made.
- When a helper finishes, search its session log for a compaction. If there was one, a fresh reviewer checks that work again.
- `archive/TEMPER-107-team-decisions` is a starting point only: check every line against the spec, and keep only what this slice needs.
- Every git command temper runs in the clone or a worktree goes through `safeGit` or `runGit`, after the config is known to be safe.
- Everything written to the ticket is redacted before it is cut to size.

## Review Focus

1. **A role's second try starts with files the first left uncommitted:** the second try goes on with them, and the card is not Blocked for a dirty worktree. (Task 6)
2. **The user merges or closes the pull request while a fix runs:** the role is stopped, its history saved, and the card goes to Done or Backlog. (Task 13)
3. **The user moves a card that waits for a fix to another column:** no fix starts, and the label comes off. (Task 13)
4. **A finding is minor in one round and blocking in the next, or the other way round:** only a finding that blocks now and blocked before is "the same finding". (Task 4)
5. **A file name with a comma, a space or a line break in a conflict:** PROGRESS still reads back to the same name. (Task 9)

## Code design

### How a problem goes through temper

```
 a role ends ──► its report ──► accepted ──► added to the card's events ──► PROGRESS on the card
                     │                                    │
                  refused                                 ▼
                     │                     nextStep(events) reads the table of loops
          first time │ second time                        │
             ▼           ▼             ┌─────────┬────────┴─────────┬──────────────┐
        try again      Blocked       next role   fix it     someone senior decides  ask the user
        with why                                                                    (Blocked)

 landing, CI or a conflict ──► an event on the card + the label `to-fix`
                                        │  the watcher takes such a card before any in Ready
                                        ▼
             read PROGRESS ──► newest branch from GitHub ──► draft ──► nextStep(events) as above
```

### Which file uses which

```
lib/team/core (pure)
  history.ts ◄── loops.ts ◄── next-step.ts ──► step-notes.ts, models.ts
      ▲                            ▲
  ticket/progress.ts               │
lib/team                           │
  build-phases.ts, role-phases.ts ─┘      round.ts ──► own-changes.ts
  reopened-card.ts ──► ticket/progress.ts, card-worktree.ts, card-build.ts
lib/watch, lib/land.ts, lib/upkeep.ts ──► to-fix.ts ──► card-ticket.ts
```

Arrows point one way, and there is no cycle. The core knows nothing of git, Kaneo or GitHub.

### New files

| File | Its one job | Lines |
|---|---|---|
| `lib/team/core/decisions/history.ts` | the card's events, and questions about them: the last review, what came after it | 90 |
| `lib/team/core/decisions/loops.ts` | the table of loops: when to fix, when somebody decides, when to ask the user | 90 |
| `lib/team/core/decisions/step-notes.ts` | the note a step's role gets | 90 |
| `lib/team/core/restart.ts` | the text of a second try and of a decision, above the job note | 40 |
| `lib/team/core/ticket/progress.ts` | PROGRESS: events to text, and text back to events | 130 |
| `lib/team/own-changes.ts` | which files a role changed itself, without what came from main | 40 |
| `lib/team/reopened-card.ts` | a finished card opened again from PROGRESS, or why it can't be | 100 |
| `lib/team/to-fix.ts` | marks a card that landing or upkeep could not finish | 30 |
| **Total new** | | **610** |

### Changed files (about 920 lines)

| File | Change | Lines |
|---|---|---|
| `core/decisions/next-step.ts` | reads events instead of flags; fixes, decisions, asking the user | 120 |
| `core/decisions/models.ts` | one step up each round; a fix for the whole card | 20 |
| `core/decisions/stops.ts` | what was tried, for the user | 50 |
| `core/types.ts`, `core/note.ts`, `core/rules.ts`, `core/parties.ts`, `core/roles/answer.ts` | `Decision needed:`, restarts apart from the note | 90 |
| `core/roles/engineer.ts`, `core/check-proof.ts`, `core/proof-refusals.ts`, `core/rules-beyond-keys.ts` | a reason instead of a failing test; "nothing to fix" | 110 |
| `core/roles/check.ts`, `core/handoff.ts` | ids `K`; read an accepted report again | 30 |
| `core/ticket/story.ts`, `comments.ts`, `story-changes.ts` | the fourth comment | 50 |
| `round.ts`, `session-result.ts` | round numbers, tries, a changed plan or design | 100 |
| `role-steps.ts`, `role-phases.ts`, `build-phases.ts`, `build.ts`, `card-build.ts` | the new steps and second tries | 130 |
| `card-worktree.ts`, `mirror-git.ts`, `claim.ts` | the newest branch from GitHub; a card to fix | 120 |
| `lib/land.ts`, `lib/upkeep.ts`, `lib/githost/github.ts`, `lib/workflow.ts` | mark to fix instead of Blocked; back to a draft | 100 |

**Planned: about 1,530 lines of code. Plans have come out 2 to 2.5 times too small, so expect up to about 3,800.** Tests are not counted.

### The main types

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

// lib/team/core/types.ts
export type Restart =
  | { reason: 'handoff-refused'; to: Role; about: About; why: string }
  | { reason: 'decision'; from: Role; to: Role; about: About; why: string; answer: string };
```

### Why it is split this way

- **Readable:** the user's table is one constant in one file. `next-step.ts` reads as the order of a card's work.
- **One job:** no file is planned above 300 lines, and the two biggest that change stay under their limit of 400.
- **Testable:** every rule is plain data in and a step out. No process is needed to test a loop.
- **Predictable:** one list replaces three flags (`baseMerged`, `scratchCleared`, `rounds`), so they can't disagree. "Later" is a place in the list.
- **Loose coupling:** PROGRESS is that list as text. A restart needs no second set of rules.
- **Replaced:** the flags in `Progress`, `ONLY_ROUND` and `turnsInOrder` go, with their tests.

### Choices you may want to know about

- **A new label, `to-fix`,** on a card whose finished pull request broke. You can see it on the board, and it survives a restart.
- **A CI log is not in PROGRESS,** only the commit it belongs to. temper asks GitHub for the log again.
- **A second try starts with the files the first left behind,** committed or not, so good work is not lost.
- **The Tech lead's or Architect's decision costs one Opus session,** about $0.30 to $0.70 going by the live tests of 4.4.

---

## Session 1: the rules, as pure code

### Task 1: Notes for a second try and for a decision

**Files:**
- Create: `lib/team/core/restart.ts`
- Modify: `lib/team/core/types.ts`, `note.ts`, `rules.ts`, `parties.ts`, `roles/answer.ts`, `lib/team/card-worktree.ts` (`commitNote` writes the whole note file), `lib/team/round.ts` (`restarts: []`)
- Test: `test/team-note.test.ts`, `test/team-question-and-answer.test.ts`, `test/team-start-message.test.ts`

**Interfaces:**
- Consumes: `Note`, `headerLines`, `listLines`, `findingLine`
- Produces:
  - `Note` gains `{ reason: 'decision-needed'; why: string; open: [string, ...string[]] }`, first line `Decision needed:`
  - `Restart` as in Code design; `Invocation` gains `restarts: readonly Restart[]`, and `notePath` is set when there is a note or a restart
  - `restartText(restart: Restart): string`, `noteFileText(note: Note | null, restarts: readonly Restart[]): string | null`
  - `isAnswered(note: Note | null): boolean` replaces `isQuestion`: true for `question` and `decision-needed`
  - `answer` leaves `Note` (it is a restart now, for TEMPER-125 too)

- [ ] **Step 1: Write the failing tests**

```ts
test('a refused report stands above the job note, which stays as it was', () => {
  const text = noteFileText(reviewNote, [{ reason: 'handoff-refused', to: 'engineer', about: { role: 'engineer', task: 2, round: 2 }, why: 'tests is missing' }]);
  assert.equal(text, [
    'Handoff refused:', 'from: watcher', 'to: engineer', 'about: engineer, task 2, round 2', 'attempt: 2 of 2', 'why: tests is missing', '',
    noteText(reviewNote),
  ].join('\n'));
});
test('a first job without a note gives only the reason', () => assert.equal(noteFileText(null, [refused]), restartText(refused)));
test('a decision gives the answer above the open findings', ...); // "Decided:" / from: tech-lead / to: engineer / about / why / answer, blank line, job note
test('a refusal over many lines stays inside its own line of the note', ...); // line breaks in `why` become spaces
```

And in the start-message test: the keys, `to:` and `about:` of a second try equal those of the first; the message names the first line of the file; the Tech lead with a `decision-needed` note may give `answer:` alone, writes `to: watcher`, and its `about:` is the note's.

- [ ] **Step 2: Run them and see them fail** — `node --test test/team-note.test.ts test/team-question-and-answer.test.ts test/team-start-message.test.ts`; expected: `noteFileText` is not exported.
- [ ] **Step 3: Implement.** `REASONS_ANSWERED_ABOUT_THE_NOTE` gains `decision-needed`.
- [ ] **Step 4: Run them and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): keep a role's job note when it is started again`

### Task 2: A fix that no test can show failing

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

### Task 3: One list of events, and every fix in order

**Files:**
- Create: `lib/team/core/decisions/history.ts`, `lib/team/core/decisions/step-notes.ts`
- Modify: `lib/team/core/decisions/next-step.ts`, `decisions/models.ts`, `core/ticket/story-changes.ts`, `core/ticket/review-record.ts`, `lib/team/build-phases.ts`, `role-phases.ts`, `card-build.ts`, `temper-steps.ts` (all: `events` instead of the flags)
- Test: `test/team-next-step.test.ts`, `test/team-review-record.test.ts`

**Interfaces:**
- Consumes: Task 1's `Note`, Task 2's `isFixRound`
- Produces: the types in Code design (without `ask-user`, which is Task 4), and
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

### Task 4: When someone senior decides, and when the user does

**Files:**
- Create: `lib/team/core/decisions/loops.ts`
- Modify: `next-step.ts`, `step-notes.ts`, `stops.ts`
- Test: `test/team-loops.test.ts` (new), `test/team-next-step.test.ts`, `test/team-stops.test.ts`

**Interfaces:**
- Consumes: Task 3
- Produces:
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
  - the text for the user names each round's findings, the decision, and the branch.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** A round of the Architect or Tech lead with an `answer` is a decision and never the card's design or plan step.
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): ask someone senior, then the user, when a fix fails`

**End of session 1:** handover on TEMPER-124, then stop.

---

## Session 2: the rules in the card build

### Task 5: Fix rounds run

**Files:**
- Modify: `lib/team/round.ts`, `build-phases.ts`, `role-steps.ts`, `core/decisions/stops.ts` (`stopAfter` no longer stops for findings or a failed QA), `core/ticket/story-changes.ts`
- Test: `test/team-round.test.mjs`, `test/team-fix-rounds.test.mjs` (new), `test/team-build-failures.test.mjs`, `test/team-stops.test.ts`, `test/helpers/build-rig.mjs` (`work` takes a list of sessions per role, one for each round)

**Interfaces:**
- Consumes: `RoleStep.round`, `.note`, `.decision`; `whatWasTried`
- Produces: `orderRound(card, step, worktree): Round`, with the step's round and `restarts` from its decision; `testFilesOf` gives every task's tests for a card fix

- [ ] **Step 1: Write the failing tests** with the whole build and the fake Claude:
  - a blocking review: roles run `engineer 1, reviewer 1, engineer 1, reviewer 1`, the card ends `ready-to-land`, and there is no NEEDS YOU;
  - the second Engineer's note file has `Review blocking on task 1, round 1:` and R1, and NOTES shows it;
  - a blocking Check: Engineer, Reviewer, QA, Check, and the second Check's gate `git diff --name-only origin/main | grep -c '^.scratch'` finds none;
  - the same finding twice, then a decision, then a clean review: the Tech lead ran, and the Engineer's note has its answer on top;
  - blocked again after the decision: Blocked, with both rounds and the decision in NEEDS YOU;
  - the cost limit is reached before a fix round: Blocked with the cost;
  - a report that skips a finding or invents an id is refused (it still ends the card; Task 6 changes that).
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** A conflict when temper merges the base becomes a `landing-failed` event with its files, not a stop.
- [ ] **Step 4: Delete the old tests** that a finding or failed QA ends the card.
- [ ] **Step 5: Run the four files and see them pass.**
- [ ] **Step 6: Commit** — `feat(TEMPER-124): run fix rounds and decisions in the card build`

### Task 6: A second try after a bad report

**Files:**
- Modify: `lib/team/round.ts`, `role-steps.ts`, `role-phases.ts`, `build.ts`, `build-phases.ts`, `core/decisions/stops.ts`, `core/ticket/story-changes.ts`
- Test: `test/team-second-try.test.mjs` (new), `test/team-round.test.mjs`, `test/team-stops.test.ts`

**Interfaces:**
- Consumes: `Restart`, `noteFileText`
- Produces:
  - `Round` gains `failedTries: readonly { sessionId: string; why: string }[]`
  - `secondTry(round: Round, why: string, worktree: CardWorktree): Round`: same step, `startCommit` and `filesAtStart`; new session id; the refusal as a restart, last on top; earlier session ids passed to `RoundFacts`
  - `whyTryAgain(result: SessionResult): string | null`: the refusal, or `it ended without writing a report`; null for anything else

- [ ] **Step 1: Write the failing tests:**
  - refused, then good: the card goes on, and the second note file starts `Handoff refused:` with the exact refusal and has the first note beneath;
  - refused on a fix round: the second try must still answer `previous:`;
  - refused twice in different ways: Blocked, with both reasons; no third session;
  - no report, then good: the card goes on; no report twice: Blocked;
  - a proof command that only the first try ran is accepted from its log;
  - the first try left a file uncommitted: the second try starts all the same (Review Focus 1);
  - the first try left the branch: Blocked, no second try;
  - a crash, a broken tool or a question: Blocked at once, as today;
  - a second try is not a new round: the next Reviewer's round is 1;
  - both sessions are in NOTES and REPORTS with their costs, and STATUS says `try 2 of 2`;
  - the cost limit is reached after the first try: Blocked, no second session.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** The first try's history is saved before the second starts, by the `saving` phase that exists.
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): give a refused report one more try`

### Task 7: Whose change is it

**Files:**
- Create: `lib/team/own-changes.ts`
- Modify: `lib/team/session-result.ts`, `round.ts`, `card-worktree.ts` (`mainInBranch(): string`, the newest main commit in the branch, by the mirror's refs), `core/roles/field-checks.ts`
- Test: `test/team-own-changes.test.mjs` (new), `test/team-session-result.test.mjs`

**Interfaces:**
- Consumes: `changesBetween`
- Produces:
  - `ownChanges(worktree: string, range: { from: string; to: string }, main: { atStart: string; now: string }): FileChange[]`: leaves out a file whose content at `to` is main's, when main moved during the range
  - `strayCommitProblem(role: Role, changedFiles: readonly string[]): string | null`, used for done, question and stuck reports of a role that may not write code

- [ ] **Step 1: Write the failing tests** on a real git repo:
  - the Engineer merges main and solves a conflict in `a.ts`: `a.ts` is its own, `b.ts` from main is not, and the design check passes;
  - it changes a file that main also changed: its own;
  - it changes a file outside the design in the same round: refused, as today;
  - main did not move: the result is what `changesBetween` gives;
  - a Tech lead commits code, is refused, and leaves the commit: refused again; it reverts the commit: accepted;
  - an Architect commits code and asks a question, or says it is stuck: refused with the stray file's name;
  - an Engineer that is stuck with committed code: accepted as stuck.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** The same filter goes on `changedBeforeRun`, so a file from main is not "code changed first".
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): count only a role's own changes`

### Task 8: A decision that changes the plan or the design

**Files:**
- Modify: `lib/team/round.ts` (`readPlanning`), `lib/team/role-phases.ts`, `lib/team/core/plan.ts`, `core/rules-beyond-keys.ts`, `lib/team/briefs/tech-lead.md`, `lib/team/briefs/architect.md`, `lib/team/briefs/check.md`
- Test: `test/team-plan.test.ts`, `test/team-fix-rounds.test.mjs`, `test/team-briefs.test.ts`

**Interfaces:**
- Consumes: Task 4's decision step, `finishedTasks(progress): PlanTask[]` (add it to `history.ts`)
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

## Session 3: PROGRESS, and what marks a card to fix

### Task 9: PROGRESS as text, and back

**Files:**
- Create: `lib/team/core/ticket/progress.ts`
- Modify: `lib/team/core/handoff.ts`
- Test: `test/team-progress.test.ts` (new), `test/team-handoff.test.ts`

**Interfaces:**
- Consumes: `CardEvent`, `Refusal`, `Fields`
- Produces:
  - `progressLines(facts: { ticket: string; branch: string; events: readonly CardEvent[]; now: string; because: string; next: string }): string[]`
  - `readProgress(lines: readonly string[]): { ticket: string; branch: string; steps: RecordedStep[] } | Refusal`
  - `type RecordedStep`: like `CardEvent`, with `HandoffName` and `result` in place of the handoff, and no CI log
  - `readAcceptedHandoff(fileName: string, text: string): DoneHandoff | Refusal`: fields, findings and `previous`, without judging again; `proof` is empty

The exact text:

```
card: TEMPER-200
branch: feat/TEMPER-200-csv-export
done:
- architect, the whole card, round 1: passed, <40-character commit>..<40-character commit>, session <id>
- reviewer, task 1, round 1: blocking R1 R3, <commit>..<commit>, session <id>
- qa, the whole card, round 1: failed C2 docs, <commit>..<commit>, session <id>
- temper: merged main
- temper: took .scratch/ out of the branch
- temper: the pull request is ready to merge
- temper: the gates failed: "<one line, as a JSON string>"
- temper: CI failed at <commit>
- temper: conflict in ["a, b.ts","c.ts"]
now: engineer, task 1, round 2, try 1 of 2
because: the review found R1 and R3
next: reviewer, task 1, round 2
```

- [ ] **Step 1: Write the failing tests:**
  - every kind of event, written and read back, is equal;
  - for each script of Task 3's table, at every step, `nextStep` gives the same from the events and from the events read back with their reports (the contract test for the restart);
  - file names with a comma, a space, a quote and a line break read back the same (Review Focus 5);
  - refused, naming the line: an unknown line, a short commit, a line cut in the middle, a missing `card:`, `done:` twice;
  - an accepted report of each role, from its examples, reads back with the same fields, findings and `previous`.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): write a card's progress as text that reads back`

### Task 10: PROGRESS on the ticket

**Files:**
- Modify: `lib/team/core/ticket/story.ts`, `comments.ts`, `story-changes.ts`, `lib/team/ticket-writer.ts`, `role-phases.ts`, `build-phases.ts`, `lib/board.ts` (`Comment` gains `userId`), `lib/team/card-ticket.ts`
- Test: `test/team-ticket-comments.test.ts`, `test/team-ticket-writer.test.mjs`, `test/team-card-build.test.mjs`

**Interfaces:**
- Consumes: `progressLines`, `readProgress`
- Produces:
  - `CardStory` gains `progress: string[]`; the comment's title is `📍 **PROGRESS**`
  - `progressOnCard(comments: readonly Comment[], botId: string): string[] | Refusal`: the lines of the newest build's PROGRESS, its parts joined

- [ ] **Step 1: Write the failing tests:**
  - after every step of a whole build the comment equals `progressLines` for that step, and it is written before the next role starts;
  - Kaneo down after a role: no next role starts, and PROGRESS is right once Kaneo is back;
  - 80 steps: two parts, joined back to the same lines, with no line cut in two;
  - a comment by another user with the same title is ignored; only that one there: refused, `there is no PROGRESS comment by temper`;
  - two by temper for the same build: the one with the newest update wins;
  - a missing second part: refused;
  - a secret in a gate's line is redacted.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** Check on the board which field gives a comment's last update. If Kaneo gives none, take the one with more `done:` lines, and record that as a ruling.
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): keep a progress comment on the card`

### Task 11: What breaks a finished card marks it to fix

**Files:**
- Create: `lib/team/to-fix.ts`
- Modify: `lib/land.ts`, `lib/upkeep.ts`, `lib/workflow.ts` (`LABEL.toFix = 'to-fix'`), `lib/watch/pr-upkeep.ts`, `lib/watch/card-speaker.ts`
- Test: `test/land.test.mjs`, `test/upkeep.test.mjs`, `test/watch-upkeep.test.mjs`

**Interfaces:**
- Consumes: `LandingFailure`, `continueStory`
- Produces:
  - `CardSpeaker` gains `sendToFix(card: Card, failure: LandingFailure): Promise<void>`: PROGRESS gets the event, the card moves to In Progress, then the label
  - `Refusal` in `land.ts` gains `failure: LandingFailure | null`; only a failed gate, a gate that timed out and a conflict have one

- [ ] **Step 1: Write the failing tests:**
  - a failed gate at landing: `to-fix`, In Progress, no NEEDS YOU, `ready-to-land` off;
  - red CI: the same, with the commit in PROGRESS;
  - main conflicts with a card In Review: the same, with the files;
  - still Blocked, each as today: a push GitHub declines, a clone not to be trusted, others' commits, gates that could not run;
  - a pull request that reaches In Review adds `ready to merge` to PROGRESS, once;
  - a card with `to-fix` is skipped by upkeep, apart from merged and closed;
  - Kaneo fails between the event and the label: the next poll finishes it, with one event;
  - a card with no story file, never built by the team: Blocked, as today.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** Until Task 13 a card with `to-fix` is claimed as any In Progress card and Blocked.
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): mark a finished card that broke as one to fix`

**End of session 3:** handover on TEMPER-124, then stop.

---

## Session 4: fixing a finished pull request

### Task 12: The branch as it is on GitHub

**Files:**
- Modify: `lib/team/card-worktree.ts`, `lib/team/mirror-git.ts`, `lib/githost/github.ts` (`markDraft(number: number): void`, by `gh pr ready --undo`)
- Test: `test/team-card-worktree.test.mjs`, `test/githost.test.mjs`

**Interfaces:**
- Produces:
  - `reopenWorktree(ctx: Ctx, names: CardNames): CardWorktree | { cannot: string }`
  - `CardWorktree` gains `readAt(commit: string, file: string): string | null`, `filesAt(commit: string): Set<string>` and `holds(commit: string): boolean` (the commit is in the branch)

- [ ] **Step 1: Write the failing tests** on a real git repo:
  - GitHub's branch has temper's merge of main and a commit by the user: the worktree has both, by fast-forward;
  - the worktree is gone: it is made again from GitHub's branch;
  - the clone has a commit that GitHub lacks, and GitHub one that the clone lacks: `cannot`, and nothing changes;
  - the branch is gone from GitHub: `cannot`;
  - the worktree has uncommitted changes outside `.scratch/`: `cannot`, naming them;
  - a rebased branch: `holds` is false for an old commit;
  - a worktree whose `.git` was changed: refused, as today;
  - `markDraft` on a repo without drafts throws `DraftsUnavailable`.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): open a card's branch again as it is on github`

### Task 13: Fixing a finished pull request

**Files:**
- Create: `lib/team/reopened-card.ts`
- Modify: `lib/team/claim.ts`, `card-build.ts` (a build can start from a `Progress` and a worktree), `build-phases.ts`, `backup.ts`, `core/decisions/stops.ts`
- Test: `test/team-reopened-card.test.mjs` (new), `test/watch-team.test.mjs`, `test/team-claim.test.mjs`

**Interfaces:**
- Consumes: Tasks 9 to 12
- Produces: `reopenCard(o: CycleOptions, ctx: Ctx, card: Card): Promise<{ progress: Progress; worktree: CardWorktree; designFiles: string[] } | NeedsYou>`

- [ ] **Step 1: Write the failing tests:**
  - red CI, a new watcher with an empty memory, then: draft, Engineer with the CI log in its note, Reviewer, QA, Check, landing, ready again;
  - a conflict with main where the user pushed a commit too: the user's commit is in the final branch;
  - nothing to fix: no Reviewer, QA or Check, and landing runs again;
  - CI red twice: the Tech lead decides; three times: Blocked;
  - Blocked with the reason, each before any role starts: PROGRESS deleted; cut; by somebody else; a commit that is gone; a plan that can't be read at its commit;
  - a card to fix is taken before one in Ready, and waits while another is built;
  - no drafts: STATUS says `don't merge yet`;
  - the user merges, or closes, while the Engineer works (Review Focus 2);
  - the user moves the card to Backlog before the fix starts: no session, and the label is off (Review Focus 3);
  - an In Progress card without `to-fix`: Blocked until TEMPER-126, as today.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** The label comes off once the build has started, so a watcher that dies before that tries again. No install runs unless the worktree was made anew.
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): fix a finished pull request that broke`

### Task 14: The docs, the briefs and the evals

**Files:**
- Modify: `README.md` (what temper builds today, how a problem is handled, PROGRESS, `to-fix`, the list of open cards), `lib/team/briefs/tech-lead.md` (a task that only adds tests names them under `- Files:` and `- Tests:`), `lib/team/core/proof-refusals.ts` (a run joined to another command is named), `lib/team/core/decisions/stops.ts` (texts that say a finding ends the card)
- Create: `evals/engineer-rename-fix/`, `evals/tech-lead-decision/`, `evals/engineer-second-try/`
- Test: `test/skills-text.test.mjs`, `test/evals-layout.test.ts`, `test/team-check-proof.test.ts`

- [ ] **Step 1: Write the failing test** for the refusal: a failing test that ran only as `npm test | tail -5; node --test a.test.ts` is refused with that whole command in the text.
- [ ] **Step 2: Run it and see it fail; implement; see it pass.**
- [ ] **Step 3: Write the three evals** in the shape of `evals/engineer-fix-round`, each with a grader that reads the report with `readHandoff`. They are not run here.
- [ ] **Step 4: Write the README parts** in plain English. No sentence may still say that a finding, red CI or a conflict stops the card the first time.
- [ ] **Step 5: Run the three test files and see them pass.**
- [ ] **Step 6: Commit** — `docs(TEMPER-124): say how temper fixes what goes wrong`

**End of session 4:** handover on TEMPER-124, then stop.

---

## Session 5: after the last task

1. Run every gate in `.claude/temper.md` once.
2. **Whole-branch review** on the most capable model, in two seats, as the diff is too big for one: the code, and the tests with the docs. Both look at the joins first, and compare the code with "Code design". At most two fix rounds.
3. **Live test** on snrdev-temper-01, by `ssh incus1@incus1 "incus exec snrdev-temper-01 -- su - dev -c '…'"`. Nothing changes on incus1, `--yes` is never used, and no prompt is answered for the user.
   - RIGTS-37's Story again, without the hint about the two booleans: a fix round, then it lands.
   - A role made to write a bad report, by one wrong line in its brief on the VM only: one second try with the reason. The brief is put back afterwards.
   - The finished pull request is made to conflict by merging another one, with the watcher restarted in between: it is fixed from PROGRESS.
   - The result and the cost go on TEMPER-124. The test's pull requests on temper-rig-ts may be merged, and its leftovers closed.
4. Hand back to `temper:work-feature` at B6: check, then finish. Push once. The pull request lists the rulings and every difference from "Code design".
5. Write what 4.6 needs on TEMPER-125, and what is left for restarts on TEMPER-126.
