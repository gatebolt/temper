# temper builds a whole project: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After one "go", temper builds every ticket of an Initiative, tests each Epic and the whole app, and opens one pull request that the user merges.

**Architecture:** A project's ticket goes through the same build, landing and upkeep as a single card; only its base differs, the project branch in place of `main`. Two new kinds of run reuse the same build machine with one role and no pull request: the project's design (on the Initiative) and an e2e test (on a QA card). What a board means (which card is next, what a tree lacks, what a test says) is pure code in `lib/team/core/` and `lib/workflow.ts`.

**Tech Stack:** TypeScript run by Node 26, `node:test`, `gh`, git, Kaneo's REST API. No new dependency.

**Spec:** `.scratch/test-projects/spec.md`, with the user's decisions and all fixed formats in `.scratch/test-projects/decisions.md` (it wins).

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

On this card the user's own rules (TEMPER-110, comments of 2026-12-26 to 2026-12-29) are stricter, and win: see "How a task is built and tested".

## Global Constraints

- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- On this card, narrower still: run single tests by name (`--test-name-pattern`) while building; each file with new or changed tests once in full just before the commit, and again only when it failed. No wide set and no full suite on the Mac: CI on the draft pull request runs them.
- Node 26, the real git first on PATH, 14 test files at a time at most.
- **Every file in `lib/team/**`, `lib/watch/**` and `lib/githost/**` stays under 400 lines, existing files included** (user, 2026-12-30), counted by `wc -l`, so blank lines and comments count too. Before a file near the cap grows, something moves out of it, in a commit of its own that changes no behaviour. The closest: `card-worktree.ts`, `rules-beyond-keys.ts` and `ticket/story-changes.ts` (391), `card-build.ts` (382), `githost/github.ts` (381), `quiet-look.ts` (380), `restored-card.ts` (360), `next-step.ts` (334). Task 2 adds `lib/githost/**` to ESLint's caps.
- Functions under 60 lines, complexity under 12. No lint disables, no shims, no backward compatibility.
- temper writes a card's description only through `board.rewriteDescription`, which reads it again just before, and changes only its own section.
- `lib/team/core/**` does no I/O.
- Code reads without comments; a comment says only what the code cannot.
- temper never merges into the default branch, never force-pushes, and never rewrites a pushed branch.
- A card is shown to the user as number, title and link, never the number alone.
- Every text that comes from a role, a tool or a person is redacted before it is written anywhere.
- Every step that writes to Kaneo or GitHub can run twice with the same result, as either may do the work and lose the reply.
- Commits: subject line only, lowercase, at most 80 characters, `feat(TEMPER-110): <what>`, or `chore(TEMPER-110): <what>` for `.scratch/`. No body, no trailer, no attribution.
- Exact names: the type `type:qa`; the label `designed`; headings `## Journeys`, `### J1: <title>`, `## Run 1: passed|failed` at the start of a comment, `## Earlier tries`; step ids `J1.1`; on the last QA card `KAN-14.J1.1`.

## Review Focus

