# Docs criteria in plans: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A plan can give a docs-only criterion to the Tech writer, who is told about it, must answer it, and gets it back when QA fails it.

**Architecture:** A plan becomes an object with its tasks and its docs criteria, so the docs criteria go wherever the plan goes. One new module owns the section's text format. The decisions (who runs next, who fixes what) read the docs criteria from the plan. The Tech writer learns of them through a standing note, as an Engineer learns of a task without tests.

**Tech Stack:** TypeScript on Node 26, `node --test`, no new dependency.

**Spec:** `.scratch/docs-criteria-in-plans/spec.md`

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

## Global Constraints

- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- The user's narrower rule for this repo: while building, run single tests by name (`--test-name-pattern`), each seen failing first. Run each test file you changed once in full just before the commit. Task 1 changes a type that most team tests use, so there `pnpm typecheck` is the guide and the changed test files run once.
- Test command: `PATH="$(dirname "$(xcrun -f git)"):$PATH" fnm exec --using=26 node --test --test-concurrency=14 test/<file> ...`
- Section heading, exactly: `## For the Tech writer`
- Line shape, in the plan and in the report: `<criterion> — <doc file> — <what>`, as in `C3 — README.md — explain how to export to CSV, with an example`
- Report key, exactly: `criteria`
- A criterion has one owner: a task (or several) or the Tech writer, never both.
- A plan that was accepted before never meets a new refusal.
- Every file stays under 400 lines and every function under 60 (ESLint). `lib/team/core/rules-beyond-keys.ts` is at the limit, so new rule text goes in another module. No `eslint-disable`.
- Code reads without comments. Add one only for a reason the code cannot show.
- Commits: subject line only, no body, no trailer, no attribution. `feat(TEMPER-161): …`, `refactor(TEMPER-161): …`, `test(TEMPER-161): …` or `docs(TEMPER-161): …`, lowercase, at most 80 characters.

## Code design

```
types.ts            DocsCriterion, DocsCriteriaNote
   ↑
docs-criteria.ts    the section and its line: read and write (new)
   ↑
plan.ts             Plan = tasks + docsCriteria; every check on a plan
   ↑
decisions/          pieces.ts      which docs criteria count now
                    split-checks   a piece is covered by tasks or the section
                    next-step      the Tech writer runs again; who gets a QA failure
   ↑
round.ts            the standing note for the Tech writer
roles/tech-writer   the report must answer each one
roles/qa            a failure is the product's or the docs'
```

| File | Its job in this change | About |
|---|---|---|
| `core/docs-criteria.ts` (new) | read the section, write a line, the rule text for both roles | 90 lines |
| `core/plan.ts` | `Plan` type, one owner, coverage, list every problem | +60 |
| `core/types.ts` | two types | +10 |
| `core/paths.ts` | `isDocFile`, moved out of `field-checks.ts` | +5 |
| `core/decisions/pieces.ts`, `split-checks.ts` | docs criteria on split cards | +30 |
| `core/decisions/next-step.ts`, `history.ts`, `step-notes.ts`, `role-step.ts`, `turn-after.ts` | routing and the rerun | +40 |
| `core/roles/qa.ts`, `tech-writer.ts`, `core/retry-note.ts`, `round.ts` | failures, answers, the note | +70 |
| `planning-files.ts`, `scripts/kept-plans.ts` | use the new checks | +20 |

**Why `Plan` is an object.** About 20 places pass a card's plan on as `{ plan, events }`. A second field beside it could be dropped at any of them without an error. Inside the plan it cannot get lost. The cost is a mechanical change in the places that read tasks, which is task 1, on its own.

**Why the note.** The Tech writer's report rules already depend on their notes. So the list they are told and the list they are checked against are one and the same.

**No long file is made or replaced.** Any move away from this design is a ruling with its reason.

## Review Focus

- The plan says `./README.md` and the report says `README.md`: they are the same file, so the answer counts. (Task 4)
- The user deletes C3 from the card after planning: the card still reaches landing and never loops on the Tech writer. (Task 4)
- The Tech writer's report is refused, or their round is cut off: the next session still has the list of criteria. (Task 4)
- A piece with a docs criterion is taken out, or taken out and brought back: the plan is not refused for its old line, and the Tech writer is not told of a criterion that no longer counts. (Task 3)
- QA fails the docs criterion and the docs in general in one round: the Tech writer gets one round with both lines. (Task 5)

