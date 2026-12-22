# `/temper:work` local only Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/temper:work` always builds here with no route words, a `- Build:` line is refused, and `/temper:project` (through the renamed `project-card` skill) is the one way onto the board for any size.

**Architecture:** Almost all prompt text: one command file, four skills, one renamed skill, setup, README. The only code is one string in the uninstall message. The text tests in `test/skills-text.test.mjs` pin the wording a model follows.

**Tech Stack:** Markdown skills and commands; Node's `node:test`; TypeScript for the one message.

**Spec:** `.scratch/work-local-only/spec.md`

## Code design

No module is added, merged or split, and no dependency between modules changes.

```
/temper:work ──► temper:kinds ──► work-feature | work-bug | work-refactor      (builds here)
/temper:project ──► temper:kinds ──► one card: temper:project-card (was work-kaneo)
                                 └─► a tree: project.md §2–§3 (unchanged)
```

| File | Job after this change | Size |
|---|---|---|
| `commands/work.md` | refuse a `- Build:` line; `build` resumes; else settle the kind and load its skill | ~45 lines, down from 65 |
| `skills/project-card/SKILL.md` | grill one card onto the board; loaded only by `/temper:project` | ~142 lines, as now |
| `commands/project.md` | grill one card or an Initiative tree | ~270 lines, as now |
| `skills/kinds/SKILL.md` | the kinds, one `/temper:project` column | ~88 lines |
| `commands/setup.md` | no Build field | ~226 lines |
| `lib/vm/uninstall.ts` | one string | unchanged size |

Why this split: each file keeps its one job, and the routing layer goes rather than being moved. The skill is renamed so that its name says who loads it. No new shims, aliases or refusals of old words are added; the only refusal is of a config key, which follows the strict-config rule. `project.md` stays under 300 lines because the single-card grill stays in its own skill.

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

- No route words anywhere: `/temper:work` gives `local` and `kaneo` no meaning and has no refusal of them; everything after `/temper:work` is the ask. `/temper:project` neither refuses `local` nor drops `kaneo`.
- The only refusal added is the Build line's, word for word: *`.claude/temper.md` has a `- Build:` line, which temper no longer reads: delete it.*
- Research in `/temper:work`, word for word: *Research is a Spike card: use /temper:project.* A new app keeps *A new app is a project: use /temper:project.*
- No shipped file (README, `commands/`, `skills/`, `agents/`, `lib/vm/uninstall.ts`) names `/temper:work kaneo`, `/temper:work local` or `work-kaneo` once the last task is done.
- Skill and command text is readable without comments, follows the files' existing voice and section shape, and invents nothing beyond the spec. No eslint-disable, no shims.
- Commit subjects: `feat(TEMPER-114): <what>`, lowercase, at most 80 characters, no body and no trailer (no Co-Authored-By).
- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.

## Review Focus

1. `/temper:work build` in a repo with a `- Build:` line: the refusal comes before the resume too. Pinned by Task 1's refusal-position test.
2. `/temper:work local add x`: the word `local` is part of the ask, so the kind question sees "local add x". Pinned by Task 1's no-route-words test.
3. A feature asked in `/temper:project` that fits one card must not be forced into a tree. Pinned by Task 2's single-card test.
4. `project-card`'s own size switch, now inside `/temper:project`, must not tell the user to "switch to /temper:project". Pinned by Task 2's test.
5. A stale `- Build:` line in an existing repo: setup proposes removing it. Pinned by Task 3's test.

---

### Task 1: `/temper:work` builds here, with no routes

**Files:**
- Modify: `commands/work.md`
- Modify: `skills/work-feature/SKILL.md:45-46`, `skills/work-bug/SKILL.md:36-37,67`, `skills/work-refactor/SKILL.md:49-50`
- Test: `test/skills-text.test.mjs` (the tests at about lines 908–942)

**Interfaces:**
- Produces: `commands/work.md` with sections `## 1. The ask` and `## 2. The kind`. No `## 3`.

