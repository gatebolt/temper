# Board flow order, clean Epic exits and TEMPER-26 follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Setup leaves a Kaneo board's columns in flow order and deals with To Do safely; Epic card sessions end
cleanly; stack-skills routes to superpowers' TDD skill; cleanup knows `chore/` branches.

**Architecture:** One column pass in `lib/board.mjs`, shared by `ensureColumns` and the link/create path, plus a
guarded To Do delete verb in `bin/temper-board`. Everything else is skill and command text, pinned by
`test/skills-text.test.mjs`.

**Tech Stack:** Node ESM, `node:test`, the fake Kaneo in `test/helpers/fake-kaneo.mjs`, markdown skills.

**Spec:** `.scratch/board-flow-and-followups/spec.md`

## Global Constraints

- Flow order, exact: Grilling, Backlog, Ready, In Progress, Testing, In Review, Done, Blocked.
- Columns are found by name (`sameColumn`), never by slug. A renamed To Do keeps slug `to-do`.
- Never delete a column other than an empty To Do next to a Backlog, and never without the user's yes in setup.
- Never move, relabel or edit a card in the column pass.
- No temper-written TDD rules: only routing to `superpowers:test-driven-development`.
- Commits: subject line only, no body, no trailer; lowercase, at most 80 characters; one logical change each.
- Don't bump the plugin version in a task; the controller does that before the pull request.

## Review Focus

1. A board whose To Do was already renamed Backlog (slug `to-do`) and that has no separate `To Do` column: the
   pass renames nothing and adds no second Backlog. (Task 1 test.)
2. A board with both To Do and Backlog: To Do is never renamed and never deleted by the pass. (Task 1 test.)
3. A column name in other case or with spaces ("in progress ") counts as temper's and is not duplicated. (Task 1 test.)
4. The delete verb on a board with no Backlog refuses: deleting the only `to-do` column would orphan default-status
   tasks. (Task 2 test.)
5. Kaneo answering 409 on the delete (a task arrived between count and delete) comes back as a clear refusal,
   not a crash. (Task 2 test, via a task added straight into fake state with status `to-do`.)