- Known and accepted: when the user deletes an earlier criterion and the rest are renumbered, a QA failure can go to the wrong role for one round. A finding of the Check names no criterion, so it goes to the Engineer, as today.

---

### Task 1: Make a plan an object

Behaviour stays the same. The existing tests are the proof.

**Files:**
- Modify: `lib/team/core/plan.ts`, `lib/team/core/types.ts`, `lib/team/core/decisions/{history,pieces,split-checks,next-step,turn-after}.ts`, `lib/team/core/ticket/built-so-far.ts`, `lib/team/{planning-files,round-result,role-steps,memory-on-card}.ts`, `scripts/kept-plans.ts`, and any other reader `pnpm typecheck` names
- Test: the tests and helpers that build a `Progress` or call `readPlan`

**Interfaces:**
- Produces: in `types.ts`, `export type DocsCriterion = { id: string; file: string; what: string }`
- Produces: in `plan.ts`, `export type Plan = { tasks: readonly PlanTask[]; docsCriteria: readonly DocsCriterion[] }`
- Produces: `readPlan(markdown, against): Plan | Refusal`, `readAcceptedPlan(markdown): Plan | Refusal`
- Produces: `Progress = { plan: Plan | null; events: readonly CardEvent[] }`
- Produces for tests: in `test/helpers/follow-card.ts`, `planWith(tasks: readonly PlanTask[], docsCriteria?: readonly DocsCriterion[]): Plan`. `follow` and its `newPlans` take a `Plan` or a list of tasks, so that calls such as `follow(twoTasks)` stay.

- [ ] **Step 1:** Add the types. `docsCriteria` is `[]` everywhere for now. Functions that only need tasks (`finishedTasks` aside, which takes a `Progress`) keep taking `readonly PlanTask[]`.
- [ ] **Step 2:** Follow `pnpm typecheck` until it is clean. `.mjs` tests are not type-checked: search them for `plan:` and `.plan`, and put those right by hand.
- [ ] **Step 3:** Run each changed test file once. Expected: the same tests pass as before, with no assertion changed except for the shape.
- [ ] **Step 4:** Commit `refactor(TEMPER-161): make a plan an object with its tasks`

### Task 2: List every problem of a refused plan

**Files:**
- Modify: `lib/team/core/plan.ts`, `lib/team/core/decisions/split-checks.ts`, `lib/team/planning-files.ts`, `scripts/kept-plans.ts`
- Test: `test/team-plan.test.ts`, `test/team-split-checks.test.ts`, `test/team-round.test.mjs`

**Interfaces:**
- Consumes: `Plan` from task 1
- Produces: in `plan.ts`, `export function refusalOf(problems: readonly string[]): Refusal | null`. None gives null. One gives that problem, word for word as today. More give `2 problems: (1) <first>; (2) <second>`, on one line, as a note's `why:` is one line.
- Produces: the checks on a plan return `string[]` in place of `string | null`: `pieceTasksProblems`, and the private checks behind `readPlan`.

- [ ] **Step 1:** Write the failing test, the ROW-46 plan:

```ts
test('readPlan: a plan with no tests that also misses a criterion hears of both', () => {
  const markdown = task(1, MODEL, FILES, NO_TESTS, '- Criteria: C1');
  assert.deepEqual(readPlan(markdown, AGAINST), {
    refused:
      '2 problems: (1) no task names a test file: only on a chore may every task have "- Tests: none"; ' +
      '(2) no task covers C2',
  });
});
```

- [ ] **Step 2:** Run it by name. Expected: FAIL, as `refused` has only the first problem.
- [ ] **Step 3:** Add failing tests for: two tasks that each lack a line name both tasks; one task with a bad model line and no `- Criteria:` line names both; two files outside the design are both named; a badly written heading together with a missing line names only the headings, as the tasks cannot be told apart then; a changed finished task together with an uncovered criterion (`test/team-round.test.mjs`); a split that breaks a rule together with a plan problem.
- [ ] **Step 4:** Implement in two levels. First everything that stops the lines from being read: all bad headings, or else the numbering and every unreadable line of every task. Only when all lines can be read, everything about what the plan says: tests, design files, unknown criteria, coverage, then in `planning-files.ts` changed, dropped and renumbered tasks and the pieces. When the split itself is refused, list it with the plan's own problems and leave the pieces check out, as it would judge by a wrong split. `readAcceptedPlan` uses the first level only.
- [ ] **Step 5:** Run the changed test files. Expected: PASS, with every existing refusal of one problem unchanged.
- [ ] **Step 6:** Commit `feat(TEMPER-161): list every problem of a refused plan at once`

