# Faster feature, bug and refactor runs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the faster path (by-reference testing, inline small plans, sized review, no repeated gates) the default for `/temper:feature`, `/temper:bug` and `/temper:refactor`, with `--full` as the escape hatch.

**Architecture:** All changes are prose in temper's command and skill files, each new rule pinned by a test in `test/skills-text.test.mjs`. Sizing reuses the existing `temper-review-plan` tool unchanged (`bin/` is on `PATH` in interactive sessions: `which temper-review-plan` resolves).

**Tech Stack:** Markdown commands/skills; Node's built-in test runner (`node --test`).

**Spec:** `.scratch/faster-feature-runs/spec.md`

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:feature`, which checks the branch and opens the pull request. temper's
finish takes the place of `superpowers:finishing-a-development-branch` here.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

While working, run only the test files that mention a file you changed, by path
or basename; when none do, run no tests. Run every gate command once, after the
last task and before the final whole-branch review.

## Global Constraints

- Don't touch `commands/auto.md` or `skills/card/SKILL.md` (another session owns them), or the Kaneo board.
- Refactor's reshape keeps running full gates after every step; `skills/reshape` is unchanged.
- `temper-review-plan`'s logic is unchanged; its 150-line limit and Risky paths rule decide the panel.
- Plugin version goes from `0.10.0` to `0.11.0`.
- Commits: subject line only, no body, no trailer; lowercase, at most 80 characters; one logical change per commit, each passing its gates.
- Run tests in a copy of the repo, not this worktree's node processes against the live plugin: `cp -R . "$(mktemp -d)/t" && cd` there, then `node --test test/skills-text.test.mjs`.
- One pull request.

## Review Focus

1. A feature run started with `--full` in part A, then `/temper:feature build` with no flag — `--full` must still apply (Task 2 pins the `.scratch/<slug>/full` marker being written in part A and read in part B).
2. Finish's verdict has no `Commit:` sha (or not a clean one) — finish runs the gates (Task 1 pins this).
3. The diff since check's gate commit deletes a file outside `.scratch/<slug>/`, or adds/modifies anything — finish runs the gates (Task 1 pins "every line").
4. `/temper:bug --full` — quality seat yes and full panel, as today (Task 3 pins).
5. A resumed feature build (plan already exists) — the build path is still chosen by the plan's task count and `--full` (Task 2 pins the choice in B5, not B2).

---

### Task 1: Check reuses the main session's gate run; finish skips a re-gate git proves redundant

**Files:**
- Modify: `skills/check/SKILL.md` (section `## 1. Gates`)
- Modify: `skills/finish/SKILL.md` (section `## 3. Gates, once more`)
- Test: `test/skills-text.test.mjs`

**Interfaces:**
- Produces: finish reads the check verdict's `Commit: <sha>` line as "check's gate commit". Tasks 2–3 rely on nothing else from here.

- [ ] **Step 1: Write the failing tests**

```js
test('check skips its first gate run only on the main session\'s own run of HEAD', () => {
  const gates = skill('check').replace(/\n\s*/g, ' ');
  const s = gates.slice(gates.indexOf('## 1. Gates'), gates.indexOf('## 2.'));
  assert.match(s, /main session/);
  assert.match(s, /current `HEAD`/);
  assert.match(s, /clean tree/);
  assert.match(s, /A subagent's report doesn't count/);
});

test('finish skips its re-gate only when git shows nothing but .scratch deletions', () => {
  const finish = skill('finish').replace(/\n\s*/g, ' ');
  const s = finish.slice(finish.indexOf('## 3. Gates, once more'), finish.indexOf('## 4.'));
  assert.match(s, /`git diff --name-status <commit> HEAD`/);
  assert.match(s, /every line is a `D` under `\.scratch\/<slug>\/`/);
  assert.match(s, /no `Commit:` sha/);
  assert.match(s, /run every gate command again/);
});
```

- [ ] **Step 2: Run them in a copy of the repo; expect both to FAIL** (`node --test test/skills-text.test.mjs`).

- [ ] **Step 3: Edit check's `## 1. Gates`.** Add a paragraph after the one that runs the gates: the run may skip running the gates only when the main session ran every gate command on the current `HEAD`, with a clean tree, and that output (commit, exit status, output) is still in front of it — that run is the record. A subagent's report doesn't count. Anything else → run them as above.

- [ ] **Step 4: Edit finish's `## 3. Gates, once more`.** Before "run every gate command again": take `<commit>` from the verdict's `Commit:` line and run `git diff --name-status <commit> HEAD`. When every line is a `D` under `.scratch/<slug>/`, skip the gates and post the progress line `finish: gates — skipped, only .scratch/<slug>/ deleted since <short sha>`. When any line is something else, or the verdict has no `Commit:` sha, run every gate command again (the existing text). Keep the "Done when" true for both paths.

- [ ] **Step 5: Run the tests in a copy; expect PASS.**

- [ ] **Step 6: Commit** — `let check reuse the session's gate run and finish skip a proven re-gate`

---

### Task 2: /temper:feature — `--full`, by-reference testing, inline small plans, sized review

**Files:**
- Modify: `commands/feature.md`
- Test: `test/skills-text.test.mjs` (add `const command = (name) => readFileSync(join(ROOT, 'commands', `${name}.md`), 'utf8');`)

