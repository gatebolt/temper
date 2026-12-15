# Cut /temper:auto's per-card overhead — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:feature`, which checks the branch and opens the pull request. temper's
finish takes the place of `superpowers:finishing-a-development-branch` here.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

**Goal:** Make a small `/temper:auto` app finish noticeably faster, with the same quality checks: no idle sessions,
no needless poll sleeps, no empty epic cycles, and review scaled to the diff.

**Architecture:**
- Loop-side changes live in `lib/loop.mjs`, `lib/workflow.mjs`, `lib/land.mjs` and `lib/events.mjs`.
- A new deep module, `lib/review-plan.mjs`, has a CLI, `bin/temper-review-plan`. It decides the review's fixed
  point, its panel tier and its quality seat, from git and `.claude/temper.md`.
- The skills change in prose only: `skills/check/SKILL.md` gains an optional `panel` input, and
  `skills/card/SKILL.md` uses the new tool. Non-board commands are untouched (R3).

**Tech Stack:** Node ≥ 22 ESM, `node:test`, git, Markdown skills.

**Spec:** `.scratch/auto-card-overhead/spec.md`

## Global Constraints

- Only board-mode files change: `commands/auto.md`, `skills/card/SKILL.md`, `lib/*`, `bin/*`, tests, plus
  `skills/check/SKILL.md` additively. `check`'s default stays exactly today's behaviour (R3).
- The panel is **full** when a Risky path is touched, or when more than **150** added hand-written lines fall
  outside tests, lockfiles, generated or vendored files and binaries. It is **light** otherwise.
- The **quality seat** sits only when no whole-branch review ran at build time **and** some changed file is
  neither a test, config nor docs.
- An inline build applies to a Story or Improvement whose plan has **3 tasks or fewer**.
- The end-state backstop grace is **60 s** (`limits.endGraceMs`, default `60_000`).
- The poll sleep (`pollMs`) runs only after a cycle whose status is `idle`, `paused` or `waiting`.
- An epic with **fewer than 2** children goes to Done, not Testing, when they are all Done.
- `plugin.json` goes from 0.9.0 to **0.10.0**.
- Commits: subject line only, with no body and no trailer; lowercase, at most 80 characters.
- Tests never touch the real repo: use the existing hermetic helpers and temp folders. Don't run the whole
  suite after each task; run only the files a task touches. The whole suite is run once, at the end.
- Never use a Kaneo token in any file or command.

## Review Focus

1. A cycle that returns `ran` without changing anything must not spin hot against Kaneo. The only `ran` with no
   session is the "two branches → Blocked" path, which changes the board. Task 2 pins it.
2. The backstop must not fire while the card is still mid-work: only after an end state, plus the grace, and the
   end state must still hold when it fires. Task 3 pins it.
3. A backstop-stopped session must not be Blocked as a crash (it has no `result` and exits by signal). Task 3
   pins it.
4. A reviewed sha that is not an ancestor of HEAD (a rebase), or is not a commit at all (garbage on the card),
   must fall back to the merge-base and never throw. Task 5 pins both.
5. A Risky-paths line of `none`, a missing line, or one with parenthetical notes must parse. A glob with `**`
   must match nested paths. Task 5 pins these.

---

### Task 1: Timestamps on every events-log line

**Files:**
- Modify: `lib/events.mjs`
- Create: `test/helpers/events.mjs`
- Modify: `test/loop.test.mjs`, `test/board.test.mjs`, `test/version-manager.test.mjs`, and
  `test/helpers/board-fixture.mjs` if it reads the log: every place that reads `events.log` text.
- Test: `test/loop.test.mjs`

**Interfaces:**
- Produces: `appendEvent(projectId, line, { home, secrets, now = () => new Date() })` writes
  `` `${now().toISOString()} ${redactedLine}\n` ``.
- Produces: `unstamp(text: string): string` in `test/helpers/events.mjs`. It removes a leading
  `^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z ` from each line.