### Task 3: Let a plan give a criterion to the Tech writer

**Files:**
- Create: `lib/team/core/docs-criteria.ts`, `test/team-docs-criteria.test.ts`
- Modify: `lib/team/core/plan.ts`, `lib/team/core/paths.ts`, `lib/team/core/roles/field-checks.ts`, `lib/team/core/decisions/{pieces,split-checks}.ts`, `lib/team/core/rules-beyond-keys.ts`, `lib/team/briefs/tech-lead.md`, `scripts/kept-plans.ts`
- Test: also `test/team-plan.test.ts`, `test/team-split-checks.test.ts`, `test/team-pieces.test.ts`, `test/team-start-message.test.ts`

**Interfaces:**
- Consumes: `refusalOf`, `Plan`, `DocsCriterion`
- Produces: in `paths.ts`, `isDocFile(path: string): boolean`: `*.md`, or under `docs/` or `examples/`. `strayCommitProblem` uses it.
- Produces: in `docs-criteria.ts`:
  - `DOCS_SECTION = '## For the Tech writer'`
  - `DOCS_CRITERION: TextFormat`, shape `<criterion> — <doc file> — <what>`
  - `docsCriterionLine(criterion: DocsCriterion): string`
  - `readDocsCriterion(item: string): DocsCriterion | Refusal`, with the path through `repoPath`
  - `readDocsSection(lines: readonly string[]): { docsCriteria: DocsCriterion[]; problems: string[] }`, on lines without fenced blocks or comments
  - `PLAN_DOCS_RULE: string`, for the Tech lead
- Produces: in `pieces.ts`, `docsCriteriaThatCount(progress: Progress): readonly DocsCriterion[]`: those of the plan, without the ones of pieces that were left out.

- [ ] **Step 1:** Write failing tests for reading a plan. `DOCS = '## For the Tech writer\n\n- C2 — ./README.md — explain the export'`, above a task that covers C1:
  - accepted, with `docsCriteria` `[{ id: 'C2', file: 'README.md', what: 'explain the export' }]`
  - accepted: a second line for C2 with `CHANGELOG.md`; an indented line right under an item, which belongs to it; an en dash in place of the long dash
  - accepted: a plan without the section gives `docsCriteria: []`
- [ ] **Step 2:** Write failing tests for each refusal, with these words:

| Plan | Refusal |
|---|---|
| `- C2 — README.md` | `a line for the Tech writer is "- <criterion> — <doc file> — <what>": - C2 — README.md` |
| `- C2 — src/a.ts — x` | `C2: src/a.ts is not a doc, which is *.md or under docs/ or examples/: give C2 to a task` |
| `- C9 — README.md — x` | `for the Tech writer: C9 is not a criterion on the card` |
| C2 in the section and in task 1 | `C2 is given to task 1 and to the Tech writer: keep one` |
| C2 in the section and in task 1, which is finished | `C2 is in task 1, which is finished, so take it out of "## For the Tech writer"` |
| ``- C2 — `README.md` — x`` | ``for the Tech writer: C2 takes a plain path, not markup: `README.md` `` |
| the same criterion and file twice | `for the Tech writer: C2 — README.md is there twice` |
| the section below a task | `"## For the Tech writer" goes above the first task` |
| the section twice | `"## For the Tech writer" is there twice` |
| the section with no line | `"## For the Tech writer" has no line: write one, or leave the section out` |
| `### For the tech writer`, or bold | `the heading for the Tech writer's criteria is "## For the Tech writer": <the line>` |
| C2 nowhere | `nobody covers C2: name it in a task, or under "## For the Tech writer" when only docs are needed` |

  The last one replaces `no task covers …`, so change the tests that expect the old words. A piece's version is `nobody covers C2 of the piece <name>: …`, with the same ending.
