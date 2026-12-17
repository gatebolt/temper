---
status: ready-for-agent
cards: TEMPER-33, TEMPER-34
---

# Board columns in flow order, a clean Epic exit, and TEMPER-26 follow-ups

## Problem Statement

After `/temper:setup`, the Kaneo board keeps Kaneo's default columns (To Do, In Progress, In Review, Done) and
temper's columns (Backlog, Ready, Testing, Blocked, Grilling) are added at the end. The board reads out of order,
and To Do sits unused next to Backlog. temper's own column constant is out of flow order too: Grilling is last and
Testing comes after In Review.

In the TEMPER-23 rig test, an Epic's card session didn't exit after reaching its end state. The watcher stopped
it 60 s later. The card skill's Epic exits do their end-state move before their last actions, and they don't
repeat the rule to stop background work before ending.

TEMPER-26 left three things open:
- PR #16's rules sending writers and reviewers to `superpowers:test-driven-development` were dropped.
- `/temper:cleanup` doesn't recognise `chore/` branches such as setup's `chore/standard-tools`.
- Stack skills for a framework have never been tried.

## Solution

- **Column pass.** Setup's link and create both run the same column pass:
  - A board with To Do and no Backlog has To Do renamed to Backlog. Its slug stays `to-do`.
  - Missing temper columns are added.
  - Every column is reordered: temper's eight in flow order (Grilling, Backlog, Ready, In Progress, Testing,
    In Review, Done, Blocked), then the board's other columns in their current order.
- **To Do next to Backlog.** On a board that has both:
  - A To Do holding tasks is left alone.
  - An empty To Do is deleted only after setup asks and explains the risk. Kaneo files a task created without a
    status under `to-do`, so with that column gone such a task belongs to no column.
- **Epic exits.** In the card skill, each Epic exit makes its end-state move last. Each exit says to stop
  anything still running before the session ends.
- **TDD routing.** `stack-skills` sends writers and reviewers to `superpowers:test-driven-development`. temper
  adds no TDD rules of its own.
- **Cleanup.** `/temper:cleanup` treats `chore/` branches as temper's.

## User Stories