1. **The user edits a card while temper works on it** (the Journeys table, a Bug card's text): temper goes by what the card says when a run starts, and loses none of the user's words. It never writes in the description of a QA card. Tasks 3, 8.
2. **A card is deleted, or moved out of its Epic, in the middle of a project:** nothing waits for ever for a card that is gone, and the project goes on. Task 3.
3. **A repo without any GitHub checks:** a ticket's small pull request is merged after two looks that find none, not never. Task 2.
4. **An Epic whose Journeys table has a `|`, a code fence or an empty last row in it:** the step is read whole, or the exact line is named. Task 3.
5. **The user merges or closes a small pull request themselves:** merged moves the ticket to Done and the project goes on; closed moves it to Backlog, and what waits for it says so. Task 2.

---

## Two pull requests

The estimate is 2,570 lines without tests, 5,140 doubled. Decision 13 splits the work above about 2,000.

| | Tasks | Lines | Doubled |
|---|---|---|---|
| **Pull request 1: temper builds a project** | 1 to 6 | 1,300 | 2,600 |
| **Pull request 2: temper tests a project, and the user's comments become tickets** | 7 to 11 | 1,270 | 2,540 |

The user named the comments (task 10) as a good second part. Alone they are 380 lines, which leaves 4,380 doubled in the first. This cut gives two equal parts, and the comments are still in the second. The user chose this cut at the start line (2026-12-30).

- Between the two, temper stops at a QA card and says that it can't run it yet. The user, or the live test, moves it to Done by hand.
- **Nothing is released between them.**
- Pull request 2 branches from `main` after the user has merged the first: `feat/TEMPER-110-test-projects`.

## Code design

```
                          lib/watch/cycle.ts
        ┌──────────────┬────────┴──────┬────────────────────┐
  watch/boards   watch/project-tree  watch/building     watch/pr-upkeep ──► lib/upkeep.ts
        │              │  (asks, frees)  │                   │                  │
        │              │                 ▼                   ▼                  ▼
        │              │          team/claim.ts       watch/project-prs   githost/merging.ts
        │              │                 │             (the last one)     (never into main)
        │              │                 ▼                   │
        │              │          team/build-phases ◄──► team/one-role-runs ──► team/project-design
        │              │                 │                                  └─► team/e2e-run ──► team/e2e-cards
        │              │                 ▼                                               │
        │              │          team/card-worktree, backup, mirror-git                 ▼
        │              │             all on an `OnBase`                          team/made-cards.ts
        ▼              ▼                                                    (makes a card once)
 ┌──────────────────────────────────── pure ─────────────────────────────────────────────────┐
 │ workflow.ts (next card, roll-ups)   core/project/tree.ts    core/project/journeys.ts      │
 │ core/project/run-table.ts           core/project/bug-card.ts core/project/tries.ts        │
 │ core/project/last-pull-request.ts   core/project/understanding.ts                         │
 │ core/decisions/next-step.ts ──► core/decisions/one-role-steps.ts                          │
 └───────────────────────────────────────────────────────────────────────────────────────────┘
```

**New files, one job each**

| File | Job | Lines |
|---|---|---|
| `lib/team/on-base.ts` | what a card's git work stands on: clone, host and base branch | 25 |
| `lib/githost/merging.ts` | merges a pull request on GitHub, only into a project branch | 60 |
| `lib/team/core/project/journeys.ts` | reads the tests on a QA card, or names the line that is wrong | 130 |
| `lib/team/core/project/tree.ts` | what a project's tree lacks, and which cards that holds up | 110 |
| `lib/watch/project-tree.ts` | asks the user on the card with the mistake, and lets it go once it is right | 80 |
| `lib/team/core/decisions/one-role-steps.ts` | the steps of a run without a pull request | 70 |
| `lib/team/one-role-runs.ts` | starts and ends such a run: a local branch, never pushed | 80 |
| `lib/team/project-design.ts` | keeps the project's design on the project branch and the Initiative | 90 |
| `lib/team/core/project/last-pull-request.ts` | the text of decision 11 | 90 |
| `lib/watch/project-upkeep.ts` | brings main into the project branch; a conflict or red checks become a ticket | 130 |
| `lib/team/made-cards.ts` | makes a card once, however often it is asked | 60 |
| `lib/team/core/project/run-table.ts` | writes and reads the comment of a QA card's run (decision 6) | 120 |
| `lib/team/core/project/bug-card.ts` | writes and reads the Bug card (decision 6) | 100 |
| `lib/team/core/project/tries.ts` | how often each test has failed, from the cards | 50 |
| `lib/team/e2e-run.ts` | what happens after QA has reported on a QA card | 120 |
| `lib/team/e2e-cards.ts` | makes the Bug or docs ticket of a failed test and links it | 80 |
| `lib/team/core/project/understanding.ts` | the four questions of decision 10, read, checked and written | 120 |
| `lib/watch/comments-to-tickets.ts` | comments on the last pull request become one ticket, with its replies | 130 |

**Contracts between the parts**

1. `OnBase = { clone: string; host: GitHost; projectId: string; base: string }`. Everything that branches, merges, compares or reads settings for a card takes it. Nothing in `lib/team` reads `ctx.main` any more, but for the question whether main's own gates are red.
2. `PrRecord.kind`: `ticket` (into main), `project-ticket` with its `base` (temper merges it), `project` (the last one, the user merges it).
3. `treeProblems(cards)` is the one place that says what a project lacks. `lib/build-queue.ts` holds cards up by it, `watch/project-tree.ts` asks by it.
4. **The board is the memory.** Which run failed, which card came from which test and which try it is are read back from the cards' fixed formats, never from a state file. So a restart, or a new computer, loses nothing. A run is read only from comments that the bot wrote, so nobody's text is taken for a result.
5. `makeCardOnce(ctx, { marker, … })`: the first line of the description is the marker, and a card with that line is never made again.

**Why it is split this way**

- *Separation of concerns:* formats and rules are pure and tested without processes; only `made-cards`, `project-upkeep` and `merging` write to the outside.
- *Loose coupling:* a project's ticket is not a second kind of build. Whatever is improved for a single card works in a project too.
- *Right-sized:* no new service, state file or dependency. `land.ts` (772 lines) loses about 200: the direct push onto the project branch, its squash and its recovery, as GitHub now does the merge.
- *Resilience:* each write is found again before it is repeated.
- *Files near the cap:* `card-build.ts` (382) and `next-step.ts` (334) get a call each and no logic. `card-worktree.ts` (391) only changes a type.

**What goes away:** `mergeProjectCard`, `squash`, `rebaseOnto`, `finishProject`, `alreadyMerged`, `mergedOnTarget`, `pushInitiativeFix`, `fixBase`, `finishInitiativeFix` and `rollUp` in `lib/land.ts`; `projectBlockMove`, `stalledTops`' look at Blocked cards and the Epic's turn in Testing in `lib/workflow.ts`; the label `wrapped`.

**Three choices the spec left open, settled by the user at the start line (2026-12-30)**

1. **A ticket that changes what Claude Code loads** (`.claude/`, `.mcp.json`) is not merged by temper. Its small pull request goes to In Review, and the user merges it. This is today's safety rule, as such a file changes how the next session behaves. A new app's QA file is one of these, so a new app asks the user for one merge near its start.
2. **A conflict between main and the project branch** becomes a Chore whose pull request is merged with a merge commit, not squashed. Squashed, git would forget that main is in, and the same conflict would come back.
3. **Each run of a QA card is a new comment on it.** (The user's choice, 2026-12-30, in place of the description: rewriting a description can lose hand edits, TEMPER-17.) temper never writes in a QA card's description.

## How a task is built and tested

1. **Before any code, a fresh reviewer attacks the task's design on paper:** Kaneo or GitHub failing or losing a reply, the user moving the card at that moment, temper restarting, one card failing for ever. The design is corrected first, in `design-corrections.md`.
2. The builder runs **single tests by name**, each seen failing first. Each test file with new or changed tests runs once in full just before the commit.
3. The builder checks its own work against the reviewer's checklist before handing in, fixes what it finds, and says so in its report.
4. After each task's commit, push. **CI on the draft pull request takes the place of the wide set.** A task is done only when CI is green on its last commit; red CI is a serious finding.
5. The reviewer reads the code while CI runs. It runs one test by name, or a short throwaway probe, only to prove or disprove a finding.
6. Only serious findings start a fix round, at most two. Minor ones go on `minor-findings.md` for the whole-branch review.
7. The card records the testing: what ran, with numbers, each CI run with its slowest job, what the reviews found, and what was not run. A job over 240 seconds gets another split.

## Sessions

**The user's go was given on 2026-12-30,** with this cut and with the three choices as they stand above. Do not ask the start line again. The chain script (`/Users/agent-zayaan/claude-scripts/temper-chain.sh`) starts each session with `/temper:work build`, with nobody there to answer: a question becomes a ruling, noted in the ledger. Only something irreversible, a security risk, or a step outside this worktree, the two boxes and the practice repos stops the run.

**The chain goes by three things:** a session without a new commit ends it, an error ends it, and a pull request that is ready ends it. So each session commits and pushes its handover, and **the pull request stays a draft until session 4 has finished everything.**

Every session starts by reading "Where it stands", `design-corrections.md` and the ledger `.superpowers/sdd/plan/progress.md`, and ends with:
- CI green on its last commit;
- "Where it stands" brought up to date, committed and pushed;
- a comment on TEMPER-110: what is built, the testing with numbers, the rulings, what was not run, the next step;
- the user's memory file `temper-110-projects-progress.md` brought up to date.

It does its own tasks and no more. When its context is compacted: finish the step, write the handover, stop; the next session goes on from there.

### Pull request 1

| Session | Work | Ends when |
|---|---|---|
| **1** | Copy the helper files (below). Task 1, then the draft pull request, its body ending `Temper-Card: TEMPER-110`. Task 2. | tasks 1 and 2 reviewed, CI green |
| **2** | Tasks 3 and 4, each starting with the attack on its design | tasks 3 and 4 reviewed, CI green |
| **3** | Tasks 5 and 6. `live-test-1.md` and its scripts for both boxes are written and tried out as far as they can be without the build | all six tasks reviewed, CI green |
| **4, final** | In this order: fetch and merge `main` (never force-push); whole-branch review on the most capable model, which also settles the minor findings; one wave of fixes, then `temper:check`; the evals of the changed roles on the Mac and the live test on both boxes, side by side, once the code stands still; faults fixed, with a test for each; CI green on the final push, which is the gates; record on the card; `gh pr edit` with the short description, then `gh pr ready` | the pull request is ready for the user to merge |

- **Helper files:** copy `attack-rules.md`, `builder-rules.md`, `reviewer-rules.md`, `constraints.md`, `ci.sh`, `ci-times.sh`, `compacted.sh`, `card.sh` and `fit/` from `/Users/agent-zayaan/Developer/temper/.claude/worktrees/bugs-chores-spikes/.superpowers/sdd/plan/` into this worktree's `.superpowers/sdd/plan/` (with a `.superpowers/sdd/.gitignore` as there), and change what names the old card, pull request, worktree or live test. The live-test scripts are in `/Users/agent-zayaan/claude-scripts/live-tests/`. Never commit `.superpowers/`.
- **Slow commands** run in parts side by side in one call, at most 14 test files at a time in all. Every check still runs.
- **Live test, the user's permission (2026-12-30):** Claude and temper may merge small pull requests into `project/…` branches, **never into `main`**, in `junayed711/temper-rig-ts` and `junayed711/temper-rig-ts-2`, and nowhere else. Each box's settings are put back afterwards, and the box goes back to the temper it had.
- **The two test boxes (user, 2026-12-29):** split the live test into two halves and run them side by side, one per box.
  - Box 1: `snrdev-temper-01`, board `temper-rig / RIGTS` (Kaneo project `satjighm1eyiw3dtzn6w9sgy`), repo `junayed711/temper-rig-ts`.
  - Box 2: `snrdev-temper-02`, board `temper-rig / TEM` (Kaneo project `iesbi8tf5655p4773u726uou`), repo `junayed711/temper-rig-ts-2`.
  - Reach them only by `ssh incus1@incus1 "incus exec <box> -- su - dev -c '…'"`. Change nothing on incus1; no sudo; never pass `--yes` or answer a prompt for the user.
  - Each box has its own Claude login on the user's Max subscription: never check or change it. Both run temper as released (`temper --version`); note it before and put it back after.
  - Set each box's test settings (stall, context limit) for the test and restore them after.
  - Proven scripts from 4.8b's live test are in `/Users/agent-zayaan/claude-scripts/live-tests/` (helpers at the top, `box1/` and `box2/` logs); copy and adapt them rather than writing new ones.
- **The live test asks the user nothing.** A step that needs them is skipped and reported.
- **Nothing is released.** After pull request 1 the chain stops. The user merges.

### Pull request 2, once the user has merged the first

A new worktree from `main`, branch `feat/TEMPER-110-test-projects`, with this plan and `decisions.md` brought over.

Worktree `.claude/worktrees/test-projects`, branch `feat/TEMPER-110-test-projects`, from `main` at 84ea65d1 (pull request 1, #78, merged 2026-12-30). The helper files are already in `.superpowers/sdd/plan/`, with paths pointing here; `ci.sh` follows this branch's own pull request. The ledger starts fresh.

| Session | Work | Ends when |
|---|---|---|
| **5** | First the move-only commit (minor findings 10, 11, 28). Task 7, then the draft pull request, its body ending `Temper-Card: TEMPER-110`. Task 8. Each task starts with the attack on its design | tasks 7 and 8 reviewed, CI green |
| **6** | Tasks 9 and 10, each starting with the attack on its design | tasks 9 and 10 reviewed, CI green |
| **7** | Task 11. `live-test-2.md` and its scripts for both boxes, written from `live-test-1.md` and tried out as far as they can be without the build | all tasks reviewed, CI green |
| **8, final** | As session 4 | the pull request is ready for the user to merge |

## Where it stands

**2026-12-31, session 8 (the final one), under way:** the whole-branch review, `temper:check`, the evals and the live test on both boxes are done. The faults of the live test are being fixed. The ledger (`.superpowers/sdd/plan/progress.md`) has each step.

- **`snrdev-temper-01` is off limits** until the user says otherwise, read-only commands too: the user works there. `snrdev-temper-02` may be used for a retest. Both were put back after the live test (8 of 8 the same).
- **Live test reports:** `.superpowers/sdd/plan/live/box1/report.md` and `box2/report.md`. The fixes: `live-fixes-brief.md`. A replay of QA's real reports: `replay.mjs`.
- **After the fixes:** a review of them, the evals of each role whose text changed, CI green on the final push, the record on TEMPER-110, one card for what was left out, the short pull request text, `.scratch/test-projects/` cleared, then `gh pr ready`.

**2026-12-31, after session 7:** all tasks of pull request 2 are built and reviewed (draft pull request https://github.com/gatebolt/temper/pull/84). **Next: session 8, the final one.** Build nothing new in it.

**Session 8, step by step**

1. `git fetch`, and merge `main` when it moved (never force-push).
2. Whole-branch review by a fresh helper on the most capable model, over `84ea65d1..HEAD`. It also decides each line of `minor-findings.md` from 58 on: fix now, or leave. 102 comes first. New from session 7: 106 to 111.
3. One wave of fixes, at most two rounds, then `temper:check`.
4. Once the code stands still and CI is green, side by side:
   - **The live test:** the controller runs section 1.1 of `live-test-2.md` once, with the **whole** commit id, as `pack.sh` prints no CI result for a short one. Then two helpers, one for each box, about 3 to 4 hours. The scripts are in `.superpowers/sdd/plan/live/`, which is not in git.
   - **The evals** on the Mac: QA's six (`qa-pass`, `qa-fail`, `qa-broken-docs`, `qa-long-run`, `qa-result-not-seen`, `qa-e2e-card`), and all of the Tech lead's, old and new, as its brief was shortened twice. Never beside a full test suite.
5. Faults: fixed with a test each. When `lib` changes after the live test, say on the card what the live test didn't see, or repeat that part.
6. CI green on the final push: that is the gates. A job over 240 s gets another split.
7. The record on TEMPER-110, the short pull request text, then `gh pr ready`. The user merges. After the merge: TEMPER-150 to Done.

**From session 7**

- **Task 11:** the README has two new sections, "How a project is tested" and "Comment on a project's pull request". `test/readme-examples.test.ts` compares their examples with what the code writes. A change of such a text in `lib` turns that test red: change the README with it.
- **Not covered by the live test:** see the end of its section 5. The biggest gap: two fixes that are merged and still don't help, unless there is time for the last part of 2g.
- **The user's open pull requests** in `temper-rig-ts` (#71 to #74): leave them. When one was merged since, `live-test-2.md`, section 1.2, says what to look at.
- **The notes** for TEMPER-111, 112, 113 and 154 are posted.

**2026-12-31, after session 6:** tasks 7 to 10 of pull request 2 are built and reviewed (draft pull request https://github.com/gatebolt/temper/pull/84). **Next: session 7** (task 11: the README and the commands' texts, `live-test-2.md` and its scripts).

- **Task 9** was built as 9a (Bug cards, tries, the end of a run) and 9b (the Tech lead's look). The corrected design is in `design-corrections.md`, "Task 9". temper makes the second Bug card at once, and the look is that card's first step.
- **Task 10** was built as 10a (the Tech lead's look at a comment, a run of its own) and 10b (comments, replies, late tickets). See `design-corrections.md`, "Task 10".
- **Differences from those designs** are in the ledger, and in the reports `task-9a`, `9b`, `10a` and `10b` in `.superpowers/sdd/plan/`. The main ones: only the user's own words count as a quote (lines behind `> ` and answers); a comment that the team had only seen or taken before a small pull request was merged becomes a ticket; the last pull request is made ready only when the poll dealt with all comments; the first reply has the mark `made`.
- **For task 11:**
  - "What task 11 can count on" at the end of the design of task 10 names the functions whose texts the README must show.
  - Wrong in the README now: minor findings 82 and 86 (a QA card that goes to Blocked for the user to test, and "the Investigator works before all of these"), "temper doesn't read comments on it yet", and "After a card of yours it doesn't". `commands/project.md` still says that temper can't run a QA card.
- **For the live test:**
  - How Kaneo shows a run's table in a comment, and the quoted code block of a comment's ticket. **After the user has edited that card in Kaneo's editor, the `> ` must still be there:** without it a true quote is refused.
  - Two tests that fail from one cause: the second Bug card may ask the user.
  - A clear comment, a vague one with an answer, "Thanks!", and one on a merged small pull request. The order in which Kaneo gives two `type:` labels.
  - Checked already on the real GitHub: the list of closed pull requests filters by the base, and gives `merged_at` and `updated_at`.
- **Evals for the final session, none run with Claude yet:** QA's six (`qa-pass`, `qa-fail`, `qa-broken-docs`, `qa-long-run`, `qa-result-not-seen`, `qa-e2e-card`); the Tech lead's four new ones (`tech-lead-fix-did-not-help`, `tech-lead-clear-comment`, `tech-lead-vague-comment`, `tech-lead-two-meanings`) **and all its older ones**, as its brief was shortened twice.
- **Minor findings:** 58 to 105 wait for the whole-branch review; 102 comes first.
- **CI:** 109 test jobs, fitted over two runs with `fit/two-runs.mjs`. CI's build stops at the first type error, so run `pnpm typecheck` before each push.

**2026-12-31, after session 5:** tasks 7 and 8 of pull request 2 are built and reviewed (draft pull request https://github.com/gatebolt/temper/pull/84). **Next: session 6** (tasks 9 and 10, each starting with the attack on its design).

- **Before task 7:** `lib/land.ts` is split (130 lines; `clone-worktrees`, `pr-line`, `push-ticket`, `land-gates`, `land-run`, `not-landed` beside it), and names that said main for any base say base (`gatesOnBase` and so on).
- **Task 7:** QA's lines are read in `lib/team/core/qa-lines.ts` and checked against the log in `core/qa-proof.ts`, not as `CommandProof`s. A pass needs a run that ended by itself, or a file written since the round began; a fail needs only a run in the log.
- **Task 8:** came out at over twice the plan's lines, and was built as 8a (pure) and 8b (running). The corrected design is in `design-corrections.md`, "Task 8".
- **For task 9:**
  - Replace only `afterFailedRun` in `lib/team/e2e-run.ts`; it is called in the running watcher and after a restart. Today it Blocks the QA card with the failed tests.
  - Write a run's comment again with `textsOfRun`, always with the same `room`. A ticket cell is kept within `ROOM_FOR_TICKET` by the writer.
  - Failed docs are a row of the run with the id `docs`: that row gives the docs Chore.
  - Minor findings 68 (a failed run settled after a restart) and 72 (STATUS says "passed" for every move) are on its path, and 49 (`makeCardOnce` with another column).
- **For task 10:** a ticket that the user adds after the last QA card is Done brings that card back (S1 of pull request 1). `endOfRun` already sends it to Ready when a card beside it isn't Done.
- **For task 11:** the README and `commands/project.md` still say that temper can't run a QA card.
- **For the live test:** look at how Kaneo shows a run's table in a comment; that has never been seen in a real Kaneo.
- **Evals for the final session:** the changed QA cases (`qa-pass`, `qa-fail`, `qa-broken-docs`), and the new `qa-long-run`, `qa-result-not-seen` and `qa-e2e-card`. None has been run with Claude yet.
- **CI:** 118 test jobs, fitted over two runs (`fit/fit-new.mjs`). `ci-fail.sh <job id>` shows why a job is red.

**2026-12-30, pull request 1 merged** by the user as 84ea65d1 (#78). This worktree is pull request 2. **Next: session 5** (see "Pull request 2, once the user has merged the first"). The notes below, from after session 4, still hold.

**2026-12-30, after session 4:** pull request 1 is finished: reviewed, live-tested on both boxes, CI green, and ready for the user to merge (https://github.com/gatebolt/temper/pull/78). The chain stops here. **Next: the user merges, then pull request 2** in a new worktree from `main` (see "Pull request 2, once the user has merged the first").

- **What temper does with a project** is in the README, "How a project is built". The deferred findings are in `minor-findings.md`, by number.
- **From session 4:** a role that merges the base by itself is judged against the merge that git makes (`changesOfRole` in `lib/team/own-changes.ts`, `lib/team/merged-tree.ts`); a round that temper sends for a conflict keeps the old rule. `hasUnfinishedBeside` (`lib/build-queue.ts`) looks at every card below the parent. The generated eval files are not in git any more (`pnpm evals:prompt <name>` prints one).
- **First in pull request 2:** a commit that only moves: split `landCard`, and rename what says main for any base (minor findings 10, 11, 28).
- **From the live test, for pull request 2:** roles report that the repo's formatter fails on temper's own `.scratch/` notes; it hid a true warning once, and such remarks land under "Left open" in the last pull request. A report refused twice asks the user what only an Engineer can answer. A ticket that waited for an answer goes on with its older branch. The QA card's question names "the second part of TEMPER-110", which goes with task 8.
- `test/watch-full-memory.test.mjs`, "a crash before temper saw the full memory", is a race: red once in CI, the same on main.
- **For pull request 2:**
  - Task 8: a QA card's run joins at `isOneRoleCard`, `routeIn`, `oneRoleStep` and `endRun`; `needsQaFile` stays true for it. "Whole app tested" gets its text from the run's comment (`lib/watch/last-pull-request-facts.ts`).
  - Task 9: its marker goes into `isBugMadeByTemper`. `isIt` of `makeCardOnce` compares keys, not a whole line with a title in it.
  - Task 11: the README's "second part of TEMPER-110" goes, and that comments on the last pull request aren't read yet.
- **CI:** 115 test jobs since task 5, fitted over two runs.

---

# Pull request 1: temper builds a project

### Task 1: A card stands on its own base

**Files:**
- Create: `lib/team/on-base.ts`, `test/team-on-base.test.ts`, `test/watch-project-ticket.test.mjs`
- Modify: `lib/team/mirror-git.ts`, `card-worktree.ts`, `backup.ts`, `restored-card.ts`, `proven-branch.ts`, `claim.ts`, `card-build.ts`, `build-phases.ts`, `take-up.ts`, `lib/watch/project-branch.ts`, `lib/watch/pull-requests-again.ts`, `lib/team/core/decisions/type-stops.ts`, `lib/prs.ts`

**Interfaces:**
- Produces:
  - `type OnBase = Pick<Ctx, 'clone' | 'host' | 'projectId'> & { base: string }`
  - `onBase(ctx: Ctx, base: string): OnBase`
  - `baseOf(o, ctx, card): string` (exists) is the only thing that chooses a base
  - `PrRecord` as a union: `{ kind: 'ticket' } | { kind: 'project-ticket'; base: string } | { kind: 'project' }`, each with the fields it has today; `baseOfPr(rec: PrRecord, main: string): string`
  - `whyNotBuildable({ type, labels, column, place })`, `place: 'alone' | 'in-project' | 'epic-without-initiative' | 'epic-in-epic'`; `placeOf(card, cards)` in `lib/workflow.ts`
- Renames: `fetchNewestMain` → `fetchNewestBase`, `fetchedMain` → `fetchedBase`, `isAheadOfMain` → `isAheadOfBase`, `mergeNewestMain` → `mergeNewestBase`

- [x] **Step 1: Prove the merge right on GitHub, before any code.** Done on 2026-12-30, before the build: on `snrdev-temper-01`, with the token that `gh` holds there, pull request 62 of `junayed711/temper-rig-ts` was squash-merged through `PUT /pulls/62/merge` into `project/PROOF-110-merge` (`"merged": true`). `main` stayed at bf898778, and both branches are deleted. Not proven: that GitHub refuses a merge into a protected `main`. The practice repos are private on a free plan, where `main` can't be protected, so temper's own refusal (task 2) is what the tests prove.

- [x] **Step 2: Write the failing tests**

```ts
test('a card of an Initiative stands on the project branch, a card on its own on main', …)
// onBase(ctx, baseOf(o, ctx, story)).base === 'project/KAN-1-ship-it'; for a ticket: 'main'
test('an Epic outside an Initiative is refused, and the card says to put it in one', …)
// whyNotBuildable({ …, place: 'epic-without-initiative' }).choices[0].steps[0] === 'Put this Epic under an Initiative'
```

```js
test('a ticket of a project is branched from the project branch, and its draft opens against it')
// git merge-base of its branch === tip of project/KAN-1-ship-it; fake gh's `pr create` has --base project/KAN-1-ship-it
test('the second ticket has the first one\'s work, and main is not in the comparison')
test('the gates and the install line are read from the project branch')
// temper.md differs on main and on the project branch: the roles get the project branch's gates
test('a ticket of a project goes on after a restart, on the same base')
```

- [x] **Step 3: Run them:** `node --test --test-name-pattern="project branch|Epic outside" test/team-on-base.test.ts test/watch-project-ticket.test.mjs`. Expected: FAIL (`on-base.ts` missing; "part of an Epic or an Initiative" in the NEEDS YOU).
- [x] **Step 4: Implement.** Thread `OnBase` through; `Build` keeps using `onTeam.base`. `stopForMain` and `askMain` get the card's base. `TREES_ARE_BUILT` and `notYet` go, but for `type:qa`.
- [x] **Step 5: Run the new tests, then each changed test file once.** Expected: PASS.
- [x] **Step 6: Commit:** `feat(TEMPER-110): build a project's ticket on its project branch`. Push, and open the draft pull request.

### Task 2: temper merges a ticket's small pull request

**Files:**
- Create: `lib/githost/merging.ts`, `test/github-merging.test.ts`, `test/watch-merges-ticket.test.mjs`
- Modify: `lib/land.ts` (the removals above), `lib/upkeep.ts`, `lib/githost/github.ts`, `lib/watch/landing.ts`, `lib/watch/pr-upkeep.ts`, `lib/watch/pr-comments.ts`, `eslint.config.js`, `test/helpers/fake-gh.mjs`, `test/land.test.mjs`, `test/watch-projects.test.mjs`

**Interfaces:**
- Consumes: `PrRecord`, `baseOfPr`.
- Produces:
  - `GitHost.mergePr(number: number, merge: { base: string; headSha: string; title: string; body: string; how: 'squash' | 'merge' }): 'merged' | 'not-now'`
  - `mergeRefusal(base: string, defaultBranch: string): string | null`
  - `changesClaudeLoads(host: GitHost, base: string, head: string): string | null`, the first such file; `land.ts`'s own check moves here
  - `UpkeepResult` gains `'merged-by-temper'`

- [x] **Step 1: Write the failing tests**

```ts
test('it refuses every base but a project branch', () => {
  assert.equal(mergeRefusal('project/KAN-1-ship-it', 'main'), null);
  for (const base of ['main', 'develop', 'feat/KAN-2-x', 'project/', 'refs/heads/main'])
    assert.match(mergeRefusal(base, 'main')!, /only into a project branch/);
  assert.match(mergeRefusal('project/KAN-1-x', 'project/KAN-1-x')!, /default branch/);
});
test('the base is asked of GitHub again just before the merge, as the user can change it')
test('a head that moved since the checks were read is not merged')   // GitHub's 409 → 'not-now'
```

```js
test('green checks: temper merges the small pull request, and the ticket goes to Done')
// columns seen: In Progress → Done, never In Review; one squash commit with `Temper-Card: KAN-3`
test('no checks: merged at the second look that finds none')
test('GitHub merged and the reply was lost: the ticket goes to Done and nothing is merged twice')
test('red checks go back to the team, as on a single card')
test('the project branch moved: it is merged into the ticket\'s branch first, and a conflict goes to the team')
test('a ticket that changes .claude/ or .mcp.json goes to In Review, and temper does not merge it')
test('the user merged it: Done. The user closed it: Backlog, and the tickets that wait for it stay')
test('the ticket\'s branch is kept while GitHub lacks a commit of it')
test('a single card\'s pull request is never merged by temper')
```

- [x] **Step 2: Run them by name.** Expected: FAIL.
- [x] **Step 3: Implement.** Landing treats a project's ticket as a ticket with another base: gates, push, describe, mark ready. In `upkeepPr`, where a ticket would go to In Review, a `project-ticket` is merged, and the next look finds it merged and does what it does for any merged pull request. Remove the old path and its tests in the same commit.
- [x] **Step 4: Run the changed test files once.** Expected: PASS.
- [x] **Step 5: Commit:** `feat(TEMPER-110): merge a ticket's small pull request into the project branch`. Push.

### Task 3: What a project needs before it starts, and what waits for what

**Files:**
- Create: `lib/team/core/project/journeys.ts`, `lib/team/core/project/tree.ts`, `lib/watch/project-tree.ts`, `test/team-journeys.test.ts`, `test/team-project-tree.test.ts`, `test/watch-project-tree.test.mjs`
- Modify: `lib/workflow.ts`, `lib/watch/initiatives.ts`, `lib/watch/roll-ups.ts`, `lib/watch/cycle.ts`, `lib/watch/status.ts`, `lib/team/core/decisions/choices.ts`, `test/workflow.test.mjs`, `test/watch-projects.test.mjs`

**Interfaces:**
- Produces:
  - `type Journey = { id: string; title: string; cards: string[]; start: string; steps: { id: string; do: string; expect: string }[] }`
  - `journeysOf(description: string): Journey[] | Refusal`, the refusal naming the line
  - `type TreeProblem = { cardId: string; holds: 'project' | 'epic'; epicId: string | null; needs: NeedsYou }`
  - `treeProblems(cards: Card[]): TreeProblem[]`, for every Initiative that is In Progress
  - `qaCardOf(parent: Card, cards: Card[]): Card | null`
  - `LABELS` gains `type:qa`; `LABEL.designed = 'designed'`; `LABEL.wrapped` goes

- [x] **Step 1: Write the failing tests**

```ts
const TABLE = [
  '## Journeys', '', '### J1: A click is counted', '', 'Cards: KAN-11, KAN-12',
  'Start: the app is running, with no links in it', '',
  '| Step | Do | Expect |', '|---|---|---|',
  '| 1 | Run `linkctl add https://example.com` | It prints a short code |',
  '| 2 | Run `linkctl stats <code>` | It prints `clicks: 1` |',
].join('\n');
test('it reads each test with its cards, its start and its steps', () => {
  const [journey] = journeysOf(TABLE) as Journey[];
  assert.deepEqual(journey.cards, ['KAN-11', 'KAN-12']);
  assert.deepEqual(journey.steps[1], { id: 'J1.2', do: 'Run `linkctl stats <code>`', expect: 'It prints `clicks: 1`' });
});
// One test for each: no section, no Cards, no Start, an empty Expect, steps out of order, J1 then J3, two J1, no step.
//   each refusal quotes the line, or names what is missing "under J1"
test('a `\\|` in a cell belongs to the cell, and a table in a code fence is not a test')
```

```ts
test('an Epic with two tickets and no QA card holds up the project, and the Initiative says which Epic')
test('an Epic with one ticket needs no QA card')
test('no last QA card: the project waits')
test('a mistake in one Epic\'s tests holds up that Epic only, and the question is on its QA card')
test('a QA card without the links to its Epic\'s tickets names the tickets')
test('an Epic in an Epic is refused')
test('a test that names a card outside the Epic is refused by that number')
```

```js
// workflow.test.mjs
test('a Blocked ticket holds up only what waits for it, directly or through its Epic')
test('an Initiative that is Blocked or Paused holds up its whole tree')
test('an Epic is Done when all its cards are, its QA card included; it is never built')
test('a deleted blocker holds nothing up')
// watch-project-tree.test.mjs
test('temper asks once, and goes on by itself when the user has put the card right')
test('an Initiative in Ready goes to In Progress; an Epic in Ready waits for its first ticket')
test('the Initiative stays In Progress while a ticket is Blocked')
```

- [x] **Step 2: Run them by name.** Expected: FAIL.
- [x] **Step 3: Implement.** The choice for a mistake: "Put it right", with the exact line as step 1, then "temper goes on with this project by itself." A card that temper Blocked for a tree problem is remembered in the board state's `blockedByRule`, as for Initiatives today; one that the user Blocked stays.
- [x] **Step 4: Run the changed test files once.** Expected: PASS.
- [x] **Step 5: Commit:** `feat(TEMPER-110): check a project before it starts, and hold up only what waits`. Push.

### Task 4: The Architect designs the project

**Files:**
- Create: `lib/team/core/decisions/one-role-steps.ts`, `lib/team/one-role-runs.ts`, `lib/team/project-design.ts`, `test/team-one-role-steps.test.ts`, `test/watch-project-design.test.mjs`, `evals/architect-project-design/`, `evals/architect-cannot-follow-project/`
- Modify: `lib/team/core/decisions/built-as.ts`, `history.ts`, `next-step.ts`, `lib/team/core/ticket/progress.ts`, `read-progress.ts`, `lib/team/core/card-files.ts`, `lib/team/core/roles/architect.ts`, `lib/team/core/rules-beyond-keys.ts`, `lib/team/core/types.ts`, `lib/team/briefs/architect.md`, `lib/team/claim.ts`, `card-build.ts`, `build-phases.ts`, `lib/workflow.ts`

**Interfaces:**
- Produces:
  - `BuiltAs['type']` gains `'project'`; `routeIn` gives `'project-design'` for it
  - `oneRoleStep(route, events): Step`, with the new step `{ kind: 'end-run' }` once the role's report is accepted
  - `Build.isLocal: boolean`: the run's branch is never pushed and has no pull request; it is deleted with its worktree at the end
  - `projectDesignPath(projectBranch: string): string` → `.scratch/kan-1-ship-it/design.md` for `project/KAN-1-ship-it`
  - `keepDesign(onBase: OnBase, text: string, message: string): void`, one commit on the newest project branch, pushed as a fast-forward
  - `Invocation.projectDesign: string | null`; the Architect's key `project-design`, value `followed`, required when it is given

- [x] **Step 1: Write the failing tests**

```js
test('an Initiative\'s first run is one Architect, before any ticket')
// roles started: ['architect'] on KAN-1, then ['architect', 'tech-lead', …] on KAN-3
test('the design is on the project branch and attached to the Initiative, and only the design')
// ls-tree of the project branch under .scratch/: ['.scratch/kan-1-ship-it/design.md']
test('the Architect gets the Initiative\'s own `## Design` section')
test('temper ended after the push and before the label: no second Architect')
test('the Architect\'s question goes to the user on the Initiative, and the answer brings it on')
test('the first ticket\'s roles are told where the project\'s design is, and its pull request does not change it')
```

```ts
test('a ticket\'s design without `project-design: followed` is refused in a project, and accepted outside one')
```

- [x] **Step 2: Run them by name.** Expected: FAIL.
- [x] **Step 3: Implement.** Brief, for the project's run: design the big parts, what each does, how they connect, the data model and any public interface, and name the main files; the tickets design the details. For a ticket: follow the project's design; when the ticket cannot, ask the user, with what the design says, why it does not work and what you would change.
- [x] **Step 4: Run the changed test files once, and `node scripts/eval-prompts.ts`.** Expected: PASS, no eval prompt out of date.
- [x] **Step 5: Commit:** `feat(TEMPER-110): design a project before its first ticket`. Push.

### Task 5: The last pull request, and main coming in

**Files:**
- Create: `lib/team/core/project/last-pull-request.ts`, `lib/team/made-cards.ts`, `lib/watch/project-upkeep.ts`, `test/team-last-pull-request.test.ts`, `test/watch-last-pull-request.test.mjs`, `test/watch-main-into-project.test.mjs`
- Modify: `lib/watch/project-prs.ts`, `lib/watch/pr-upkeep.ts`, `lib/watch/cycle.ts`, `lib/upkeep.ts` (its merge of main becomes a function that both use), `lib/land.ts` (`openProjectPr` goes to `project-prs.ts`), `lib/time-cost.ts`

**Interfaces:**
- Consumes: `qaCardOf`, `GitHost.mergePr` with `how: 'merge'`.
- Produces:
  - `lastPullRequestText(facts: { whatYouGet: string; tickets: { card: CardLink; pr: PrLink | null; tested: 'pass' | 'none' }[]; wholeApp: string; bugsFixed: CardLink[]; leftOpen: string[] }): string`
  - `makeCardOnce(ctx: Ctx, wanted: { marker: string; type: string; title: string; body: string; parent: Card; blocks: Card | null; column: string }): Promise<Card>`
  - `bringMainIn(…): 'current' | 'updated' | [string, ...string[]]`

- [x] **Step 1: Write the failing tests**

```ts
test('it has the layout of decision 11', …)   // the whole text of decisions.md, decision 11, compared as a string
test('with nothing open it says "Left open: none"; with no bug it leaves that line at 0')
test('a remark with a table or a mention in it cannot break the layout or notify anybody')
```

```js
test('the last QA card is Done: one pull request to main, and the Initiative goes to In Review')
test('the project branch has no .scratch/ of temper\'s when it opens')
test('GitHub opened it and the reply was lost: it is found, not opened twice')
test('the user merges it: the Initiative goes to Done, and the project branch is left to GitHub')
test('the user closes it: the Initiative goes to Backlog')
test('temper never merges it, with green checks and after a restart')
// watch-main-into-project.test.mjs, with real git
test('after each merged ticket, main\'s new commits are in the project branch')
test('main conflicts: one Chore "Bring main into the project", naming the files, blocking the last QA card')
test('that Chore\'s pull request is merged with a merge commit, and the conflict does not come back')
test('red checks on the last pull request: one Bug card with the end of the log, and the pull request is a draft until it is Done')
test('checks that fail on main too ask the user, and make no card')
test('Kaneo made the card and failed: the next poll finds it by its first line and links it')
```

- [x] **Step 2: Run them by name.** Expected: FAIL.
- [x] **Step 3: Implement.** A ticket made here goes to Ready under the Initiative, blocks the last QA card, and moves that card from Done back to Ready. The pull request is a draft whenever the last QA card is not Done.
- [x] **Step 4: Run the changed test files once.** Expected: PASS.
- [x] **Step 5: Commit:** `feat(TEMPER-110): open one pull request for a whole project`. Push.

### Task 6: Planning and docs for pull request 1, and its live test

**Files:**
- Modify: `commands/project.md`, `skills/project-card/SKILL.md`, `commands/work.md`, `README.md`, `test/project.test.ts`
- Create: `.scratch/project-epics/live-test-1.md`

- [x] **Step 1: Write the failing test** in `test/project.test.ts`: the example of a QA card in `commands/project.md` is read by `journeysOf`, and the tree it describes has no `treeProblems`. No text says "until TEMPER-110", but for QA cards.
- [x] **Step 2: Run it.** Expected: FAIL.
- [x] **Step 3: Change the texts.** `/temper:project` makes a QA card for each Epic with more than one ticket and one last QA card, writes their tests in the grill, asks about anything vague ("works", "correctly", "as expected"), and links them. The README shows the picture of a project from the spec, what each card type does, and when the user is asked.
- [x] **Step 4: Run it.** Expected: PASS.
- [x] **Step 5: Write `live-test-1.md`** for both boxes, as `live-test-of-127.md` is written: a helper that knows nothing can follow it, and asks the user nothing.

| Box 1 (RIGTS) | Box 2 (TEM) |
|---|---|
| An Initiative of two Epics, two small tickets each, from "go" to the last pull request; temper stopped and started once while an Engineer works. QA cards moved to Done by hand | A tree without its last QA card, then with a wrong Journeys line: temper asks, and goes on once put right |
| The five small pull requests: right base, merged by temper, one commit each | A ticket that is Blocked while the rest goes on |
| The last pull request: the layout, and still not merged by temper an hour later | main moved so that it conflicts: the Chore, and its merge commit |

- [x] **Step 6: Commit:** `feat(TEMPER-110): plan QA cards and say how a project is built`. Push.

---

# Pull request 2: temper tests a project

### Task 7: QA never guesses

**Files:**
- Modify: `lib/team/core/roles/qa.ts`, `lib/team/core/types.ts`, `lib/team/core/note.ts`, `lib/team/core/decisions/step-notes.ts`, `lib/team/core/rules-beyond-keys.ts`, `lib/team/core/check-proof.ts`, `lib/team/briefs/qa.md`, the tests that name `level`, `evals/qa-*`
- Create: `test/team-qa-report.test.ts`, `evals/qa-long-run/`, `evals/qa-result-not-seen/`

**Interfaces:**
- Produces:
  - one line per criterion or step: `<id> pass|fail — ran \`<command>\` — saw <what>`, or `<id> pass|fail — looked at \`<screenshot>\` — saw <what>`; several commands are separated by `, `; on a QA card also `<id> not-run — <id of the step that failed>`
  - `qaLines(items: readonly string[]): QaLine[] | Refusal`, `type QaLine = { id: string; result: 'pass' | 'fail' | 'not-run'; ran: string[]; screenshot: string | null; saw: string }`
  - each command becomes a `CommandProof` with `mustExit: 'any'`, checked against the session's log as for other roles
- Removes: `QaLevel`, the key `level`, the note `qa-level` and `<n>` in `QA level <n> failed:`, which becomes `QA failed:`

- [x] **Step 1: Write the failing tests**

```ts
test('a pass without what was run or looked at is refused, and the refusal shows the right line')
test('a command that is not in the log is refused by name')                       // 'ran: `npm start` is not in the log'
test('a step may be not-run only after a failed step of the same test')
test('a screenshot that is named and not there is refused')
test('stuck and question reports are never read as pass or fail')                // old bug 22
test('no text that QA gets has the word "level"')                                 // TEMPER-150, old bug 21
```

- [x] **Step 2: Run them by name.** Expected: FAIL.
- [x] **Step 3: Implement.** The brief says: run every step in full, however long it takes. A result you did not see is not a pass: it fails, or you ask. A long command runs in the foreground with a timeout that fits it.
- [x] **Step 4: Run the changed test files once, and `node scripts/eval-prompts.ts`.** Expected: PASS.
- [x] **Step 5: Commit:** `feat(TEMPER-110): let QA pass only what it ran and saw`. Push, and open the draft of pull request 2.

### Task 8: A QA card runs

**Files:**
- Create: `lib/team/core/project/run-table.ts`, `lib/team/e2e-run.ts`, `test/team-run-table.test.ts`, `test/watch-qa-card.test.mjs`
- Modify: `lib/team/core/decisions/one-role-steps.ts`, `built-as.ts`, `lib/team/claim.ts`, `lib/team/one-role-runs.ts`, `lib/team/core/decisions/step-notes.ts`, `lib/team/briefs/qa.md`, `lib/watch/status.ts`

**Interfaces:**
- Consumes: `journeysOf`, `qaLines`, `Build.isLocal`, `{ kind: 'end-run' }`.
- Produces:
  - `BuiltAs['type']` gains `'e2e'`; the run's criteria are the ids of its steps
  - `journeysToRun(qaCard: Card, cards: Card[]): Journey[] | Refusal`: its own, and on the last card those of every Epic's QA card with ids such as `KAN-14.J1`
  - `type Run = { n: number; result: 'passed' | 'failed'; tests: { id: string; title: string; failedAt: string | null; expected: string; saw: string; ticket: string | null }[]; commit: string; at: string; screenshots: string[] }`
  - `runComments(run: Run, room: number): string[]`: one comment, or several when it is over `room`, headed `## Run 1: failed` and `## Run 1: failed (part 2 of 2)`; a cell is cut at 300 characters, as QA's whole report is attached anyway
  - `runsIn(comments: readonly Comment[], botId: string): Run[]`, oldest first; a run with a part missing is not a run yet

- [x] **Step 1: Write the failing tests**

```ts
test('it writes the table of decision 6, and reads back what it wrote')
test('a `|`, a newline or a backtick in what QA saw stays in its cell')
test('a run too long for one comment is read back whole from its parts')
test('a run quoted by the user, or written by anybody but the bot, is not a run')
```

```js
test('an Epic\'s last ticket is Done: QA runs its tests on the project branch, and the card and the Epic go to Done')
test('QA gets the tests, the QA file and the docs, and no design, plan or diff')
test('the last QA card runs every Epic\'s tests again, then its own')
test('no branch and no pull request on GitHub for a QA card')
test('temper ended while QA ran: it runs again from the start, and only one run is on the card')
test('run 2 is a new comment, and run 1 stays as it was')
test('the description is never written: a hand edit made while QA runs is still there')
test('Kaneo made the comment and lost the reply: there is one comment for the run')
test('temper ended after the comment and before the move: the card goes to Done with no second QA')
test('QA\'s question Blocks the QA card, the answer brings it on, and other Epics go on meanwhile')
test('a quiet QA on a QA card is looked at like any role')                         // old bug 16
test('the user edits a test while QA runs: the run counts for the text it started with, and the card says so')
```

- [x] **Step 2: Run them by name.** Expected: FAIL.
- [x] **Step 3: Implement.** The run's comment is written before the card moves. Before it is posted, the card's comments are read for one of the same run. A QA card in In Progress whose newest run has no missing cell is finished without a session.
- [x] **Step 4: Run the changed test files once.** Expected: PASS.
- [x] **Step 5: Commit:** `feat(TEMPER-110): run an epic's e2e test on its qa card`. Push.

### Task 9: A failed test becomes a Bug card, two tries, then the user

**Files:**
- Create: `lib/team/core/project/bug-card.ts`, `lib/team/core/project/tries.ts`, `lib/team/e2e-cards.ts`, `test/team-bug-card.test.ts`, `test/team-tries.test.ts`, `test/watch-failed-test.test.mjs`, `evals/tech-lead-fix-did-not-help/`
- Modify: `lib/team/e2e-run.ts`, `lib/team/core/decisions/one-role-steps.ts`, `lib/team/core/note.ts`, `lib/team/core/roles/tech-lead.ts`, `lib/team/briefs/tech-lead.md`, `lib/team/core/decisions/choices.ts`

**Interfaces:**
- Consumes: `makeCardOnce`, `Run`, `runsIn`.
- Produces:
  - `bugCardText(facts): string`, whose first line, the marker, is `Found by: KAN-14: <title> (run 1, J1)`; `bugCardIn(description): { qaCard: string; run: number; test: string; try: 1 | 2 } | null`
  - `triesOf(test: string, qaCard: Card, cards: Card[]): 0 | 1 | 2`, counted from the run comments since the user's last `Answer:`, by the time of the comments
  - `{ reason: 'fix-did-not-help'; test: Journey; runs: [Run, Run]; firstFix: CardLink }` as a note to the Tech lead, answered with the keys `why` and `differently`

- [x] **Step 1: Write the failing tests**

```ts
test('it writes the card of decision 6 and reads back where it came from')
test('a test that fails for the first time in run 2 is on its first try')
test('a deleted Bug card still counts, as the run\'s comment names it')
```

```js
test('two of three tests fail: two Bug cards under the Epic, both in Ready, both blocking the QA card')
test('the QA card waits in Ready, and runs all three tests again when both are Done')
test('a Bug card starts with the Investigator')
test('it fails again: the Tech lead looks once, and the second Bug card has "Earlier tries"')
test('it fails a third time: the QA card is Blocked, names both tries, and an answer starts the count again')
test('only the docs are wrong: a docs-only Chore')
test('a bug that the last QA card finds goes under the Initiative, and the Epics stay Done')
test('Kaneo made the first card and failed on the second: after a restart there are two, not three')
test('the user closed a Bug card without a fix: the test runs again, and that try counts')
```

- [x] **Step 2: Run them by name.** Expected: FAIL.
- [x] **Step 3: Implement.** Order, each step found again before it is repeated: the run's comment, the cards, the links, the ticket numbers into that comment (temper's own, so it may edit it), the move to Ready.
- [x] **Step 4: Run the changed test files once, and `node scripts/eval-prompts.ts`.** Expected: PASS.
- [x] **Step 5: Commit:** `feat(TEMPER-110): make a bug card for each e2e test that fails`. Push.

### Task 10: The user's comments become tickets

**Files:**
- Create: `lib/team/core/project/understanding.ts`, `lib/watch/comments-to-tickets.ts`, `test/team-understanding.test.ts`, `test/watch-comments-to-tickets.test.mjs`, `evals/tech-lead-clear-comment/`, `evals/tech-lead-vague-comment/`, `evals/tech-lead-two-meanings/`
- Modify: `lib/watch/pr-comments.ts`, `lib/watch/pr-upkeep.ts`, `lib/team/core/decisions/next-step.ts`, `lib/team/core/roles/tech-lead.ts`, `lib/team/briefs/tech-lead.md`, `lib/team/core/pull-request/replies.ts`, `lib/team/claim.ts`

**Interfaces:**
- Consumes: `makeCardOnce`, `readyChoices` and `ANSWER_STEP`, the reader of a pull request's comments.
- Produces:
  - `type Understanding = { title: string; understood: string; where: Sourced; now: Sourced; after: Sourced; test: Sourced; type: 'bug' | 'improvement' | 'docs' }`, `type Sourced = { text: string; source: { quote: string } | { file: string; line: number } }`
  - `understandingIn(handoff: DoneHandoff, comments: readonly PrComment[]): Understanding | Refusal`: a quote must stand word for word in a comment, or in the user's answer
  - `withUnderstanding(description: string, it: Understanding): string`, the text of decision 9, its test as `C1`
  - a ticket's first line, the marker: `Asked on: <pull request> (<ids of the comments>)`; without acceptance criteria its first step is the Tech lead's

**From the review of pull request 1 (spec seat, S1):** a ticket that the user adds after the last QA card is Done must bring that card back to Ready, like the cards that temper makes (`makeCardOnce`), so that the last pull request never says "tested" for work that no test has seen. Then the README's line "After a card of yours it doesn't" goes. In pull request 1 the user moves the QA card back by hand.

- [x] **Step 1: Write the failing tests**

```ts
test('it writes the ticket of decision 9')
test('an answer without a source, or with a quote that nobody wrote, is refused')
test('a missing answer is refused with: ask the user what should be different')
```

```js
test('a clear comment: one ticket with the comment word for word, built, and the last QA card runs again')
test('a vague comment: the ticket is Blocked with the question, and no Architect or Engineer ran')
test('two meanings: both are choices on the ticket, A and B')
test('the user\'s answer brings the same ticket on')
test('three comments left together are one ticket; one left while it is built is the next one')
test('the pull request gets one reply per comment with "We understood" and the link, and one when it is in')
test('the pull request is a draft until the last QA card has passed again')
test('a comment by somebody without write access makes no ticket')
test('a comment on a small pull request that is merged makes a ticket; on an open one it goes to its own ticket')
test('GitHub or Kaneo loses a reply: no second ticket and no second reply')
```

- [x] **Step 2: Run them by name.** Expected: FAIL.
- [x] **Step 3: Implement.** The Tech lead's rule: answer all four from the comment and the code. When one has no answer, when there are two meanings, or when in doubt, ask the user and guess nothing. When the comment asks for nothing, say so: the ticket goes to Done and the reply says that nothing was changed.
- [x] **Step 4: Run the changed test files once, and `node scripts/eval-prompts.ts`.** Expected: PASS.
- [x] **Step 5: Commit:** `feat(TEMPER-110): turn a comment on the last pull request into a ticket`. Push.

### Task 11: Docs for pull request 2, and its live test

**Files:**
- Modify: `README.md`, `commands/project.md`, `skills/project-card/SKILL.md`, `commands/work.md`, `test/project.test.ts`
- Create: `.scratch/test-projects/live-test-2.md`

- [x] **Step 1: Write the failing test:** the run table, the Bug card and the ticket from a comment that the README shows are what the code writes, compared as strings. No text says "until TEMPER-110" any more.
- [x] **Step 2: Run it.** Expected: FAIL.
- [x] **Step 3: Change the texts.** The README says how a QA card runs, what happens when a test fails, and how to comment so that temper understands: where, what now, what after.
- [x] **Step 4: Run it.** Expected: PASS.
- [x] **Step 5: Write `live-test-2.md`** for both boxes.

| Box 1 (RIGTS) | Box 2 (TEM) |
|---|---|
| A project of two Epics, from "go" to the last pull request with nobody's help, temper restarted while QA runs | A project with a planted fault that only the e2e test finds: Bug card, fix, run 2 passes |
| A clear comment: ticket, change, e2e tests again, reply | A test that cannot pass: two tries, then the question to the user |
| A vague comment: Blocked, an answer, then built | A ticket whose test takes 10 minutes: QA runs it in full |

- [x] **Step 6: Commit:** `feat(TEMPER-110): say how temper tests a project`. Push.
- [x] **Step 7:** (notes posted 2026-12-31; the move of TEMPER-150 is still to do) Write what TEMPER-111, 112, 113 and 154 need to know onto those cards. TEMPER-150 goes to Done when this pull request is merged.