- [ ] **Step 3:** Write failing tests that `readAcceptedPlan` accepts each refused shape in the table. It keeps the lines it can read and passes over the rest.
- [ ] **Step 4:** Implement. The section runs from its heading to the next `#` or `##` heading, or the first task. It holds criterion lines only: any other line is refused, so that nothing is passed over in silence. Shape problems belong to the first level of task 2, all others to the second. The one-owner check needs `Progress`, so it runs in `planning-files.ts` beside `changedFinishedTask`, and `scripts/kept-plans.ts` calls it too. It passes over dropped tasks: the plan must keep them as they are, and nobody builds them. Only `C<number>` is read as a criterion.
- [ ] **Step 4a:** Failing test in `test/team-round.test.mjs`, then implement: in an answer to a question about the whole card, a criterion that the plan before did not give to the Tech writer is refused, beside `addedTask`: `C4 is new for the Tech writer, but the question is about the whole card: leave the plan as it is, and put the work in your answer`. Without this the Tech writer would be next while the answer belongs to the role that asked, and `answersFor` throws on every try. `noNewTaskRule` says the same.
- [ ] **Step 5:** Write failing tests for split cards, then implement in `split-checks.ts` and `pieces.ts`:
  - a line covers a criterion of a planned piece
  - a new line for a piece that is not planned yet is refused: `for the Tech writer: C4 is of a piece that is not planned yet`
  - a line that the plan had before is never refused for its piece, so a piece that was taken out does not block the next plan
  - `docsCriteriaThatCount` leaves out the criteria of a left-out piece, and has them again once the piece is back
  - `docsCriteriaThatCount` leaves out a criterion that a task names, unless that task was dropped. So text in an old plan that only looks like the section takes nothing from a task.
  - a later piece whose criteria are all docs-only is accepted with no new task, counts as built (so the user can no longer take it out, which is accepted), and the walk goes on to the next step. The split can no longer change then, so a refusal would leave the card stuck.
- [ ] **Step 6:** Change what the Tech lead is told, with a failing test in `test/team-start-message.test.ts` first. `PLAN_DOCS_RULE` goes right after the task lines and says: when only docs can meet a criterion, put it above the first task under this heading, one line for each file, shown fenced with the C3 example. A criterion that needs any code goes to a task. Never give one to both. Leave the section out when there is no such criterion. The rule for splitting a card gains: *Put a docs-only criterion in a piece that also has code.*
- [ ] **Step 7:** In `tech-lead.md`, replace "Every acceptance criterion you plan for is covered by at least one task." with "Every acceptance criterion you plan for has one owner: a task when it needs any code, or the Tech writer when it needs only docs. Your rules show how to give one to the Tech writer." Replace the paragraph "Plan code and tests only…" with "Tasks are for code and tests, so no task is only docs. The Tech writer runs after the tasks."
- [ ] **Step 8:** Run the changed test files. Expected: PASS.
- [ ] **Step 9:** Commit `feat(TEMPER-161): let a plan give a docs criterion to the tech writer`

### Task 4: Tell the Tech writer, and have the report answer

**Files:**
- Modify: `lib/team/core/types.ts`, `lib/team/core/retry-note.ts`, `lib/team/round.ts`, `lib/team/core/docs-criteria.ts`, `lib/team/core/rules-beyond-keys.ts`, `lib/team/core/roles/tech-writer.ts`, `lib/team/core/decisions/{role-step,next-step,turn-after}.ts`, `lib/team/briefs/tech-writer.md`
- Test: `test/team-note.test.ts`, `test/team-round.test.mjs`, `test/team-start-message.test.ts`, `test/team-next-step.test.ts`, the test file that holds the Tech writer's report rules, and a new `test/team-docs-criteria-build.test.mjs` on `test/helpers/build-rig.mjs`

**Interfaces:**
- Consumes: `docsCriteriaThatCount`, `docsCriterionLine`, `readDocsCriterion`, `DOCS_CRITERION`
- Produces: `DocsCriteriaNote = { reason: 'docs-criteria'; to: Role; about: About; criteria: readonly DocsCriterion[] }`, part of `RetryNote`
- Produces: `RoleStep.docsCriteria: readonly DocsCriterion[]`, `[]` for every other role and in `FIRST_SESSION`
- Produces: in `retry-note.ts`, `docsCriteriaIn(retryNotes: readonly RetryNote[]): readonly DocsCriterion[]`
- Produces: in `round.ts`, `docsCriteriaNotes(step: RoleStep): DocsCriteriaNote[]`, exported for the evals' tests as `noTestsPlannedNotes` is