---

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:feature`, which checks the branch and opens the pull request. temper's
finish takes the place of `superpowers:finishing-a-development-branch` here.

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

---

### Task 1: One column pass in flow order

**Files:**
- Modify: `lib/workflow.mjs` (`COLUMN` key order → `COLUMNS`)
- Modify: `lib/board.mjs` (`ensureColumns`, `linkColumnsAndLabels`, new internal `arrangeColumns`)
- Test: `test/board.test.mjs`

**Interfaces:**
- Produces: `arrangeColumns(): Promise<{ renamedColumns: string[], addedColumns: string[], reordered: boolean,
  todo: null | { id: string, tasks: number }, otherFinalColumns: string[], slugs: Record<string,string> }>` inside
  `createBoard`.
  - The rename happens whenever a To Do exists and no Backlog does, **whatever To Do holds**: its cards simply
    become Backlog cards. Never condition it on To Do being empty or unused.
  - `otherFinalColumns`: names of the project's own (non-temper) columns marked final, left as they are.
  - `renamedColumns`: `['To Do → Backlog']` when the rename happened, else `[]`.
  - `todo`: set only when a column named To Do (by `sameColumn`) still exists after the pass, i.e. next to a
    Backlog; `tasks` is how many cards sit in it (count from `listCards()` by `sameColumn(card.column, 'To Do')`).
- `ensureColumns()` returns `(await arrangeColumns()).slugs` (unchanged contract for `columns-ensure`).
- `linkColumnsAndLabels()` returns `{ renamedColumns, addedColumns, reordered, todo, otherFinalColumns, addedLabels }`;
  `project-link` and `project-create` pass these through as today.

- [ ] **Step 1: Update and write the failing tests** in `test/board.test.mjs`
  - Change the file's `COLUMNS` constant and the list at the `project-create adds the temper columns` test to
    flow order: `['Grilling', 'Backlog', 'Ready', 'In Progress', 'Testing', 'In Review', 'Done', 'Blocked']`.
  - `columns-ensure creates the eight columns in order`: `columnNames()` deep-equals flow order; `slugs.Backlog === 'to-do'`.
  - Replace `project-link adds the missing temper columns and labels, and leaves the cards and columns alone` with
    `project-link renames To Do to Backlog, adds temper's columns and orders them by flow`, on `existingProject()`
    (To Do, Doing, Done; "Fix login" in To Do):
    - `out.renamedColumns` deep-equals `['To Do → Backlog']`; `out.todo === null`;
    - names by position deep-equal `[...FLOW, 'Doing']`;
    - the Backlog column has id `c_mine_0` and slug `to-do`; `card-get` on "Fix login" gives column `Backlog`;
    - only Done is final; every task's `status`, `title`, `description` is unchanged (snapshot of tasks).
    - (This pins that a To Do **holding a card** is still renamed.)
  - `a project's own final column is left final and reported`: existing project plus a pushed column
    `{ name: 'Shipped', slug: 'shipped', isFinal: true }` → after `project-link`, Shipped is still `isFinal === true`,
    `out.otherFinalColumns` deep-equals `['Shipped']`; without it, `otherFinalColumns` is `[]`.
  - `project-link with To Do and Backlog keeps To Do after temper's columns and reports it`: `existingProject()`
    plus a pushed column `{ name: 'Backlog', slug: 'backlog' }`. Expect `renamedColumns` `[]`, names
    `[...FLOW, 'To Do', 'Doing']`, `out.todo` deep-equals `{ id: 'c_mine_0', tasks: 1 }`.
  - Same with "Fix login" moved out first (set its `status` to `doing` in fake state): `out.todo.tasks === 0`.
  - `user columns keep their order after temper's`: existing project with extra columns `Doing`, `QA` (positions
    1, 2): they come out as `..., 'Blocked', 'Doing', 'QA'`.
  - `a column named in another case is temper's`: existing project with column `'in progress '`: no second
    In Progress is added (`addedColumns` lacks `'In Progress'`), and it sits at index 3.
  - `a board already renamed renames nothing`: run `project-link` twice; second run: `renamedColumns` `[]`,
    `addedColumns` `[]`, `reordered === false`, snapshot unchanged.
  - `card moves work on both kinds of Backlog`: for a project whose Backlog has slug `to-do` (from `columns-ensure`)
    and one with a separate `backlog` column: `card-create` into Backlog then `card-move` to Ready and back reads
    column `Backlog` each time via `card-get`, and the task's `status` equals that column's slug.
  - Update `project-link keeps a project whose icon is null...`: Ready (pushed with `isFinal: true`) is not added
    again and is now `isFinal === false`.
  - Remove assertions that pinned the old "never reorders / never re-flags" behaviour.

- [ ] **Step 2: Run** `node --test test/board.test.mjs` — expect the new/changed tests to FAIL.

- [ ] **Step 3: Implement**
  - `lib/workflow.mjs`: reorder `COLUMN`'s keys so `COLUMNS` is flow order. Keep the "In the board's order." comment.
  - `lib/board.mjs`: move `ensureColumns`' body into `arrangeColumns`, with:
    - rename when a column named To Do (by `sameColumn`) exists and no Backlog does (`sameColumn`, not `===`);
    - add missing columns (record names in `addedColumns`);
    - re-flag `isFinal` on temper's eight only, so Done is final and the other seven aren't; never change a
      non-temper column's flag, and list the non-temper final ones in `otherFinalColumns`;
    - order: temper's eight in `COLUMNS` order, then every other column in its current position order; send all of
      them to `PUT /column/reorder/:projectId` as positions 0..n-1, only when any position differs (`reordered`);
    - compute `todo` as defined above.
  - `linkColumnsAndLabels` calls `arrangeColumns`, then adds labels as today. Replace its "Never renames, reorders,
    deletes or re-flags a column" comment with one saying the pass renames only a To Do standing in for a missing
    Backlog, reorders and re-flags, never deletes and never touches a card.