- [ ] **Step 1: Replace the routing tests.** Delete `work picks its route…` and `work hands the kaneo route…`. Rewrite `work resumes only when the whole argument is build` and `work asks the kind first…` to these assertions, on `w = command('work').replace(/\n\s*/g, ' ')`:
  - `/When the whole argument is exactly `build`, load `temper:work-feature` with `build`/`
  - `/`\/temper:work build a CSV export` is a new ask/`
  - add a new test, `work refuses a Build line before anything else`: `w` matches `` /\*`\.claude\/temper\.md` has a `- Build:` line, which temper no longer reads: delete it\.\* and stop/ ``, and that sentence's index is below the index of ``When the whole argument is exactly `build` ``
  - add a new test, `work has no routes`: `w` doesn't match `` /`local`|`kaneo`|work-kaneo|project-card|route/ `` and doesn't match `/Kaneo board/`
  - keep: the kind is asked before any worktree; `Load `temper:kinds` and ask only its first question`; each kind→skill mapping; *A new app is a project: use /temper:project.*; no `temper-board` and no `temper-preflight` anywhere in `w`
  - change: `/\*Research is a Spike card: use \/temper:project\.\*/`
  - change: the slice `w.indexOf('## 2. Local')…'## 3. Kaneo'` becomes the whole of `w`
  - add, for `work-feature`, `work-bug` and `work-refactor`: each matches `/`\/temper:work <ask>` again/` and none matches `/temper:work local/`

- [ ] **Step 2: Run the tests and see them fail.** Run `node --test test/skills-text.test.mjs`. Expected: the new and changed work tests FAIL.

- [ ] **Step 3: Rewrite `commands/work.md`.**
  - Description: `"Do one piece of work here: grill it, build it and open a pull request."`
  - Intro: one short paragraph saying the command builds the ask in this session and ends in a pull request, and that the kind's skill it loads does the work.
  - `## 1. The ask`: first, the Build-line refusal (exact sentence above), *before anything else, `build` included*. Then the `build` resume paragraph, without its Build-line clause. Then: with no ask, ask what the work is. The "Done when" line follows.
  - `## 2. The kind`: the former Local section's body, with "This route makes no…" reworded as "This command makes no `temper-board` call and no `temper-preflight creds`: it needs no board." The research line takes the new sentence. The re-run sentence names `/temper:work <ask>`.

- [ ] **Step 4: Change the three local skills' re-run wording** from `/temper:work local <ask>` and `/temper:work local` to `/temper:work <ask>` and `/temper:work`, keeping each sentence's meaning ("as a bug", "as a feature").

- [ ] **Step 5: Run the tests and see them pass.** Run `node --test test/skills-text.test.mjs`. Expected: every work test passes. Tests from later tasks that still name `work-kaneo` may fail; that's expected.

- [ ] **Step 6: Commit.** `feat(TEMPER-114): make /temper:work build here, with no routes`

### Task 2: `project-card`, and `/temper:project` for one card or a tree

**Files:**
- Rename: `skills/work-kaneo/` → `skills/project-card/` (`git mv`)
- Modify: `skills/project-card/SKILL.md`, `commands/project.md`, `skills/kinds/SKILL.md`
- Test: `test/skills-text.test.mjs`, `test/credentials-text.test.mjs`

**Interfaces:**
- Consumes: Task 1's `commands/work.md` (no longer loads the skill).
- Produces: the skill `temper:project-card`, with `name: project-card` and a description ending `Load when /temper:project tells you to.`

- [ ] **Step 1: Update the tests.**
  - The `doc` helper maps `'card'` → `skill('project-card')` instead of `'ticket'` → `skill('work-kaneo')`. Every `'ticket'` passed to it becomes `'card'`, and the test names say "project-card" instead of "ticket".
  - Every `skill('work-kaneo')` becomes `skill('project-card')`.
  - `the four old commands are gone…`: the loop over skills covers `work-feature`, `work-bug` and `work-refactor` with the `/temper:work` tail. A separate assertion: `project-card` has `name: project-card` and the tail `/Load when \/temper:project tells you to\./`. Add `assert.ok(!existsSync(join(ROOT, 'skills', 'work-kaneo')))`.
  - Delete `project refuses local before any board call…`. Add `project has no route words`: `command('project')` doesn't match `` /`local`|`kaneo`|Build:|\/temper:work/ ``.
  - Add `project makes one card of an ask that fits one`, on `p = command('project').replace(/\s+/g, ' ')`:
    - `/a bug, an improvement or research always does/`
    - `/a feature or refactor of about 400 hand-written lines or less that needs no design step/`
    - `` /load `temper:project-card` and follow it from its section 2/ ``
    - `/\*Became a single card\*/`
    - `/one card or an Initiative tree/` in the description line
  - Add `project-card asks to make a tree, not to switch commands`: `skill('project-card')` matches `/\*Grill it as an Initiative tree instead\?\*/` and doesn't match `/Switch to \/temper:project\?|\/temper:work/`. Update the existing `ticket offers Ready at once…` test to the new question.
  - Add `kinds has one /temper:project column`: `skill('kinds')` matches `/^\| Kind \| `\/temper:project` \|$/m` and doesn't match `/temper:work kaneo|work-kaneo/`.
  - `test/credentials-text.test.mjs`: `FILES` names `skills/project-card/SKILL.md`.