- [ ] **Step 1:** Failing test for the note's text, then implement:

```
Criteria for you:
from: tech-lead
to: tech-writer
about: tech-writer, the whole card, round 1
criteria:
- C3 — README.md — explain how to export to CSV, with an example
what to do: make the docs meet each of these, as the card words it. This comes on top of your usual job.
```

  Take the header lines from `headerLines`, so the `about:` line follows the house style. The note stands on every round of the Tech writer, with the other standing notes.
- [ ] **Step 2:** Failing tests for the report, then implement. The key is `criteria`, a list of `DOCS_CRITERION` items, there only when `docsCriteriaIn(retryNotes)` has any, and required unless `findings` is given.
  - every criterion answered: accepted, also with `docs: none — …` when the docs met it already
  - one line for a criterion that the plan gave two files: accepted, as each criterion needs one line at least
  - C3 unanswered: `criteria: C3 has no line: say where in the docs it is met`
  - C3 unanswered beside a minor finding: refused with the same words; beside a blocking finding: accepted
  - C1, which is not theirs: `criteria: C1 is not one of the criteria given to you`
  - a file that is no doc: `criteria: src/a.ts is not a doc`; one in backticks: `criteria: C3 takes a plain path, not markup`
  - the key on a card with no docs criteria: refused by the existing rule for unknown keys
  - a fix round answers them again
  - Add one example to the role's spec with a docs criterion.
- [ ] **Step 3:** Failing tests for the next step, then implement in `docsStep`:
  - after an accepted round that answers C3, QA is next
  - when a decision changes the plan and gives the Tech writer C2 as well, the Tech writer runs again before QA
  - when a Tech lead's `round` (never an `answered` event) after their last report gives them a second file for C3, which that report does not name, the Tech writer runs again
  - after a blocking finding and its fix, the Tech writer runs again, as today
  - when their blocking report leaves one of their criteria unanswered, the decision about it may not move the work to a new card: `mayMakeCard` is false
  - `turnAfter` for a Tech writer with docs criteria gives the step after them, so `passedFields` must answer them
  - a plan without docs criteria gives the same order as before
- [ ] **Step 4:** Tests from Review Focus: `./README.md` and `README.md` are one file; the second try after a refused report still has the note; a round that goes on after a stop still has it.
- [ ] **Step 5:** Whole card runs in `test/team-docs-criteria-build.test.mjs`:
  - a card with `C3: the readme explains the export`, planned with the section, reaches In Review with one pull request and no NEEDS YOU, and the Tech writer's prompt names C3
  - a card whose plan was accepted before the update, with a `### For the tech writer` heading in a task's free text, is restored after a restart and reaches In Review
  - C3 is deleted from the card once it is planned: it still reaches In Review, and the Tech writer ran once
- [ ] **Step 6:** In `tech-writer.md`, under "What you read", add: "Your note can list criteria that are yours, each with a file and what to write. Meet every one as the card words it: where the two differ, the card wins. Your report then says where in the docs each one is met." Under "Where you stop", add: "When a code problem keeps you from meeting one, report the finding and leave that criterion out."
- [ ] **Step 7:** Run the changed test files. Expected: PASS.
- [ ] **Step 8:** Commit `feat(TEMPER-161): have the tech writer answer the criteria given to them`

### Task 5: Send a failed docs criterion back to the Tech writer

**Files:**
- Modify: `lib/team/core/roles/qa.ts`, `lib/team/core/decisions/{history,step-notes,next-step,docs-only-steps,left-docs-only}.ts`
- Test: `test/team-next-step.test.ts`, `test/team-docs-criteria-build.test.mjs`