- [ ] **Step 1: Write the failing test** in `test/loop.test.mjs`: `'every events.log line starts with an ISO time'`.
  Run one card, read the raw log file, and assert that every non-empty line matches `/^\d{4}-\d\d-\d\dT[\d:.]+Z #?\S/`
  and that `Date.parse` of the first word is within 60 s of now.
- [ ] **Step 2: Run** `node --test --test-name-pattern 'ISO time' test/loop.test.mjs`. It must FAIL.
- [ ] **Step 3: Implement** the prefix in `appendEvent`. Redact the line, not the stamp.
- [ ] **Step 4: Make every log-reading test helper** (`events()` in loop tests, `eventLog` in board tests,
  `events` in the version-manager tests) return `unstamp(raw)`, so existing `^…$`-anchored asserts hold
  unchanged.
- [ ] **Step 5: Run** `node --test test/loop.test.mjs test/board.test.mjs test/version-manager.test.mjs`. It must
  PASS.
- [ ] **Step 6: Commit** `timestamp every events.log line`.

### Task 2: No poll sleep after a cycle that did work

**Files:**
- Modify: `lib/loop.mjs`, in `runLoop`'s while loop, around `await o.sleep(o.pollMs())`.
- Test: `test/loop.test.mjs`, which rewrites `'runLoop sleeps the poll interval after each cycle…'`.

**Interfaces:**
- Produces: `const SLEEPS_AFTER = new Set(['idle', 'paused', 'waiting'])`. `runLoop` sleeps `pollMs()` only when
  `runCycle` returned a status in it. `ran`, `landed` and `finished` go straight on to the next cycle.

- [ ] **Step 1: Rewrite the test** as `'runLoop sleeps the poll interval only after a cycle with nothing to do'`.
  Use the same script: a story, then the wrap-up. Record each status in order with a wrapper, or infer it from the
  sleeps. Assert there are no 7777 sleeps between the card's run, its land and the wrap-up. Assert the first 7777
  sleep comes after the first `idle`, and abort after 2 polls. Keep the `finished` and `idle` event asserts.
- [ ] **Step 2: Add a test,** `'a card Blocked without a session (two branches) is followed by the next card at
  once, not a hot loop'`. Use two Ready cards, one whose ticket has two branches, as in the existing
  "ticket with two branches" test. Assert that runLoop's cycles reach the second card's session, and that the
  total cycle count before the first idle sleep is at most 4.
- [ ] **Step 3: Run** both tests by name. They must FAIL.
- [ ] **Step 4: Implement** `SLEEPS_AFTER` in `runLoop`.
- [ ] **Step 5: Run** `node --test test/loop.test.mjs`. It must PASS.
- [ ] **Step 6: Commit** `skip the loop's poll sleep after a cycle that ran or landed a card`.

### Task 3: Stop a session that lingers after its card's end state

**Files:**
- Modify: `lib/loop.mjs`: `supervise`, `verdict`, the defaults where `limits` are resolved (near `tickMs`), and
  `runCard`.
- Modify: `skills/card/SKILL.md`, in "The rules of an unattended card", under **How a session ends**.
- Modify: `test/helpers/fake-claude.mjs`: add a `{compose: project}` action, only if the backstop test needs a
  marker for compose cleanup. Otherwise assert through the existing docker-cleanup stub that `runCard` calls
  `removeComposeProject`.
- Test: `test/loop.test.mjs`

**Interfaces:**
- Consumes: `endState(o, card) → { ended, column }`, `session.stop()`, `session.reap()`, and
  `removeComposeProject`, all existing.
- Produces: `limits.endGraceMs` (default `60_000`). In `supervise`, each tick for a non-initiative card, call
  `endState`. Remember the first tick at which `ended` is true; a tick where it's false again clears it. Once
  `now - endedAt >= endGraceMs`, set `run.endStopped = true`, post
  `` `#${card.number} auto: ended — stopped the session ${grace} after the card's end state` ``, call
  `session.stop()` and return `null`.