- [ ] **Step 2: Run the tests and see them fail.** Run `node --test test/skills-text.test.mjs test/credentials-text.test.mjs`. Expected: FAIL, because `skills/project-card` doesn't exist.

- [ ] **Step 3: `git mv skills/work-kaneo skills/project-card` and edit it.**
  - Frontmatter: `name: project-card`. The description is "Grills one piece of work into a single card on the repo's Kaneo board, for the temper watcher to build into a GitHub pull request. Load when /temper:project tells you to."
  - The title becomes `# Project: one card`, and "The ask: what `/temper:project` passed."
  - Every "this command" becomes "this skill".
  - The size switch's two questions become *Grill it as an Initiative tree instead?* A yes still creates the Initiative and follows `commands/project.md` from section 2, step 2. A no keeps it as one card, with the Decisions line.

- [ ] **Step 4: Edit `commands/project.md`.**
  - Description: "Grill an ask into one card or an Initiative tree on the repo's Kaneo board, then put it in Ready for the temper watcher to build into GitHub pull requests."
  - Intro: say it grills into one card, or into an Initiative tree when the work is bigger than one card.
  - Startup: delete step 0.1 (the `local` refusal, the dropped `kaneo` and the Build-line sentence) and renumber.
  - Step 2.1: "Arriving from `temper:project-card`'s switch…".
  - Step 2.2's single-card paragraph becomes: an ask that fits one card has no tree. A bug, an improvement or research always does, right after the kind. A feature or refactor of about 400 hand-written lines or less that needs no design step (`temper:kinds` §5) does once the kind's questions show it. Say so, move the Initiative to Done with the note *Became a single card*, then load `temper:project-card` and follow it from its section 2 with the grill record.

- [ ] **Step 5: Edit `skills/kinds/SKILL.md`.**
  - §1: "On `/temper:work`, this question is asked alone, before the worktree exists."
  - §2: a two-column table, `| Kind | `/temper:project` |`:

    | Kind | `/temper:project` |
    |---|---|
    | bug | one Bug card |
    | improvement | one Improvement card |
    | feature | one Story card when it fits one; an Initiative tree when too big or it needs the design step |
    | refactor | one Chore card when it fits one; an Initiative tree for a wide refactor |
    | new app | Initiative tree |
    | research | one Spike card |

    The paragraph below it says that inside a project tree, single cards of any type still appear wherever the work needs them.
  - §4: from `/temper:project`, a switch to a kind that makes one card follows its section 2, step 2. From `temper:project-card`, a switch to a kind or size that needs a tree goes through its switch to an Initiative tree.

- [ ] **Step 6: Run the tests and see them pass.** Run `node --test test/skills-text.test.mjs test/credentials-text.test.mjs`. Expected: PASS, except the README and setup tests that Tasks 3 and 4 own.

- [ ] **Step 7: Commit.** `feat(TEMPER-114): rename work-kaneo to project-card, loaded by /temper:project`

### Task 3: `/temper:setup` drops the Build field

**Files:**
- Modify: `commands/setup.md:89-91,103,117,222`
- Test: `test/skills-text.test.mjs` (the `setup always writes the Build line…` test)

- [ ] **Step 1: Replace the test** with `setup neither asks for nor writes the Build line, and offers to remove one`, on `s = command('setup').replace(/\n\s*/g, ' ')`:
  - doesn't match `/^- Build:/m` on the raw text
  - doesn't match `/\*\*Build\*\* —/`
  - matches `/An existing `- Build:` line is one of those differences: propose removing it/`
  - matches `/is written with every field, the `Board:` line and the `GitHub:` line/`
  - matches `/`\/temper:project` writes cards to the board this pass links/`

- [ ] **Step 2: Run it and see it fail.** Run `node --test test/skills-text.test.mjs`.