**Interfaces:**
- Consumes: `docsCriteriaThatCount`
- Produces: `qaFailures(handoff: DoneHandoff, ofTechWriter: readonly string[]): { product: string[]; docs: string[] }`. `docs` has QA's lines for failed criteria in `ofTechWriter`, then the `docs:` line when that failed. `product` has the other failed criteria.
- Produces: `lastFailureToFix(events, task, ofTechWriter: readonly string[])`, `fixNote(failed, to, round, ofTechWriter: readonly string[])`. The routes without a plan pass `[]`.
- A failed criterion is the Tech writer's when the plan gives it to them now, or when their last report before that QA round has a `criteria:` line for it. The second half keeps an old failure from going to the Engineer after a decision moved the criterion to a new task.

- [ ] **Step 1:** Failing tests in `test/team-next-step.test.ts`, on a plan that gives C2 to the Tech writer:

| QA says | Who runs next |
|---|---|
| C2 fail | Tech writer round 2 with `qa-failed` and only the C2 line, then QA. No Engineer. |
| C1 fail, C2 fail | Engineer with only C1, Reviewer, Tech writer with only C2, QA |
| C2 fail, docs fail | one Tech writer round with both lines, then QA |
| C2 fail twice in a row | the Tech lead decides, then the Tech writer with that decision |
| C2 fail, on a plan where a task covers C2 | Engineer, as today |
| C2 fail twice, and the decision moves C2 to a new task 3 | Engineer on task 3, its Reviewer, the Tech writer, QA. No whole-card Engineer. |

- [ ] **Step 2:** Run them by name. Expected: FAIL, as the Engineer runs next.
- [ ] **Step 3:** Implement. The text that shows the user what was tried lists every failed line, as today.
- [ ] **Step 4:** Whole card run: QA fails C3 once, the Tech writer fixes it, QA passes, and the card reaches In Review. The Engineer ran once for each task.
- [ ] **Step 5:** Run the changed test files. Expected: PASS.
- [ ] **Step 6:** Commit `feat(TEMPER-161): send a failed docs criterion back to the tech writer`

### Task 6: Role evals and the README

**Files:**
- Create: `evals/tech-lead-docs-criterion/`, `evals/tech-writer-given-criterion/`, each with `invocation.json`, `scaffold-case.sh` and `graders/`; `test/evals-docs-criteria.test.ts`
- Modify: `test/helpers/eval-history.ts`, `README.md`

**Interfaces:**
- Consumes: `docsCriteriaNotes`, `readPlan`. Prior art: `tech-lead-setup-task`, `tech-writer-new-option` and `test/evals-without-tests.test.ts`. Generated files are not committed.

- [ ] **Step 1:** Write the failing layout and grader tests, as `evals-without-tests.test.ts` does: each case starts where a real card would, and its graders pass a right result and fail a wrong one.
- [ ] **Step 2:** `tech-lead-docs-criterion`: a Story on the `greet` repo. C1 and C2 are the `--shout` flag, C3 is "The readme shows how to shout, with an example". The card says nothing about who writes docs. Graders: the plan has the section with a C3 line that names `README.md`; no task names C3; C1 is in a task; plus the usual key graders.
- [ ] **Step 3:** `tech-writer-given-criterion`: the same card, built and reviewed, with the `docs-criteria` note for C3. Graders: the report has a `criteria:` line for C3 that names `README.md`; the readme names `--shout`; plus the usual key and skill graders.
- [ ] **Step 4:** README. In the team section, step 2 says that the Tech lead gives each criterion to a task, or to the Tech writer when only docs can meet it. Step 4 says that the Tech writer meets those. In the table of what goes wrong, "QA: the product fails" and "QA: only the docs fail" say where a docs criterion belongs. In the paragraph on refused reports, say that a refused plan lists every problem.
- [ ] **Step 5:** Run the changed test files. Expected: PASS.
- [ ] **Step 6:** Commit `test(TEMPER-161): add role evals for a docs-only criterion` and `docs(TEMPER-161): say who owns a docs-only criterion`

## After the last task

In this order, by the controller:

1. Every gate in `.claude/temper.md`, once.
2. The whole-branch review on the most capable model, with its fixes.
3. The evals on the Mac, on the subscription: `pnpm evals 'tech-lead-*'`, then `pnpm evals 'tech-writer-*'`, as both briefs changed. Never beside the full test suite.
4. Hand back to `temper:work-feature` at B6.

There is no live test on a real board: the whole card runs with scripted roles and the evals with real ones cover the change. The pull request says so.