1. As a temper user, I want a newly created board's columns in flow order, so that the board reads left to right as work moves.
2. As a temper user, I want linking an existing board to put temper's columns in flow order, so that I don't drag columns by hand.
3. As a temper user, I want Kaneo's default To Do renamed to Backlog when there's no Backlog, so that tasks Kaneo files under `to-do` land in Backlog.
4. As a temper user, I want temper to work whether my Backlog is a renamed To Do (slug `to-do`) or its own column (slug `backlog`), so that both kinds of board work.
5. As a temper user, I want my own extra columns kept, after temper's, in their current order, so that setup never loses or scrambles them.
6. As a temper user, I want a To Do that holds tasks left alone, so that no card ever loses its column.
7. As a temper user, I want to be asked before an empty To Do is deleted, with the default-status risk explained, so that I decide knowingly.
8. As a temper user, I want declining the deletion to change nothing, so that saying no is safe.
9. As a temper user, I want setup to tell me what it renamed, added, reordered and deleted, so that I know what happened to my board.
10. As a temper user, I want rerunning setup on an already linked board to fix its order, so that existing boards (temper's own, the rig boards) catch up.
11. As a temper user, I want a deletion Kaneo refuses (409, the column holds tasks) reported plainly, not crashing setup, so that setup finishes.
12. As the watcher, I want an Epic session that reaches its end state to have finished its work first, so that the 60 s end-grace stop never cuts real work.
13. As the watcher, I want an Epic session to stop its background work before ending, so that it exits by itself.
14. As an implementer in a temper run, I want to load `superpowers:test-driven-development` whenever I write or change a test, outside the four-skill cap, so that tests come first.
15. As a reviewer in a temper run, I want to judge tests against `superpowers:test-driven-development` only on what the diff shows, so that refactor pin tests and process rules aren't false findings.
16. As a temper user, I want `/temper:cleanup` to list and delete `chore/` branches and their worktrees, so that setup's `chore/standard-tools` gets cleaned up.
17. As a maintainer, I want the PR to list the rig tests that only a real run can settle, so that untried paths get tried.

## Implementation Decisions

- **Column order.** The workflow's column constant is reordered to flow order: Grilling, Backlog, Ready, In
  Progress, Testing, In Review, Done, Blocked. Everything that walks it follows.
- **Finding columns.** temper finds columns by name, ignoring case and surrounding spaces, never by slug. A slug
  is read only from the column found by name, and written into a card's status. This stays as it is, and is why
  both kinds of Backlog work.
- **One column pass.** The link and create paths share one pass with the existing ensure-columns logic. Its
  steps, in order:
  1. Rename To Do (slug `to-do`) to Backlog when no Backlog exists.
  2. Add the missing temper columns.
  3. Keep Done the only final column among temper's.
  4. Reorder every column of the project, numbered 0..n-1: temper's eight first in flow order, then the rest in
     their current order. Kaneo's reorder takes a subset but doesn't renumber the rest, so every column is sent,
     as Kaneo's own web UI does.

  The pass reports what it renamed, added and reordered (`renamedColumns`, `addedColumns`, `reordered`). It also
  reports the state of a To Do left next to a Backlog, with its task count, so setup can decide whether to ask.
- **Deleting To Do.** A new `temper-board` verb deletes the project's To Do column only when:
  - a Backlog also exists, and
  - To Do holds no tasks. Kaneo answers 409 if it does.

  Otherwise the verb refuses with a clear message. It never deletes any other column. Setup runs it only after
  the user says yes.
- **Setup text.**
  - The link and create steps stop saying "never renames, reorders or deletes a column".
  - They say what the pass does and report its result.
  - When an empty To Do sits next to Backlog, setup asks before deleting it and explains the default-status risk.
  - A To Do holding tasks is reported as kept.
  - Cards are never touched.
- **Epic exits in the card skill.**
  - Step 5 (nothing to land): log the run, run `ExitWorktree`, then move the epic to Done.
  - Step 6 (a bug found), in this order:
    1. Create the Bug card.
    2. Commit.
    3. Move the epic to In Progress.
    4. Link the blocker.
  - Both exits say to stop anything still running that the session started (TaskStop), then end.
  - The watcher is unchanged. Its 60 s end-grace stop stays the safety net.
- **TDD routing in `stack-skills`.** These rules only point at `superpowers:test-driven-development`. temper adds
  no TDD rules of its own.
  - **Writing:** whenever you write or change a test, load the skill outside the four-skill cap. Write each test
    before the code it covers and watch it fail for the reason you expect. In a refactor the behaviour already
    exists, so a new test passes from the start.
  - **Reviewing:**
    - When the diff adds or changes tests, or adds behaviour with no test, add the skill outside the cap.
    - Judge only what the diff shows: new behaviour has a test, each test exercises real behaviour rather than
      mocks, and each test could fail.
    - Process rules, such as writing first and watching it fail, are out of scope.
    - In a refactor, a test that passed from the start is not a finding.
- **Cleanup.** `chore/` joins `feat/`, `fix/`, `refactor/` and `worktree-` in:
  - the command's description and rules,
  - its branch listing, and
  - the README's two lists.

  `project/` and card branches stay out, because they live in the watcher's own clone.
- **Version.** `plugin.json` gets the next minor after whatever main has when the PR opens: 0.15.0, or 0.16.0
  if TEMPER-5/12 has merged.

## Testing Decisions

- A good test drives external behaviour through an existing seam and asserts what the user or the board would
  see. It never asserts internal calls.
- **Seam 1: the `temper-board` CLI against the fake Kaneo**, as the existing board tests do. The fake gains
  `DELETE /column/:id`, answering 409 when the column holds tasks, as Kaneo does. Cases:
  - **Fresh project (create).** Columns come out in flow order. To Do becomes Backlog with slug `to-do`. Done is
    the only final column.
  - **Existing project with To Do and no Backlog (link).** Same result. Cards already in To Do now show as
    Backlog.
  - **Existing project with an empty To Do and a Backlog.** temper's eight come first in flow order, To Do
    after them, and To Do is reported as empty. The delete verb removes it.
  - **Existing project with a To Do holding tasks and a Backlog.** It is reported with its task count. The
    delete verb refuses and changes nothing.
  - **The user's own extra columns** keep their relative order after temper's.
  - **Card moves and listing** work on both kinds of board: Backlog as slug `to-do`, and Backlog as slug
    `backlog`.
  - **A rerun of link** changes nothing more.
  - Existing tests that assert the old column order are updated to flow order. The old "never reorders"
    behaviour's tests go.
- **Seam 2: the skill-text tests** check that:
  - each Epic exit makes its end-state move last and says to TaskStop before ending,
  - `stack-skills` routes writers and reviewers to `superpowers:test-driven-development` outside the cap, with
    the review limited to what the diff shows,
  - cleanup lists `chore/`, and
  - setup no longer says it never reorders.

## Out of Scope

- Changing the watcher's 60 s end-grace logic.
- Deleting any column other than an empty To Do next to a Backlog, or deleting anything without asking.
- Cleaning up `project/` or card branches with `/temper:cleanup`.
- Building anything for framework stack skills. Trying them is a rig test.
- Moving or relabelling cards.

## Further Notes

Research notes are in `.scratch/board-flow-and-followups/research/`: `kaneo-columns.md` and `epic-linger.md`.
The Epic linger cause isn't proven, because the rig's logs aren't local. The fix covers both likely causes.

Rig tests to list in the PR:
- Setup on a fresh board and on an existing one.
- The empty-To Do prompt.
- An Epic in Testing exiting by itself through step 5 and through step 6.
- A small Next.js repo loading its framework skill for writing and review, and `Stack skills:` naming it.