- [ ] **Step 3: Edit `commands/setup.md`.**
  - Remove the Build bullet and the template line.
  - After "An existing Gates line without the install step first is one of those differences…", add: "An existing `- Build:` line is one of those differences: propose removing it, since temper no longer reads it."
  - The pass 4 paragraph says "The temper watcher builds cards into pull requests on GitHub, and `/temper:project` writes cards to the board this pass links."
  - The "Done when" names `the `Board:` line and the `GitHub:` line`.

- [ ] **Step 4: Run it and see it pass.** Run `node --test test/skills-text.test.mjs`.

- [ ] **Step 5: Commit.** `feat(TEMPER-114): stop setup asking for the build line`

### Task 4: README and the uninstall message

**Files:**
- Modify: `README.md` (lines about 36, 180–235, 243, 260, 271, 372, 414–460, 914, 953, 985, 1077–1096, 1268, 1298, 1329)
- Modify: `lib/vm/uninstall.ts:375`
- Test: `test/skills-text.test.mjs` (`the README explains the work routes…`, `no shipped file names a removed command`), `test/vm-uninstall.test.ts:532`

- [ ] **Step 1: Update the tests.**
  - Replace `the README explains the work routes and the Build line` with `the README describes /temper:work as building here and /temper:project as one card or a tree`. On `readme()`: it matches `` /`\/temper:work <ask>`/ ``, `` /`\/temper:work build`/ ``, `` /`\/temper:project`[^.]*one card or an Initiative tree/ `` and `` /`- Build:` line[^.]*no longer/ ``. On the raw README, it doesn't match `/^- Build:/m`.
  - In `no shipped file names a removed command`, add a second assertion over the same files: `doesNotMatch(/\/temper:work (kaneo|local)\b|work-kaneo/)`.
  - In `test/vm-uninstall.test.ts`, the expected line becomes `Your own Kaneo key, which \/temper:project may use here`.

- [ ] **Step 2: Run them and see them fail.** Run `node --test test/skills-text.test.mjs test/vm-uninstall.test.ts`.

- [ ] **Step 3: Edit `lib/vm/uninstall.ts:375`.** The message is "Your own Kaneo key, which /temper:project may use here: rm …".

- [ ] **Step 4: Edit the README.**
  - Requirements: "For `/temper:project` and `/temper:board`".
  - Setup: drop the "It asks once where `/temper:work` builds…" sentences and the `- Build: local` example line. Add one sentence: an existing `- Build:` line is proposed for removal, since temper no longer reads it.
  - How to use it: "One command does one piece of work: **`/temper:work <ask>`**. It builds it in this session and ends in a pull request: it first asks what kind of work it is, then takes the feature, bug or refactor route below. To put work on the board instead, one card or an Initiative tree, use `/temper:project`." A `.claude/temper.md` with a `- Build:` line is refused, since temper no longer reads it: delete the line.
  - "`/temper:project` only writes cards…".
  - Examples at 243, 260 and 271, and the headings at 914, 953 and 985, drop `local`.
  - Board work: delete the `### /temper:work` card section. Its content moves into `### /temper:project`, which says that an ask that fits one card (a bug, an improvement, research, or a feature or refactor of about 400 lines with no design step) becomes one card. The grill rounds, the card in Backlog and *Move it to Ready now?* stay. A bigger ask becomes a tree, as described. Delete "It refuses `local`…". "The same numbered rounds" no longer names `/temper:work kaneo`.
  - Key file: "`/temper:setup`, `/temper:project` and `/temper:board`".
  - Flowchart section at 1077: the heading is `### /temper:project`. The `kind` node becomes "One card or a tree?", with edges `one card` and `tree`, and the `tgrill` label says "can offer an Initiative tree instead".
  - 1268: "`/temper:work` tells the feature build loop to hand back".
  - 1298: "doesn't need a `/temper:work` pipeline. A Chore card, from `/temper:project`, is the exception."
  - Files tree: `work.md   /temper:work: one piece of work, built here`, `project.md   /temper:project: grill one card or an Initiative tree onto the board`, `project-card/   one card on the board for the watcher, from /temper:project`. The `kinds/` line still says "for work and project".

- [ ] **Step 5: Run them and see them pass.** Run `node --test test/skills-text.test.mjs test/vm-uninstall.test.ts test/credentials-text.test.mjs`. Expected: PASS.

- [ ] **Step 6: Commit.** `feat(TEMPER-114): describe local-only work and one-card projects in the readme`