- [ ] **Step 4: Run** `node --test test/board.test.mjs test/watch.test.mjs test/workflow.test.mjs` — expect PASS.

- [ ] **Step 5: Commit** `git commit -m "order board columns by flow and rename an unused to do to backlog"`

### Task 2: Delete an empty To Do on request, and setup asks first

**Files:**
- Modify: `test/helpers/fake-kaneo.mjs` (add `DELETE column`)
- Modify: `lib/board.mjs` (new `deleteTodo` on the board)
- Modify: `bin/temper-board` (verb `column-delete-todo`)
- Modify: `commands/setup.md` (link and create steps, lines ~125–144)
- Test: `test/board.test.mjs`, `test/skills-text.test.mjs`

**Interfaces:**
- Consumes: Task 1's `todo` report.
- Produces: `deleteTodo(): Promise<{ deleted: 'To Do' }>`; throws `Error` with a message, which `temper-board`
  prints and exits 1, as other refusals do. Verb: `temper-board column-delete-todo --project <id>`.

- [ ] **Step 1: Fake Kaneo.** `DELETE column/:id`: 409 when `state.deleteConflict` is set, or `{ message: 'Cannot delete column that contains tasks. Move or delete tasks first.', code: 'CONFLICT' }`
  when any task of that project has `status === column.slug`; else remove it and return `[200, column]`; 404 if unknown.