**Interfaces:**
- Consumes: Task 1's check/finish behaviour (nothing to call).
- Produces: the `--full` wording and the "Choosing the review" shape Task 3 copies for bug and refactor: run `temper-review-plan --cwd .`, load `temper:check` with its fixed point, panel and quality seat; under `--full`, panel `full` and the command's old quality seat.

- [ ] **Step 1: Write the failing tests**

```js
test('feature keeps --full across the /to-spec hand-over', () => {
  const f = command('feature').replace(/\n\s*/g, ' ');
  assert.match(f, /--full/);
  assert.match(f, /`\.scratch\/<slug>\/full`/);
});

test('feature implementers test by reference and run the gates once at the end', () => {
  const f = command('feature').replace(/\n\s*/g, ' ');
  const pinned = f.slice(f.indexOf('## Handing back to temper'));
  assert.match(pinned, /test files that mention it by path or basename/);
  assert.match(pinned, /none do, run no tests/);
  assert.match(pinned, /before the final whole-branch review/);
});

test('feature builds a plan of 3 tasks or fewer inline unless --full', () => {
  const f = command('feature');
  assert.match(f, /3 `### Task` headings or fewer/);
  assert.match(f, /`superpowers:executing-plans`/);
  assert.match(f, /`superpowers:subagent-driven-development`/);
  assert.doesNotMatch(f, /the choice is \*\*Subagent-Driven\*\*/);
});

test('feature sizes its check with temper-review-plan', () => {
  const f = command('feature');
  assert.match(f, /`temper-review-plan --cwd \. --whole-branch-reviewed`/);
  assert.doesNotMatch(f, /quality seat \*\*no\*\*/);
});
```

- [ ] **Step 2: Run them in a copy; expect FAIL.**

- [ ] **Step 3: Edit `commands/feature.md`.**
  - Top: arguments may carry `--full`; say what it forces (full panel; subagent-driven build at any plan size) and that by-reference testing and finish's proven re-gate skip still apply.
  - A1: after `temper:start`, when the ask carries `--full`, write an empty `.scratch/<slug>/full`. B1: `--full` applies when `/temper:feature build` carries it or `.scratch/<slug>/full` exists; commit the marker with the spec (scratch is git-ignored: `git add -f`).
  - B2: the execution choice follows B5's rule, not always Subagent-Driven.
  - B3's pinned section: add the test rule — while working, for each changed file run the test files that mention it by path or basename (a search over the repo's test folder); when none do, run no tests; no full suite inside a task; after the last task and before the final whole-branch review, run every gate command once (in an inline build, the main session runs it).
  - B5: plan with 3 `### Task` headings or fewer and no `--full` → `superpowers:executing-plans`, test-first, a commit per task, then one whole-branch review (`superpowers:requesting-code-review` from the merge-base); otherwise `superpowers:subagent-driven-development` as now. Rulings come from either.
  - B6: run `temper-review-plan --cwd . --whole-branch-reviewed`; load `temper:check` with its fixed point, panel and quality seat (under `--full`: panel `full`, quality seat no); add a ruling naming the panel and its reason.

- [ ] **Step 4: Run the tests in a copy; expect PASS.**

- [ ] **Step 5: Commit** — `make faster builds and sized review the default for temper:feature`

---

### Task 3: /temper:bug and /temper:refactor — sized review and `--full`; bug tests by reference; version bump

**Files:**
- Modify: `commands/bug.md`, `commands/refactor.md`, `.claude-plugin/plugin.json`
- Test: `test/skills-text.test.mjs` (replace the version test)

**Interfaces:**
- Consumes: Task 2's `command()` helper and its review-sizing wording.

- [ ] **Step 1: Write the failing tests**

```js
for (const name of ['bug', 'refactor']) {
  test(`${name} sizes its check with temper-review-plan, --full restoring the full panel`, () => {
    const c = command(name);
    assert.match(c, /`temper-review-plan --cwd \.`/);
    assert.doesNotMatch(c, /--whole-branch-reviewed/);
    assert.match(c, /--full/);
    assert.doesNotMatch(c, /^- quality seat yes$/m);
  });
}

test('bug tests by reference while debugging', () => {
  const b = command('bug').replace(/\n\s*/g, ' ');
  assert.match(b, /test files that mention it by path or basename/);
});

test('refactor still reshapes with the gates green after each step', () => {
  assert.match(command('refactor'), /Load `temper:reshape`/);
});

test('the plugin version is bumped for faster feature, bug and refactor runs', () => {
  const plugin = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(plugin.version, '0.11.0');
});
```

Delete the old `'the plugin version is bumped for the card skill change'` test.

- [ ] **Step 2: Run them in a copy; expect FAIL.**

- [ ] **Step 3: Edit both commands.**
  - Top of each: arguments may carry `--full` (full panel, quality seat yes as today).
  - Check step: run `temper-review-plan --cwd .`; load `temper:check` with its fixed point, panel and quality seat; under `--full`, panel `full` and quality seat yes. Note the panel and reason as a decision for the pull request.
  - Bug step 4 only: the by-reference test rule, same wording as feature's.
  - Refactor's reshape step unchanged.
- [ ] **Step 4: Bump `.claude-plugin/plugin.json` to `0.11.0`.**

- [ ] **Step 5: Run the whole suite once in a copy** (`claude plugin validate . && node --test 'test/*.test.mjs'`); expect PASS.

- [ ] **Step 6: Commit** — `size review and add --full to temper:bug and temper:refactor`