- Produces: `verdict` returns `null` when `run.endStopped` is true and `endState` still says ended. The crash
  check is skipped then.

- [ ] **Step 1: Write the failing test,** `'a session that lingers after labelling its card ready-to-land is stopped
  after the grace, cleanly, and not Blocked'`. Use `limits: { endGraceMs: 200 }`, and the script
  `[{ daemon: pidFile }, { label: 'ready-to-land' }, { sleep: 60_000 }]`. Assert:
  - `runCycle` returns `'ran'` within 10 s;
  - the daemon pid is dead;
  - the card is not in Blocked and still has `ready-to-land`;
  - the events log contains `auto: ended — stopped the session`.
- [ ] **Step 2: Write the failing test,** `'a session busy after an end state the user undid is not stopped'`. The
  script labels `ready-to-land`, then unlabels it (`board: ['card-unlabel', …]`), sleeps longer than the grace,
  then moves to Done and emits a result. Assert there is no `auto: ended` line and that the card is Done.
- [ ] **Step 3: Write the failing test,** `'Blocked and Done are end states for the backstop too'`. It is
  parameterised over `{ move: 'Blocked' }` and `{ move: 'Done' }`, each followed by `{ sleep: 60_000 }`. Assert it
  stops, and that a Done card is not Blocked.
- [ ] **Step 4: Run** the three tests by name. They must FAIL, by timeout or by Blocked.
- [ ] **Step 5: Implement** the `supervise`, `verdict` and default changes above. The compose cleanup and reap
  already follow `supervise` in `runCard`; keep that order.
- [ ] **Step 6: Card skill text.** Under **How a session ends**, add: before ending, no background agent or
  command you started may still be running; stop any (TaskStop) and never wait on one whose result you no longer
  need. The loop stops a session 60 s after its card reaches an end state.
- [ ] **Step 7: Run** `node --test test/loop.test.mjs`. It must PASS.
- [ ] **Step 8: Commit** `stop a card session that lingers after its card's end state`.

### Task 4: Thin epics go straight to Done

**Files:**
- Modify: `lib/workflow.mjs`: `epicRollUp`
- Modify: `lib/land.mjs`: `rollUp`
- Modify: `lib/loop.mjs`: `rollUps`
- Modify: `skills/card/SKILL.md`: one sentence at the top of "Epic in Testing"
- Test: `test/loop.test.mjs`, `test/land.test.mjs`, and the `epicRollUp` unit tests in whichever test file holds
  them (`grep -rn epicRollUp test`).

**Interfaces:**
- Produces: `epicRollUp(epic, children)` returns `COLUMN.done` when every child is Done and
  `children.length < 2`. It returns `COLUMN.testing` when every child is Done and there are 2 or more. The rest is
  unchanged. `rollUpStart`'s single synthetic In Progress child never hits this.
- Produces: both callers move the epic to whichever of Done or Testing comes back. The note for Done is
  `` `Every child card is Done; one child, so no whole-flow cycle (the last was ${ticket})` `` in land, and
  `'Every child card is Done; one child, so no whole-flow cycle'` in the loop.

- [ ] **Step 1: Update the existing test** `'an epic whose children are all Done is rolled up to Testing by the loop
  and built'` to give the epic two Done children, so it still goes to Testing and is built.
- [ ] **Step 2: Write the failing loop test,** `'an epic with one child goes to Done when it is Done, with no
  session'`. Assert the epic is in Done, `ticketsRun()` doesn't include the epic, and the wrap-up then runs.
- [ ] **Step 3: Write the failing land test:** landing the only child of an epic moves the epic to Done, not
  Testing. Use land.test's existing roll-up test as the model.
- [ ] **Step 4: Write the `epicRollUp` unit asserts:** 1 Done child → Done; 2 Done → Testing; 1 Done + 1 Ready →
  null for an epic already In Progress.