- [ ] **Step 2: Failing tests** in `test/board.test.mjs`:
  - `column-delete-todo deletes an empty To Do next to a Backlog`: To Do + Backlog, To Do empty → exit 0, `{ deleted: 'To Do' }`, To Do gone, other columns unchanged.
  - `column-delete-todo refuses a To Do that holds cards`: one task in To Do → exit 1, stderr matches `/To Do holds 1 card/`, no DELETE request sent.
  - `column-delete-todo refuses when there is no separate Backlog`: board after `columns-ensure` (Backlog is slug `to-do`, no To Do) → exit 1, stderr matches `/no To Do column/`; and a board with To Do but no Backlog → exit 1, stderr matches `/no Backlog/`; no DELETE sent in either.
  - `column-delete-todo reports Kaneo's 409`: empty To Do next to Backlog, with `fake.state.deleteConflict = true` (the fake's DELETE answers its 409 while set, standing in for a card arriving between the count and the delete) → exit 1, stderr matches `/Cannot delete column/`, To Do still there.
- In `test/skills-text.test.mjs`: `setup orders the columns and asks before deleting an empty To Do` — `command('setup')` no longer matches `/never renames, reorders/`; matches `/column-delete-todo/` and `/otherFinalColumns/`; matches `/status/i` near `/To Do/` explaining the default-status risk (assert `/without a status/`).

- [ ] **Step 3: Run** `node --test test/board.test.mjs test/skills-text.test.mjs` — FAIL.

- [ ] **Step 4: Implement** `deleteTodo` (find To Do and Backlog by `sameColumn`; refuse as tested; count cards
  via `listCards()`; `DELETE /column/:id`; on a 409 rethrow with Kaneo's message) and wire the verb.
  Rewrite setup's existing-project and new-project bullets:
  - the link/create pass renames To Do to Backlog when there's no Backlog (slug stays `to-do`), adds temper's
    missing columns, re-flags temper's columns so Done is their only final one (never a column of the project's own), and orders every column by flow, temper's first, the
    project's own after; it never touches a card;
  - report `renamedColumns`, `addedColumns`, `reordered` and `addedLabels` (say so when none);
  - when `otherFinalColumns` isn't empty, name those columns and say they're the project's own, marked final,
    and left as they are;
  - when `todo` is set: with `tasks > 0`, say To Do is kept because it holds cards; with `tasks === 0`, ask once:
    *Delete the empty To Do column?* explaining that Kaneo files a task created without a status under `to-do`, so
    with To Do gone such a task belongs to no column. On yes run `temper-board column-delete-todo --project <id>`
    and report it; on no, change nothing.

- [ ] **Step 5: Run** the two test files — PASS.

- [ ] **Step 6: Commit** `git commit -m "let setup delete an empty to do column after asking"`

### Task 3: Epic exits make their end-state move last

**Files:**
- Modify: `skills/card/SKILL.md` (Epic in Testing steps 5 and 6)
- Test: `test/skills-text.test.mjs`

- [ ] **Step 1: Failing test** `an Epic's end-state move comes last and it stops its background work`: in the
  `## Epic in Testing` section (slice from that heading to the next `## `), with newlines collapsed:
  - step 5: index of `ExitWorktree` < index of `move the epic to Done`;
  - step 6: indices increase in order for `card-create`, `Commit`, `move the epic to In Progress`, `card-link`;
  - the section mentions `TaskStop` at least twice.
- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs` — FAIL.
- [ ] **Step 3: Edit** step 5: log the run, remove the empty worktree with `ExitWorktree`, stop anything still
  running that you started (TaskStop), then move the epic to Done and end. Step 6: create the Bug card in Ready
  with the epic as parent, commit what you have, move the epic to In Progress (the fix round), stop anything still
  running (TaskStop), then link the bug as blocking the epic (`card-link`, `blocks`) last, and end. Add one line:
  the end-state move goes last because the watcher stops a session 60 s after its card reaches an end state.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `git commit -m "make an epic's end-state move its last step"`

### Task 4: Route writers and reviewers to superpowers' TDD skill

**Files:**
- Modify: `skills/stack-skills/SKILL.md` (`## Writing`, `## Reviewing`)
- Test: `test/skills-text.test.mjs`

- [ ] **Step 1: Failing test** `stack-skills routes tests to superpowers' test-driven-development, judged on the diff`:
  - Writing section matches `/superpowers:test-driven-development/` and `/outside the four-skill cap/`;
  - Reviewing section matches `/superpowers:test-driven-development/`, `/only on what the diff shows/`, `/mocks/`,
    and `/refactor/` (pin tests passing from the start aren't findings).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Edit**, using PR #16's wording (spec, Implementation Decisions, "TDD routing"):
  - Writing: whenever you write or change a test, also load `superpowers:test-driven-development`, outside the
    four-skill cap. Write each test before the code it covers and watch it fail for the reason you expect, then make
    it pass. In a refactor the behaviour already exists, so a new test passes from the start; follow the skill for
    what makes the test good.
  - Reviewing: when the diff adds or changes tests, or adds behaviour with no test, add
    `superpowers:test-driven-development`, outside the four-skill cap. Judge tests against it only on what the diff
    shows: new behaviour has a test, each test exercises real behaviour rather than mocks, and each test could fail.
    Its process rules, such as writing the test first and watching it fail, are out of scope for a review. In a
    refactor the behaviour already exists, so a new test that passed from the start is not a finding.
  - `## Choosing` keeps "at most four"; add "(`superpowers:test-driven-development` doesn't count toward the four)".
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `git commit -m "route test writing and review to superpowers test-driven-development"`

### Task 5: Cleanup knows chore/ branches

**Files:**
- Modify: `commands/cleanup.md` (description line 2, rule line ~8, listing line ~26)
- Modify: `README.md` (~line 294 and the diagram node ~line 864)
- Test: `test/skills-text.test.mjs`

- [ ] **Step 1: Failing test** `cleanup treats chore/ branches as temper's`: `command('cleanup')` matches
  `/--list 'feat\/\*' 'fix\/\*' 'refactor\/\*' 'chore\/\*' 'worktree-\*'/` and `/`chore\/`/` in the rule sentence;
  README matches `/`feat\/`, `fix\/`, `refactor\/`, `chore\/`/` and `/feat\/ fix\/ refactor\/ chore\/ worktree-/`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Edit** the three cleanup spots and the two README spots to add `chore/` after `refactor/`. Also add
  a README note where setup's `chore/standard-tools` is described, if any, that cleanup removes it like the others.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `git commit -m "teach cleanup about chore branches"`