- [ ] **Step 5: Run** the touched test files by name. They must FAIL.
- [ ] **Step 6: Implement** the change, and add to the card skill's "Epic in Testing": "An epic only reaches
  Testing with 2 or more child cards; one with a single child is closed by the loop."
- [ ] **Step 7: Run** the touched test files. They must PASS.
- [ ] **Step 8: Commit** `close an epic with one child without a whole-flow cycle`.

### Task 5: The review-plan module and `temper-review-plan`

**Files:**
- Create: `lib/review-plan.mjs`
- Create: `bin/temper-review-plan`, executable, in the same style as `bin/temper-gates` (loads the lib by its real
  path).
- Modify: `lib/temper-md.mjs`: add `riskyPathsValue`.
- Modify: `lib/loop.mjs`: `writeWrappers` gains `'temper-review-plan'`.
- Test: `test/review-plan.test.mjs` (new), `test/guard.test.mjs`, `test/loop.test.mjs`

**Interfaces:**
- Produces, in `lib/temper-md.mjs`: `riskyPathsValue(text) → string | null` (the `Risky paths` field), and
  `riskyGlobs(value) → string[]`. The latter splits on `; `, drops each ` (…)` note, and drops `none` and empty
  entries.
- Produces, in `lib/review-plan.mjs`:

  ```js
  // Everything git runs through execFileSync with cwd; no shell.
  export function reviewPlan({ cwd, reviewed = null, wholeBranchReviewed = false, main = null }) → {
    fixedPoint: string,          // a full sha
    fixedFrom: 'reviewed' | 'merge-base',
    fixedReason: string,         // e.g. "Reviewed: abc1234 is not an ancestor of HEAD; from the merge-base"
    panel: 'full' | 'light',
    panelReason: string,         // e.g. "212 hand-written lines outside tests (over 150)" or "touches .claude-plugin/plugin.json (risky)"
    quality: boolean,
    qualityReason: string,
    addedLines: number,
    risky: string[],             // changed paths that match a Risky glob
  }
  export function matchesGlob(file, glob) → boolean // ** crosses /, * and ? do not; a glob with no / also matches a basename
  export const PANEL_LINE_LIMIT = 150;
  ```

  - `main` defaults to `git symbolic-ref --short refs/remotes/origin/HEAD` without its `origin/`, falling back to
    `main`.
  - The merge-base is with `origin/<main>`.
  - `reviewed` is used only when `git rev-parse --verify --quiet <reviewed>^{commit}` succeeds **and**
    `git merge-base --is-ancestor <reviewed> HEAD` succeeds.
  - Added lines come from `git diff --numstat <fixedPoint> HEAD`. Binary rows (`-`) are skipped.
  - **Tests:** a path under `test/`, `tests/`, `__tests__/`, `spec/` or `e2e/`, or a name matching
    `*.test.*`, `*.spec.*` or `*_test.*`.
  - **Lockfiles:** `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `bun.lockb`, `Cargo.lock`, `poetry.lock`,
    `uv.lock`, `go.sum`, `Gemfile.lock`, `composer.lock`.
  - **Generated or vendored:** under `dist/`, `build/`, `vendor/` or `node_modules/`, or `*.min.*`, `*.map` or
    `*.snap`.
  - **Config, for quality:** `Dockerfile*`, `compose*.y?ml`, `docker-compose*.y?ml`, `*.json`, `*.y?ml`,
    `*.toml`, `*.ini`, `*.cfg`, `.*rc`, and any dotfile such as `.gitignore`.
  - **Docs:** `*.md`, `*.txt`, `LICENSE*`.
  - `quality = !wholeBranchReviewed && changed.some(f => !test(f) && !config(f) && !docs(f) && !lock(f) && !generated(f))`.
- Produces: `bin/temper-review-plan [--cwd <dir>] [--reviewed <sha>] [--whole-branch-reviewed] [--main <branch>] [--json]`.
  - Without `--json` it prints `fixed point: <sha> (<fixedReason>)`, `panel: <tier> (<reason>)` and
    `quality: yes|no (<reason>)`, one per line.
  - It exits 0, or 2 on a usage error.

- [ ] **Step 1: Write the failing tests** in `test/review-plan.test.mjs`. Each builds a throwaway repo in a temp
  root with the hermetic git helpers: an `origin` bare repo with `main` and a `.claude/temper.md` carrying
  `- Risky paths: .claude-plugin/** (none); lib/guard.mjs (none)`, cloned, on a feature branch.
  - `'a small code change is light, with quality'`: 20 lines in `src/a.js` gives
    `{ panel: 'light', quality: true, fixedFrom: 'merge-base' }`.
  - `'over 150 hand-written lines is full'`: 151 lines in `src/a.js` gives `full` and `addedLines: 151`. Exactly
    150 gives `light`.
  - `'test lines, lockfiles and generated files are not counted'`: 400 lines in `test/a.test.js`, 5,000 in
    `package-lock.json`, 300 in `dist/x.js` and 10 in `src/a.js` give `light` and `addedLines: 10`.
  - `'a risky path is full whatever its size'`: 1 line in `.claude-plugin/plugin.json` gives `full`, with
    `risky: ['.claude-plugin/plugin.json']`.
  - `'test-only and config-only diffs get no quality seat'`: `e2e/flow.test.js` alone gives `quality: false`, and
    so does `Dockerfile` + `compose.yaml` + `package.json` alone.
  - `'a whole-branch review already ran: no quality seat'`: `src/a.js` with `wholeBranchReviewed: true` gives
    `quality: false`.
  - `'a reviewed ancestor is the fixed point, and only the fix counts'`: commit 200 lines, record the sha, then
    commit a 3-line fix. With `reviewed: sha` it gives `fixedFrom: 'reviewed'`, `fixedPoint: sha`,
    `addedLines: 3` and `light`.
  - `'a reviewed sha that is not an ancestor (rebased branch) falls back to the merge-base'`: record the sha, then
    `git rebase` the branch onto a new main commit, so the old sha is no longer an ancestor. It gives
    `fixedFrom: 'merge-base'`, and the reason says "not an ancestor".
  - `'a reviewed value that is no commit falls back to the merge-base'`: `reviewed: 'zzz'` gives `merge-base`, and
    doesn't throw.
  - `'Risky paths: none or missing means nothing is risky'`.
  - `'matchesGlob'`: `.claude-plugin/**` matches `.claude-plugin/a/b.json`; `lib/*.mjs` doesn't match
    `lib/x/y.mjs`; `*.pem` matches `certs/k.pem`.
  - `'the CLI prints the three lines and --json the object'`: spawn `bin/temper-review-plan --cwd <repo>`.
- [ ] **Step 2: Write the failing guard test,** in the style of `test/guard.test.mjs:244`:
  `assertAllowed(bash('temper-review-plan --cwd . --reviewed abc123', worktree), 'temper-review-plan')`.
- [ ] **Step 3: Write the failing loop test:** the card session's wrappers dir (`<stateDir>/bin`) holds an
  executable `temper-review-plan`, and it runs (`--help`, or a `--cwd` on the loop folder, exits 0). Extend the
  existing `'card session gets the gh shim first on PATH…'` test or add a sibling.
- [ ] **Step 4: Run** `node --test test/review-plan.test.mjs test/guard.test.mjs`, plus the loop test by name. They
  must FAIL.
- [ ] **Step 5: Implement** `riskyPathsValue` and `riskyGlobs`, then `lib/review-plan.mjs`, then the bin, then the
  wrapper entry. The guard should already allow it, since it's not in `LOOP_TOOLS`. If not, change only what makes
  the test pass.
- [ ] **Step 6: Run** the same files. They must PASS.
- [ ] **Step 7: Commit** `add temper-review-plan: the review's fixed point, panel tier and quality seat`.

### Task 6: `temper:check` gains an optional light panel

**Files:**
- Modify: `skills/check/SKILL.md`: "What the caller gives you", "2. The review panel" and "5. The verdict"
- Test: `test/loop.test.mjs`, next to `'the card skill words its fix lines as the loop matches them'`, or a new
  `test/skills-text.test.mjs`

**Interfaces:**
- Produces: a new caller input, **Panel**: `full` (the default, today's panel) or `light`.
  - `light` seats the Standards + Spec `code-review` run, and Quality when the quality seat is yes. Comments and
    Security don't sit.
  - In the verdict, each seat not sat reads `not run — light panel`.
  - Fix rounds, recheck and verify are unchanged.

- [ ] **Step 1: Write the failing text test,** `'check keeps the full panel as its default and offers a light one'`.
  `skills/check/SKILL.md` must match `/\*\*Panel\*\* — `full`[^\n]*default/` and `/not run — light panel/`. The
  security paragraph must still say `**Security sits only when the branch earns it.**`.
- [ ] **Step 2: Run** it. It must FAIL.
- [ ] **Step 3: Edit the skill** as above. Every existing sentence keeps its meaning when Panel is `full`.
- [ ] **Step 4: Run** it. It must PASS.
- [ ] **Step 5: Commit** `let temper:check seat a light panel when its caller asks`.

### Task 7: The card skill scales review and builds small plans inline; version bump

**Files:**
- Modify: `skills/card/SKILL.md`: Story and Improvement steps 5–7, Bug step 4, Chore step 5, Epic in Testing
  step 3, Resuming a card step 4, finish-equivalent step 3, and the Definition of Done line on `check`.
- Modify: `.claude-plugin/plugin.json`: `"version": "0.10.0"`
- Test: the skill-text test file from Task 6

**Interfaces:**
- Consumes: `temper-review-plan` (Task 5) and `check`'s **Panel** input (Task 6).
- Produces, as skill text:
  - **A new subsection, "Choosing the review",** used before every `temper:check` in a card. Run
    `temper-review-plan --cwd .`. Add `--whole-branch-reviewed` when `subagent-driven-development` ran its final
    review on this branch. Add `--reviewed <sha>` on a resume after `Land failed:` or a Testing finding, when the
    review record has a `Reviewed:` line. Load `temper:check` with the printed fixed point, the panel and the
    quality seat, and add one Decisions line with its three reasons.
  - **Story and Improvement:** after the plan is written, a plan of 3 `### Task` headings or fewer is built with
    `superpowers:executing-plans` (inline, TDD, a commit per task, ticked on the card). Plans of 4 or more keep
    `superpowers:subagent-driven-development`. Either way, step 7 uses "Choosing the review" in place of its fixed
    inputs.
  - **Bug, Chore and Epic in Testing:** their `check` inputs come from "Choosing the review". The Chore keeps its
    baseline.
  - **Finish-equivalent step 3:** the review record gains `- Reviewed: <full sha of HEAD when check came back
    clean>`.
  - **Resuming a card step 4:** after a failed land or a Testing finding, fix it, then use "Choosing the review"
    with `--reviewed` from the record. If the tool reports the merge-base fallback, the full check runs as it does
    today.

- [ ] **Step 1: Write the failing text tests:**
  - `skills/card/SKILL.md` contains `temper-review-plan --cwd .`, `--whole-branch-reviewed`, `--reviewed`,
    `superpowers:executing-plans`, `3` together with `### Task`, and `Reviewed:`;
  - every `Load \`temper:check\`` line in it no longer hard-codes `quality seat **yes**` or `quality seat **no**`;
  - `.claude-plugin/plugin.json`'s version is `0.10.0`.
- [ ] **Step 2: Run** them. They must FAIL.
- [ ] **Step 3: Edit** the skill and the version as above. Keep the rest of the card skill word for word.
- [ ] **Step 4: Run** `node --test test/loop.test.mjs` and the skill-text tests, plus `test/credentials-text.test.mjs`,
  which reads the card skill. They must PASS.
- [ ] **Step 5: Commit** `scale a card's review to its diff and build small plans inline`.
